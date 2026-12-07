import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const origin = 'https://example.sharepoint.com';
const file = '/sites/team/Shared Documents/calendar.json';
const pageUrl = `${origin}/sites/team/Shared%20Documents/Forms/AllItems.aspx?id=${encodeURIComponent(file)}`;

function operationHarness(url = pageUrl) {
  const fetchMock = vi.fn<(url: string, options: RequestInit) => Promise<Response>>();
  const operation = runInNewContext(`${readFileSync('public/remote-worker.js', 'utf8')}\nsharePointFileOperation;`, {
    chrome: {
      runtime: { onConnect: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() } },
      tabs: { onRemoved: { addListener: vi.fn() } },
    },
    fetch: fetchMock,
    location: { href: url },
    URL,
    AbortSignal,
    btoa,
    setTimeout,
    clearTimeout,
  }) as (action: string, payload: string | null, expectedOrigin: string, expectedUrl: string, sharingUrl?: string) => Promise<{ ok?: boolean; error?: string }>;
  return { operation: (action: string, payload: string | null, expectedOrigin: string, expectedUrl = url, sharingUrl?: string) =>
    operation(action, payload, expectedOrigin, expectedUrl, sharingUrl), fetchMock };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

describe('SharePoint publishing operation', () => {
  it('validates an existing file without reading its contents or writing', async () => {
    const { operation, fetchMock } = operationHarness();
    fetchMock.mockResolvedValueOnce(jsonResponse({ Name: 'calendar.json' }));
    await expect(operation('validate', null, origin)).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toContain('/_api/web/GetFileByServerRelativePath');
    expect(fetchMock.mock.calls[0][1].redirect).toBe('error');
  });

  it('resolves a sharing link to the same file before validating it', async () => {
    const { operation, fetchMock } = operationHarness();
    fetchMock.mockResolvedValueOnce(jsonResponse({ webUrl: `${origin}${encodeURI(file)}` }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ Name: 'calendar.json' }));
    await expect(operation('validate', null, origin, pageUrl, `${origin}/:u:/s/team/synthetic`)).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toContain('/_api/v2.0/shares/u!');
    expect(fetchMock.mock.calls[0][1].redirect).toBe('error');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    `${origin}/sites/team/other.json`,
    `https://other.sharepoint.com${encodeURI(file)}`,
  ])('does not send calendar data when the sharing link resolves to another file', async (webUrl) => {
    const { operation, fetchMock } = operationHarness();
    fetchMock.mockResolvedValueOnce(jsonResponse({ webUrl }));
    await expect(operation('publish', '{"synthetic":true}', origin, pageUrl, `${origin}/:u:/s/team/synthetic`))
      .resolves.toMatchObject({ error: expect.stringContaining('destination changed') });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1].method).toBeUndefined();
  });

  it('writes the exact payload and checks the result without following redirects', async () => {
    const { operation, fetchMock } = operationHarness();
    const payload = JSON.stringify({ success: true, calendar_data: [{ html: '<b>synthetic</b>' }] });
    fetchMock.mockResolvedValueOnce(jsonResponse({ Name: 'calendar.json' }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ FormDigestValue: 'synthetic-digest' }));
    fetchMock.mockResolvedValueOnce(new Response('', { status: 200 }));
    fetchMock.mockResolvedValueOnce(new Response(payload));
    await expect(operation('publish', payload, origin)).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[2][1]).toMatchObject({
      method: 'POST', redirect: 'error', body: payload,
      headers: { 'X-HTTP-Method': 'PUT', 'X-RequestDigest': 'synthetic-digest' },
    });
    for (const [url, options] of fetchMock.mock.calls) {
      expect(new URL(url).origin).toBe(origin);
      expect(options.redirect).toBe('error');
    }
  });

  it('reports an unverified result when read-back fails after the write', async () => {
    const { operation, fetchMock } = operationHarness();
    fetchMock.mockResolvedValueOnce(jsonResponse({}));
    fetchMock.mockResolvedValueOnce(jsonResponse({ FormDigestValue: 'synthetic-digest' }));
    fetchMock.mockResolvedValueOnce(new Response('', { status: 200 }));
    fetchMock.mockRejectedValueOnce(new Error('network failure'));
    await expect(operation('publish', '{}', origin)).resolves.toMatchObject({
      error: 'The update could not be verified. Check the file before retrying.', outcomeUnknown: true,
    });
  });

  it('reports an unknown outcome when the write request fails', async () => {
    const { operation, fetchMock } = operationHarness();
    fetchMock.mockResolvedValueOnce(jsonResponse({}));
    fetchMock.mockResolvedValueOnce(jsonResponse({ FormDigestValue: 'synthetic-digest' }));
    fetchMock.mockRejectedValueOnce(new Error('network failure'));
    await expect(operation('publish', '{}', origin)).resolves.toMatchObject({
      error: expect.stringContaining('result is unknown'),
    });
  });

  it('reports rejected write access without claiming success', async () => {
    const { operation, fetchMock } = operationHarness();
    fetchMock.mockResolvedValueOnce(jsonResponse({}));
    fetchMock.mockResolvedValueOnce(jsonResponse({ FormDigestValue: 'synthetic-digest' }));
    fetchMock.mockResolvedValueOnce(new Response('', { status: 403 }));
    await expect(operation('publish', '{}', origin)).resolves.toMatchObject({
      error: expect.stringContaining('edit access'), signInRequired: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('rejects a changed origin and paths outside the resolved site before sending data', async () => {
    const changed = operationHarness(pageUrl.replace(origin, 'https://other.sharepoint.com'));
    await expect(changed.operation('publish', '{}', origin)).resolves.toMatchObject({ error: 'The SharePoint destination changed.' });
    expect(changed.fetchMock).not.toHaveBeenCalled();
    const invalid = operationHarness(`${origin}/sites/team/page.aspx?id=${encodeURIComponent('/sites/other/calendar.json')}`);
    await expect(invalid.operation('publish', '{}', origin)).resolves.toMatchObject({ error: expect.any(String) });
    expect(invalid.fetchMock).not.toHaveBeenCalled();
    const changedFile = operationHarness(`${origin}/sites/team/page.aspx?id=${encodeURIComponent('/sites/team/other.json')}`);
    await expect(changedFile.operation('publish', '{}', origin, pageUrl)).resolves.toMatchObject({ error: expect.any(String) });
    expect(changedFile.fetchMock).not.toHaveBeenCalled();
  });

  describe('publisher port', () => {
    it('rejects non-admin senders before accepting a request', () => {
      let connect: (port: unknown) => void = () => undefined;
      const chrome = {
        runtime: {
          id: 'extension-id',
          onConnect: { addListener: (listener: (port: unknown) => void) => { connect = listener; } },
          onMessage: { addListener: vi.fn() },
        },
        tabs: { onRemoved: { addListener: vi.fn() } },
      };
      runInNewContext(readFileSync('public/remote-worker.js', 'utf8'), { chrome, URL });
      const disconnect = vi.fn();
      connect({
        name: 'publish-calendar',
        sender: { id: 'extension-id', frameId: 0, tab: { id: 1 }, url: 'https://app.hbhr.io/home' },
        disconnect,
      });
      expect(disconnect).toHaveBeenCalledOnce();
    });

    it('closes a tab created after the request was cancelled', async () => {
      let connect: (port: unknown) => void = () => undefined;
      let onMessage: (message: unknown) => void = () => undefined;
      let onDisconnect: () => void = () => undefined;
      let resolveTab: (tab: { id: number }) => void = () => undefined;
      const pendingTab = new Promise<{ id: number }>((resolve) => { resolveTab = resolve; });
      const remove = vi.fn(async () => undefined);
      const create = vi.fn(() => pendingTab);
      const chrome = {
        runtime: {
          id: 'extension-id',
          onConnect: { addListener: (listener: (port: unknown) => void) => { connect = listener; } },
          onMessage: { addListener: vi.fn() },
        },
        permissions: { contains: vi.fn(async () => true) },
        declarativeNetRequest: { updateSessionRules: vi.fn(async () => undefined) },
        storage: { session: { get: vi.fn(async () => ({})), remove: vi.fn(async () => undefined) } },
        tabs: { create, remove, onRemoved: { addListener: vi.fn() } },
      };
      const response = new Response('synthetic');
      Object.defineProperty(response, 'url', { value: pageUrl });
      runInNewContext(readFileSync('public/remote-worker.js', 'utf8'), {
        chrome, URL, AbortController, AbortSignal, TextEncoder, setTimeout, clearTimeout,
        fetch: vi.fn(async () => response),
      });
      const postMessage = vi.fn();
      connect({
        name: 'publish-calendar',
        sender: { id: 'extension-id', frameId: 0, tab: { id: 1 }, url: 'https://app.hbhr.io/admin/dashboard' },
        onMessage: { addListener: (listener: (message: unknown) => void) => { onMessage = listener; } },
        onDisconnect: { addListener: (listener: () => void) => { onDisconnect = listener; } },
        postMessage, disconnect: vi.fn(),
      });
      onMessage({ action: 'validate', url: `${origin}/file` });
      await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
      onDisconnect();
      resolveTab({ id: 99 });
      await vi.waitFor(() => expect(remove).toHaveBeenCalledWith(99));
      expect(postMessage).not.toHaveBeenCalled();
    });

    it('recovers the sign-in tab from session storage after a worker restart', async () => {
      const chrome = {
        runtime: { onConnect: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() } },
        permissions: { contains: vi.fn(async () => true) },
        storage: { session: { get: vi.fn(async () => ({ 'publisher-signin:1': 42 })) } },
        tabs: { onRemoved: { addListener: vi.fn() }, get: vi.fn(async () => ({ id: 42 })) },
      };
      const run = runInNewContext(`${readFileSync('public/remote-worker.js', 'utf8')}\nrunPublisher;`, {
        chrome, URL,
      }) as (
        message: { action: string; url: string }, owner: number, signal: AbortSignal, setTab: (id: number) => void,
      ) => Promise<{ error?: string; signInRequired?: boolean }>;
      const setTab = vi.fn();
      const result = await run({ action: 'validate', url: `${origin}/file` }, 1, new AbortController().signal, setTab);
      expect(result).toMatchObject({ error: expect.stringContaining('Close the SharePoint sign-in tab'), signInRequired: true });
      expect(setTab).toHaveBeenCalledWith(42);
    });

    it('rejects invalid envelopes before opening a tab or resolving the link', async () => {
      const fetchMock = vi.fn();
      const chrome = {
        runtime: { id: 'extension-id', onConnect: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() } },
        permissions: { contains: vi.fn(async () => true) },
        storage: { session: { get: vi.fn(async () => ({})) } },
        tabs: { onRemoved: { addListener: vi.fn() }, create: vi.fn() },
      };
      const run = runInNewContext(`${readFileSync('public/remote-worker.js', 'utf8')}\nrunPublisher;`, {
        chrome, URL, fetch: fetchMock,
      }) as (
        message: object, owner: number, signal: AbortSignal, setTab: (id: number) => void,
      ) => Promise<{ error?: string }>;
      const valid = {
        success: true, calendar_data: [{}], coverage: { start: '2026-01-01', end: '2026-12-31' },
        extracted_on: '2026-01-01T00:00:00.000Z',
      };
      for (const data of [
        { success: true, calendar_data: [{}] },
        { ...valid, extra: true },
        { ...valid, coverage: { start: '2026-02-30', end: '2026-12-31' } },
        { ...valid, extracted_on: '2026-01-01T00:00:00Z' },
      ]) {
        const result = await run({ action: 'publish', url: `${origin}/file`, data }, 1, new AbortController().signal, vi.fn());
        expect(result).toMatchObject({ error: 'The calendar data is empty or invalid.' });
      }
      expect(fetchMock).not.toHaveBeenCalled();
      expect(chrome.tabs.create).not.toHaveBeenCalled();
    });

    it('rejects a changed file before injecting the publishing function', async () => {
      const fetchMock = vi.fn(async () => {
        const response = new Response('synthetic');
        Object.defineProperty(response, 'url', { value: pageUrl });
        return response;
      });
      const executeScript = vi.fn();
      const chrome = {
        runtime: { id: 'extension-id', onConnect: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() } },
        permissions: { contains: vi.fn(async () => true) },
        declarativeNetRequest: { updateSessionRules: vi.fn(async () => undefined) },
        storage: { session: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) } },
        scripting: { executeScript },
        tabs: {
          create: vi.fn(async () => ({ id: 42 })),
          get: vi.fn(async () => ({ status: 'complete', url: `${origin}/sites/team/page.aspx?id=${encodeURIComponent('/sites/team/other.json')}` })),
          onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
          onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
        },
      };
      const run = runInNewContext(`${readFileSync('public/remote-worker.js', 'utf8')}\nrunPublisher;`, {
        chrome, URL, AbortSignal, setTimeout, clearTimeout, fetch: fetchMock,
      }) as (
        message: object, owner: number, signal: AbortSignal, setTab: (id: number) => void,
      ) => Promise<{ error?: string }>;
      const result = await run({ action: 'validate', url: `${origin}/file` }, 1, new AbortController().signal, vi.fn());
      expect(result).toMatchObject({ error: expect.stringContaining('destination changed') });
      expect(executeScript).not.toHaveBeenCalled();
      chrome.tabs.get.mockResolvedValueOnce({ status: 'complete', url: `${origin}/sites/team/_layouts/15/Authenticate.aspx` });
      const signIn = await run({ action: 'validate', url: `${origin}/file` }, 1, new AbortController().signal, vi.fn());
      expect(signIn).toMatchObject({ signInRequired: true });
      expect(chrome.storage.session.set).toHaveBeenCalledWith({ 'publisher-signin:1': 42 });
      expect(executeScript).not.toHaveBeenCalled();
    });

    it('passes a resolved sharing link for file identity verification', async () => {
      const link = `${origin}/:u:/s/team/synthetic`;
      const response = new Response('synthetic');
      Object.defineProperty(response, 'url', { value: link });
      const executeScript = vi.fn(async (_details: object) => [{ result: { ok: true } }]);
      const chrome = {
        runtime: { id: 'extension-id', onConnect: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() } },
        permissions: { contains: vi.fn(async () => true) },
        declarativeNetRequest: { updateSessionRules: vi.fn(async () => undefined) },
        storage: { session: { get: vi.fn(async () => ({})) } },
        scripting: { executeScript },
        tabs: {
          create: vi.fn(async () => ({ id: 42 })),
          get: vi.fn(async () => ({ status: 'complete', url: pageUrl })),
          onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
          onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
        },
      };
      const run = runInNewContext(`${readFileSync('public/remote-worker.js', 'utf8')}\nrunPublisher;`, {
        chrome, URL, AbortSignal, setTimeout, clearTimeout, fetch: vi.fn(async () => response),
      }) as (
        message: object, owner: number, signal: AbortSignal, setTab: (id: number) => void,
      ) => Promise<{ ok?: boolean }>;
      await expect(run({ action: 'validate', url: link }, 1, new AbortController().signal, vi.fn())).resolves.toEqual({ ok: true });
      expect(executeScript.mock.calls[0][0]).toMatchObject({ args: ['validate', null, origin, pageUrl, link] });
    });

    it('waits for the sharing page to navigate to the file', async () => {
      const link = `${origin}/:u:/s/team/synthetic`;
      let updated: (id: number, info: object, tab: object) => void = () => undefined;
      const chrome = {
        runtime: { onConnect: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() } },
        tabs: {
          get: vi.fn(async () => ({ status: 'complete', url: `${link}?navigation=1` })),
          onUpdated: { addListener: (listener: typeof updated) => { updated = listener; }, removeListener: vi.fn() },
          onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
        },
      };
      const wait = runInNewContext(`${readFileSync('public/remote-worker.js', 'utf8')}\nwaitForTab;`, {
        chrome, URL, setTimeout, clearTimeout,
      }) as (id: number, signal: AbortSignal, initialUrl: string) => Promise<{ url: string }>;
      const result = wait(42, new AbortController().signal, link);
      await Promise.resolve();
      updated(42, { url: pageUrl }, { status: 'complete', url: pageUrl });
      await expect(result).resolves.toMatchObject({ url: pageUrl });
    });
  });
});
