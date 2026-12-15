const maxBytes = 10 * 1024 * 1024;
let redirectProtection;
const publisherSignInPrefix = 'publisher-signin:';

chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.session.get(null).then(async (entries) => {
    for (const [key, signInTabId] of Object.entries(entries)) {
      if (!key.startsWith(publisherSignInPrefix)) continue;
      const ownerTabId = Number(key.slice(publisherSignInPrefix.length));
      if (ownerTabId === tabId || signInTabId === tabId) {
        await chrome.storage.session.remove(key);
        if (ownerTabId === tabId && signInTabId !== tabId && typeof signInTabId === 'number') {
          await chrome.tabs.remove(signInTabId).catch(() => console.warn('Could not close the SharePoint sign-in tab.'));
        }
      }
    }
  }).catch(() => console.warn('Could not clean up the SharePoint sign-in tab.'));
});

function isSharePointUrl(url) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    /^(?:[a-z0-9-]+\.)*sharepoint\.com$/.test(url.hostname);
}

function protectRedirects() {
  if (!redirectProtection) {
    // These rules restrict all extension-origin fetches, including redirect hops.
    redirectProtection = chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [1, 2],
      addRules: [
        {
          id: 1,
          priority: 1,
          action: { type: 'block' },
          condition: { initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest'] },
        },
        {
          id: 2,
          priority: 2,
          action: { type: 'allow' },
          condition: {
            initiatorDomains: [chrome.runtime.id],
            regexFilter: '^https://([a-z0-9-]+\\.)*sharepoint\\.com/',
            resourceTypes: ['xmlhttprequest'],
          },
        },
      ],
    }).catch((error) => {
      redirectProtection = undefined;
      throw error;
    });
  }
  return redirectProtection;
}

function isAllowedSender(sender) {
  if (sender?.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab || !sender.url) return false;
  try {
    return new URL(sender.url).origin === 'https://app.hbhr.io';
  } catch {
    return false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isAllowedSender(sender)) return;
  if (message?.type === 'open-sharepoint-access') {
    chrome.tabs.create({ url: chrome.runtime.getURL('sharepoint-access.html') })
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ error: 'Could not open the SharePoint access page.' }));
    return true;
  }
  if (message?.type === 'show-publisher-signin' && isAdminSender(sender)) {
    chrome.storage.session.get(`${publisherSignInPrefix}${sender.tab.id}`)
      .then((entries) => {
        const tabId = entries[`${publisherSignInPrefix}${sender.tab.id}`];
        if (typeof tabId !== 'number') throw new Error('No sign-in tab');
        return chrome.tabs.update(tabId, { active: true });
      })
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ error: 'The SharePoint sign-in tab is no longer available. Try again.' }));
    return true;
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'publish-calendar' && isAdminSender(port.sender)) {
    connectPublisher(port);
    return;
  }
  if (port.name !== 'remote-calendar' || !isAllowedSender(port.sender)) {
    port.disconnect();
    return;
  }

  const controller = new AbortController();
  port.onDisconnect.addListener(() => controller.abort());
  let started = false;
  port.onMessage.addListener((message) => {
    if (started) return;
    started = true;
    void readRemoteCalendar(message, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) port.postMessage(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) port.postMessage({ error: 'Could not read the SharePoint file.' });
      });
  });
});

function isAdminSender(sender) {
  if (!isAllowedSender(sender)) return false;
  const path = new URL(sender.url).pathname;
  return path === '/admin' || path.startsWith('/admin/');
}

function connectPublisher(port) {
  const controller = new AbortController();
  let tabId;
  let keepTab = false;
  let injectionStarted = false;
  let started = false;
  port.onDisconnect.addListener(() => {
    controller.abort();
    if (tabId !== undefined && !keepTab) {
      void chrome.tabs.remove(tabId).catch(() => console.warn('Could not close the temporary SharePoint tab.'));
    }
  });
  port.onMessage.addListener((message) => {
    if (started) return;
    started = true;
    void runPublisher(message, port.sender.tab.id, controller.signal, (id) => {
      tabId = id;
      if (controller.signal.aborted) {
        void chrome.tabs.remove(id).catch(() => console.warn('Could not close the temporary SharePoint tab.'));
      }
    }, () => { injectionStarted = true; })
      .then((result) => {
        keepTab = result.signInRequired === true;
        if (!controller.signal.aborted) port.postMessage(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) port.postMessage(injectionStarted && message?.action === 'publish'
          ? { error: 'Could not update the SharePoint file. The result may be unknown.', outcomeUnknown: true }
          : { error: 'Could not prepare the SharePoint operation. Check the connection and try again.' });
      });
  });
}

async function waitForTab(tabId, signal, initialSharingUrl) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('SharePoint page timed out.')), 30000);
    const ready = (tab) => {
      if (tab.status !== 'complete' || tab.url === 'about:blank') return false;
      if (!initialSharingUrl || !tab.url) return true;
      const current = new URL(tab.url);
      const initial = new URL(initialSharingUrl);
      return current.origin !== initial.origin || current.pathname !== initial.pathname || current.searchParams.has('id');
    };
    const updated = (id, info, tab) => {
      if (id === tabId && (info.status === 'complete' || info.url) && ready(tab)) finish(null, tab);
    };
    const removed = (id) => {
      if (id === tabId) finish(new Error('The SharePoint tab was closed.'));
    };
    const aborted = () => finish(new Error('The SharePoint request was cancelled.'));
    function finish(error, tab) {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onRemoved.removeListener(removed);
      signal.removeEventListener('abort', aborted);
      if (error) reject(error);
      else resolve(tab);
    }
    chrome.tabs.onUpdated.addListener(updated);
    chrome.tabs.onRemoved.addListener(removed);
    signal.addEventListener('abort', aborted, { once: true });
    if (signal.aborted) return aborted();
    chrome.tabs.get(tabId).then((tab) => {
      if (ready(tab)) finish(null, tab);
    }).catch(() => finish(new Error('The SharePoint tab was closed.')));
  });
}

function parseSharePointLink(message) {
  if (!message || typeof message.url !== 'string' || message.url.length > 4096) {
    return { error: 'Enter a valid SharePoint sharing link.' };
  }
  let url;
  try { url = new URL(message.url); } catch { return { error: 'Enter a valid SharePoint sharing link.' }; }
  if (!isSharePointUrl(url)) return { error: 'Use an HTTPS link from a SharePoint site.' };
  return { url };
}

function fileIdentity(page) {
  return page.searchParams.get('id') ??
    (page.pathname.toLowerCase().endsWith('.json') ? decodeURIComponent(page.pathname) : null);
}

async function runPublisher(message, ownerTabId, signal, setTabId, onInjection = () => {}) {
  if (!message || !['validate', 'publish'].includes(message.action)) {
    return { error: 'Enter a valid SharePoint sharing link.' };
  }
  const { url, error } = parseSharePointLink(message);
  if (error) return { error };
  if (!await chrome.permissions.contains({ origins: [`${url.origin}/*`] })) {
    return { error: 'Allow SharePoint access, then try again.' };
  }
  const signInKey = `${publisherSignInPrefix}${ownerTabId}`;
  const previous = (await chrome.storage.session.get(signInKey))[signInKey];
  if (typeof previous === 'number') {
    const stillOpen = await chrome.tabs.get(previous).then(() => true, () => false);
    if (stillOpen) {
      setTabId(previous);
      return { error: 'Close the SharePoint sign-in tab, then try again.', signInRequired: true };
    }
    await chrome.storage.session.remove(signInKey);
  }
  let payload = null;
  if (message.action === 'publish') {
    const data = message.data;
    const validDate = (date) => {
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
      const parsed = new Date(`${date}T00:00:00.000Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
    };
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        Object.keys(data).some((key) => !['success', 'calendar_data', 'coverage', 'extracted_on'].includes(key)) ||
        data.success !== true || !Array.isArray(data.calendar_data) || data.calendar_data.length === 0 ||
        !data.coverage || !validDate(data.coverage.start) || !validDate(data.coverage.end) ||
        data.coverage.start > data.coverage.end || typeof data.extracted_on !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(data.extracted_on) ||
        !Number.isFinite(Date.parse(data.extracted_on)) || new Date(data.extracted_on).toISOString() !== data.extracted_on) {
      return { error: 'The calendar data is empty or invalid.' };
    }
    payload = JSON.stringify(data);
    if (new TextEncoder().encode(payload).byteLength > maxBytes) {
      return { error: 'The calendar exceeds the 10 MiB limit.' };
    }
  }
  try { await protectRedirects(); } catch { return { error: 'Could not enable SharePoint redirect protection.' }; }
  let resolved;
  try {
    const response = await fetch(url.href, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]), redirect: 'follow' });
    if (!response.ok && response.status !== 401 && response.status !== 403) {
      return { error: `Could not resolve the SharePoint link (${response.status}).` };
    }
    if (!response.ok || !response.url || new URL(response.url).origin !== url.origin) {
      throw new Error('SharePoint sign-in or access is required.');
    }
    resolved = response.url;
    await response.body?.cancel();
  } catch (error) {
    if (signal.aborted) return { error: 'The SharePoint request was cancelled.' };
    if (error?.name === 'TimeoutError') return { error: 'The SharePoint request timed out. Check the connection and try again.' };
    const signInTab = await chrome.tabs.create({ url: url.href, active: false });
    if (signInTab.id === undefined) return { error: 'Could not open the SharePoint sign-in tab.' };
    setTabId(signInTab.id);
    if (signal.aborted) return { error: 'The SharePoint request was cancelled.' };
    await chrome.storage.session.set({ [signInKey]: signInTab.id });
    return { error: 'Could not resolve the SharePoint link. Check the connection, or sign in and check access, then try again.', signInRequired: true };
  }
  if (signal.aborted) return { error: 'The SharePoint request was cancelled.' };
  const tab = await chrome.tabs.create({ url: resolved, active: false });
  if (tab.id === undefined) return { error: 'Could not open the temporary SharePoint tab.' };
  setTabId(tab.id);
  const resolvedPage = new URL(resolved);
  const initialSharingUrl = /^\/:[^/]+:\//.test(resolvedPage.pathname) && !resolvedPage.searchParams.has('id')
    ? resolved : undefined;
  const ready = await waitForTab(tab.id, signal, initialSharingUrl);
  const readyPage = ready.url ? new URL(ready.url) : null;
  if (!readyPage || readyPage.origin !== url.origin ||
      /\/(?:_forms\/|_layouts\/15\/authenticate\.aspx(?:\/|$))/i.test(readyPage.pathname)) {
    await chrome.storage.session.set({ [signInKey]: tab.id });
    return { error: 'Sign in to SharePoint and check access to the file, then try again.', signInRequired: true };
  }
  const resolvedFile = fileIdentity(resolvedPage);
  const readyFile = fileIdentity(readyPage);
  if (resolvedFile && resolvedFile !== readyFile) {
    return { error: 'The SharePoint destination changed. Check the link before retrying.' };
  }
  const verifySharingLink = !resolvedFile &&
    (resolvedPage.pathname !== readyPage.pathname || resolvedPage.searchParams.get('id') !== readyPage.searchParams.get('id'));
  onInjection();
  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: sharePointFileOperation,
    args: [message.action, payload, url.origin, ready.url, verifySharingLink ? url.href : null],
  });
  const result = results[0]?.result;
  if (!result || typeof result !== 'object') return { error: message.action === 'publish'
    ? 'The update result is unknown. Check the file before retrying.'
    : 'The SharePoint operation did not return a result.', outcomeUnknown: message.action === 'publish' };
  if (result.signInRequired) await chrome.storage.session.set({ [signInKey]: tab.id });
  return result;
}

async function sharePointFileOperation(action, payload, expectedOrigin, expectedUrl, sharingUrl) {
  const page = new URL(location.href);
  const expected = new URL(expectedUrl);
  if (page.origin !== expectedOrigin) return { error: 'The SharePoint destination changed.' };
  if (page.pathname !== expected.pathname || page.searchParams.get('id') !== expected.searchParams.get('id')) {
    return { error: 'The SharePoint destination changed.' };
  }
  const site = page.pathname.match(/^\/(?:sites|teams)\/[^/]+/i)?.[0] ?? '';
  const file = page.searchParams.get('id') ?? (page.pathname.toLowerCase().endsWith('.json') ? decodeURIComponent(page.pathname) : '');
  const sitePath = decodeURIComponent(site);
  if (!file.startsWith(`${sitePath}/`) || file.split('/').some((part) => part === '..' || part === '.') ||
      !file.toLowerCase().endsWith('.json')) {
    return { error: 'Could not identify the SharePoint JSON file from this link.' };
  }
  const parameter = encodeURIComponent(`'${file.replaceAll("'", "''")}'`);
  const base = `${page.origin}${site}/_api/web/GetFileByServerRelativePath(decodedUrl=@file)`;
  const metadataUrl = `${base}?@file=${parameter}`;
  const contentUrl = `${base}/$value?@file=${parameter}`;
  const options = { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000) };
  let writeStarted = false;
  try {
    if (sharingUrl) {
      const shareId = `u!${btoa(sharingUrl).replaceAll('=', '').replaceAll('/', '_').replaceAll('+', '-')}`;
      const shared = await fetch(`${page.origin}/_api/v2.0/shares/${shareId}/driveItem?$select=webUrl`, {
        ...options, headers: { Accept: 'application/json' },
      });
      if (shared.status === 401 || shared.status === 403) {
        return { error: 'Sign in to SharePoint and check access to the file, then try again.', signInRequired: true };
      }
      if (!shared.ok) return { error: `Could not verify the SharePoint sharing link (${shared.status}).` };
      const item = await shared.json();
      if (typeof item?.webUrl !== 'string') return { error: 'Could not verify the SharePoint sharing link.' };
      const destination = new URL(item.webUrl);
      if (destination.origin !== expectedOrigin || decodeURIComponent(destination.pathname) !== file) {
        return { error: 'The SharePoint destination changed. Check the link before retrying.' };
      }
    }
    const metadata = await fetch(metadataUrl, { ...options, headers: { Accept: 'application/json;odata=nometadata' } });
    if (metadata.status === 401 || metadata.status === 403) {
      return { error: 'Sign in to SharePoint and check access to the file, then try again.', signInRequired: true };
    }
    if (!metadata.ok) return { error: `Could not access the SharePoint file (${metadata.status}).` };
    if (!(metadata.headers.get('content-type') ?? '').toLowerCase().includes('json')) {
      return { error: 'Could not verify the SharePoint file. Check sign-in and access.', signInRequired: true };
    }
    if (action === 'validate') return { ok: true };
    const tokenResponse = await fetch(`${page.origin}${site}/_api/contextinfo`, {
      ...options, method: 'POST', headers: { Accept: 'application/json;odata=nometadata' },
    });
    if (tokenResponse.status === 401 || tokenResponse.status === 403) {
      return { error: 'Sign in to SharePoint and check edit access, then try again.', signInRequired: true };
    }
    if (!tokenResponse.ok) return { error: `Could not prepare the SharePoint update (${tokenResponse.status}).` };
    const info = await tokenResponse.json();
    const digest = info.FormDigestValue ?? info.d?.GetContextWebInformation?.FormDigestValue;
    if (typeof digest !== 'string') return { error: 'SharePoint did not provide a write token.' };
    let updated;
    try {
      writeStarted = true;
      updated = await fetch(contentUrl, {
        ...options,
        method: 'POST',
        headers: { 'X-HTTP-Method': 'PUT', 'X-RequestDigest': digest, 'Content-Type': 'application/octet-stream' },
        body: payload,
      });
    } catch {
      return { error: 'The SharePoint update was interrupted. The result is unknown; check the file before retrying.', outcomeUnknown: true };
    }
    if (updated.status === 401 || updated.status === 403) {
      return { error: 'SharePoint rejected the update. Check sign-in and edit access.', signInRequired: true };
    }
    if (updated.status >= 500) return { error: `SharePoint returned ${updated.status}. The update result is unknown; check the file before retrying.`, outcomeUnknown: true };
    if (!updated.ok) return { error: `SharePoint rejected the update (${updated.status}).` };
    const check = await fetch(contentUrl, options);
    if (!check.ok || await check.text() !== payload) {
      return { error: 'The update could not be verified. Check the file before retrying.', outcomeUnknown: true };
    }
    return { ok: true };
  } catch {
    return { outcomeUnknown: writeStarted, error: writeStarted
      ? 'The update could not be verified. Check the file before retrying.'
      : 'Could not access the SharePoint file. Check the connection and sign-in.' };
  }
}
async function readRemoteCalendar(message, parentSignal) {
  const { url, error } = parseSharePointLink(message);
  if (error) return { error };
  url.searchParams.set('download', '1');

  const allowed = await chrome.permissions.contains({ origins: [`${url.origin}/*`] });
  if (!allowed) return { error: 'Allow SharePoint access, then connect again.' };
  try {
    await protectRedirects();
  } catch {
    return { error: 'Could not enable SharePoint redirect protection.' };
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parentSignal.aborted) controller.abort();
  else parentSignal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 20_000);
  try {
    const response = await fetch(url.href, {
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!isSharePointUrl(new URL(response.url)) || response.status === 401 || response.status === 403 ||
        (response.headers.get('content-type') ?? '').toLowerCase().includes('text/html')) {
      return { error: 'Sign in to SharePoint and confirm that you can access the file.', openFileSuggested: true };
    }
    if (!response.ok) return { error: `SharePoint request failed (${response.status}).` };
    if (!response.body) return { error: 'The SharePoint file could not be read.' };

    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return { error: 'The SharePoint file exceeds the 10 MiB limit.' };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    let data;
    try {
      data = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return { error: 'The SharePoint file is not valid JSON.' };
    }
    return { data };
  } catch (error) {
    if (controller.signal.aborted) return { error: 'The SharePoint request timed out or was cancelled.' };
    return { error: 'Could not read the SharePoint file. Check your connection or SharePoint sign-in.', openFileSuggested: true };
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener('abort', abort);
  }
}
