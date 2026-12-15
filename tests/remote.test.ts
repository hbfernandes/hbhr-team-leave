import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRemoteCalendar, parseRemoteCalendar } from '../src/remote';

const payload = {
  success: true,
  calendar_data: [
    { type: 'leave', id: '1', user_id: '2', start: '2026-01-03', end: '2026-01-04', status: 'approved', only_text: 'Leave' },
  ],
  coverage: { start: '2026-01-01', end: '2026-12-31' },
  extracted_on: '2026-01-02T03:04:05.123Z',
};

describe('remote calendar metadata', () => {
  it('parses HBHR events and the coverage metadata', () => {
    expect(parseRemoteCalendar(payload)).toMatchObject({
      calendar: { leaves: [{ id: '1', userId: '2' }], holidays: [], warnings: [] },
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05.123Z',
    });
  });

  describe('remote connection', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('parses the response and disconnects the port', async () => {
      let receive: (value: unknown) => void = () => undefined;
      const disconnect = vi.fn();
      const postMessage = vi.fn();
      vi.stubGlobal('chrome', { runtime: { connect: () => ({
        postMessage, disconnect,
        onMessage: { addListener: (listener: (value: unknown) => void) => { receive = listener; } },
        onDisconnect: { addListener: () => undefined },
      }) } });
      const request = fetchRemoteCalendar('https://example.test/file', new AbortController().signal);
      receive({ data: payload });
      await expect(request).resolves.toMatchObject({ coverage: payload.coverage });
      expect(postMessage).toHaveBeenCalledWith({ url: 'https://example.test/file' });
      expect(disconnect).toHaveBeenCalledOnce();
    });

    it('disconnects and rejects when the request is aborted', async () => {
      const disconnect = vi.fn();
      vi.stubGlobal('chrome', { runtime: { connect: () => ({
        postMessage: vi.fn(), disconnect,
        onMessage: { addListener: () => undefined },
        onDisconnect: { addListener: () => undefined },
      }) } });
      const controller = new AbortController();
      const request = fetchRemoteCalendar('https://example.test/file', controller.signal);
      controller.abort();
      await expect(request).rejects.toMatchObject({ name: 'AbortError' });
      expect(disconnect).toHaveBeenCalledOnce();
    });

    it('marks worker access errors for the recovery action', async () => {
      let receive: (value: unknown) => void = () => undefined;
      vi.stubGlobal('chrome', { runtime: { connect: () => ({
        postMessage: vi.fn(), disconnect: vi.fn(),
        onMessage: { addListener: (listener: (value: unknown) => void) => { receive = listener; } },
        onDisconnect: { addListener: () => undefined },
      }) } });
      const request = fetchRemoteCalendar('https://example.sharepoint.com/file', new AbortController().signal);
      receive({ error: 'Access failed.', openFileSuggested: true });
      await expect(request).rejects.toMatchObject({ message: 'Access failed.', code: 'sharepoint-access' });
    });
  });

  it.each([
    { ...payload, coverage: undefined },
    { ...payload, coverage: { start: '2026-02-30', end: '2026-12-31' } },
    { ...payload, coverage: { start: '2026-12-31', end: '2026-01-01' } },
    { ...payload, extracted_on: '2026-02-30T00:00:00Z' },
    { ...payload, extracted_on: '2026-01-01T00:00:00+00:00' },
    { ...payload, calendar_data: undefined },
  ])('rejects invalid metadata or missing calendar data', (input) => {
    expect(() => parseRemoteCalendar(input)).toThrow();
  });
});

interface ProbePort {
  name: string;
  sender: { id: string; frameId: number; tab: object; url: string };
  onMessage: { addListener: (listener: (message: unknown) => void) => void };
  onDisconnect: { addListener: (listener: () => void) => void };
  postMessage: (message: unknown) => void;
  disconnect: () => void;
}

function workerHarness(options: { permission?: boolean; response?: Response; rulesFail?: boolean; fetchFails?: boolean } = {}) {
  const connections: Array<(port: ProbePort) => void> = [];
  const fetchMock = vi.fn(async (_url: string, _options: RequestInit) => {
    if (options.fetchFails) throw new TypeError('Network failure');
    return options.response ?? new Response(JSON.stringify(payload), {
      headers: { 'content-type': 'application/json' },
    });
  });
  const updateSessionRules = vi.fn(async (_rules: unknown) => {
    if (options.rulesFail) throw new Error('Rule installation failed');
  });
  const chrome = {
    runtime: {
      id: 'extension-id',
      onConnect: { addListener: (listener: (port: ProbePort) => void) => connections.push(listener) },
      onMessage: { addListener: () => undefined },
    },
    permissions: { contains: vi.fn(async () => options.permission ?? true) },
    declarativeNetRequest: { updateSessionRules },
    tabs: { onRemoved: { addListener: vi.fn() } },
  };
  runInNewContext(readFileSync('public/remote-worker.js', 'utf8'), {
    chrome, fetch: fetchMock, URL, AbortController, setTimeout, clearTimeout, TextDecoder, Uint8Array,
  });
  const listeners: Array<(message: unknown) => void> = [];
  const disconnect = vi.fn();
  let resolveResult: (value: unknown) => void = () => undefined;
  const result = new Promise<unknown>((resolve) => { resolveResult = resolve; });
  const port: ProbePort = {
    name: 'remote-calendar',
    sender: { id: 'extension-id', frameId: 0, tab: {}, url: 'https://app.hbhr.io/#hbhr-team-leave' },
    onMessage: { addListener: (listener) => listeners.push(listener) },
    onDisconnect: { addListener: () => undefined },
    postMessage: resolveResult,
    disconnect,
  };
  return { connect: connections[0], port, listeners, result, fetchMock, disconnect, updateSessionRules, permissions: chrome.permissions };
}

function remoteResponse(body: string, type = 'application/json', status = 200, url = 'https://pentahocloud.sharepoint.com/file'): Response {
  const response = new Response(body, { status, headers: { 'content-type': type } });
  Object.defineProperty(response, 'url', { value: url });
  return response;
}

describe('remote worker security', () => {
  const validUrl = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';

  it('rejects untrusted senders and other hosts before making a request', async () => {
    const senderTest = workerHarness();
    senderTest.port.sender.url = 'https://example.com/';
    senderTest.connect(senderTest.port);
    expect(senderTest.disconnect).toHaveBeenCalledOnce();
    expect(senderTest.fetchMock).not.toHaveBeenCalled();

    const urlTest = workerHarness();
    urlTest.connect(urlTest.port);
    urlTest.listeners[0]({ url: 'https://example.com/:u:/s/team/file?e=example' });
    expect(await urlTest.result).toEqual({ error: 'Use an HTTPS link from a SharePoint site.' });
    expect(urlTest.fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    'http://other.sharepoint.com/file',
    'https://other.sharepoint.com.evil.example/file',
    'https://evilsharepoint.com/file',
    'https://other.sharepoint.com:8443/file',
    'https://user:password@other.sharepoint.com/file',
  ])('rejects unsafe SharePoint-like URLs before requesting permission', async (url) => {
    const harness = workerHarness();
    harness.connect(harness.port);
    harness.listeners[0]({ url });
    expect(await harness.result).toEqual({ error: 'Use an HTTPS link from a SharePoint site.' });
    expect(harness.permissions.contains).not.toHaveBeenCalled();
    expect(harness.fetchMock).not.toHaveBeenCalled();
  });

  it('requires permission and reports sign-in responses instead of returning them', async () => {
    const denied = workerHarness({ permission: false });
    denied.connect(denied.port);
    denied.listeners[0]({ url: validUrl });
    expect(await denied.result).toEqual({ error: 'Allow SharePoint access, then connect again.' });
    expect(denied.fetchMock).not.toHaveBeenCalled();

    const login = workerHarness({ response: remoteResponse('<html>sign in</html>', 'text/html') });
    login.connect(login.port);
    login.listeners[0]({ url: validUrl });
    expect(await login.result).toEqual({ error: 'Sign in to SharePoint and confirm that you can access the file.', openFileSuggested: true });
  });

  it.each([
    [remoteResponse('', 'text/plain', 403), { error: 'Sign in to SharePoint and confirm that you can access the file.', openFileSuggested: true }],
    [remoteResponse('', 'text/plain', 503), { error: 'SharePoint request failed (503).' }],
    [remoteResponse('{}', 'application/json', 200, 'https://other.example/file'), { error: 'Sign in to SharePoint and confirm that you can access the file.', openFileSuggested: true }],
    [remoteResponse('not JSON'), { error: 'The SharePoint file is not valid JSON.' }],
  ])('reports an invalid remote response as an error', async (response, result) => {
    const harness = workerHarness({ response });
    harness.connect(harness.port);
    harness.listeners[0]({ url: validUrl });
    expect(await harness.result).toEqual(result);
  });

  it('suggests opening the file when the request fails', async () => {
    const harness = workerHarness({ fetchFails: true });
    harness.connect(harness.port);
    harness.listeners[0]({ url: validUrl });
    expect(await harness.result).toEqual({
      error: 'Could not read the SharePoint file. Check your connection or SharePoint sign-in.',
      openFileSuggested: true,
    });
  });

  it('fetches a supported link with the session and normalizes its download parameter', async () => {
    const harness = workerHarness({ response: remoteResponse(JSON.stringify(payload)) });
    harness.connect(harness.port);
    harness.listeners[0]({ url: validUrl });
    expect(await harness.result).toEqual({ data: payload });
    const [url, options] = harness.fetchMock.mock.calls[0];
    expect(new URL(url).searchParams.get('download')).toBe('1');
    expect(options.credentials).toBe('include');
    expect(harness.updateSessionRules).toHaveBeenCalledWith({
      removeRuleIds: [1, 2],
      addRules: [
        {
          id: 1, priority: 1, action: { type: 'block' },
          condition: { initiatorDomains: ['extension-id'], resourceTypes: ['xmlhttprequest'] },
        },
        {
          id: 2, priority: 2, action: { type: 'allow' },
          condition: {
            initiatorDomains: ['extension-id'],
            regexFilter: '^https://([a-z0-9-]+\\.)*sharepoint\\.com/',
            resourceTypes: ['xmlhttprequest'],
          },
        },
      ],
    });
    expect(harness.updateSessionRules.mock.invocationCallOrder[0]).toBeLessThan(harness.fetchMock.mock.invocationCallOrder[0]);
  });

  it.each(['application/octet-stream', 'text/plain'])('accepts valid JSON bytes served as %s', async (contentType) => {
    const harness = workerHarness({ response: remoteResponse(JSON.stringify(payload), contentType) });
    harness.connect(harness.port);
    harness.listeners[0]({ url: validUrl });
    expect(await harness.result).toEqual({ data: payload });
  });

  it('fetches a different tenant and a different link format with permission for that origin', async () => {
    const url = 'https://other.sharepoint.com/sites/team/Shared%20Documents/calendar.json';
    const harness = workerHarness({
      response: remoteResponse(JSON.stringify(payload), 'application/json', 200, 'https://other.sharepoint.com/file'),
    });
    harness.connect(harness.port);
    harness.listeners[0]({ url });
    expect(await harness.result).toEqual({ data: payload });
    expect(harness.permissions.contains).toHaveBeenCalledWith({ origins: ['https://other.sharepoint.com/*'] });
    expect(new URL(harness.fetchMock.mock.calls[0][0]).origin).toBe('https://other.sharepoint.com');
  });

  it('fails closed if redirect protection cannot be installed', async () => {
    const harness = workerHarness({ rulesFail: true });
    harness.connect(harness.port);
    harness.listeners[0]({ url: validUrl });
    expect(await harness.result).toEqual({ error: 'Could not enable SharePoint redirect protection.' });
    expect(harness.fetchMock).not.toHaveBeenCalled();
  });
});
