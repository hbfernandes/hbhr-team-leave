const maxBytes = 10 * 1024 * 1024;
let redirectProtection;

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
  if (message?.type !== 'open-sharepoint-access' || !isAllowedSender(sender)) return;
  chrome.tabs.create({ url: chrome.runtime.getURL('sharepoint-access.html') })
    .then(() => sendResponse({ ok: true }))
    .catch(() => sendResponse({ error: 'Could not open the SharePoint access page.' }));
  return true;
});

chrome.runtime.onConnect.addListener((port) => {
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

async function readRemoteCalendar(message, parentSignal) {
  if (!message || typeof message.url !== 'string' || message.url.length > 4096) {
    return { error: 'Enter a valid SharePoint sharing link.' };
  }
  let url;
  try {
    url = new URL(message.url);
  } catch {
    return { error: 'Enter a valid SharePoint sharing link.' };
  }
  if (!isSharePointUrl(url)) {
    return { error: 'Use an HTTPS link from a SharePoint site.' };
  }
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
      return { error: 'Sign in to SharePoint and confirm that you can access the file.' };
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
    return { error: 'Could not read the SharePoint file. Check your connection, or open SharePoint and sign in.' };
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener('abort', abort);
  }
}
