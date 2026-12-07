import type { AdminCalendarExport } from './adapter';

export interface PublisherResult {
  ok?: boolean;
  error?: string;
  signInRequired?: boolean;
  outcomeUnknown?: boolean;
}

export function publisherRequest(
  action: 'validate' | 'publish',
  url: string,
  signal: AbortSignal,
  data?: AdminCalendarExport,
): Promise<PublisherResult> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Request cancelled.', 'AbortError'));
      return;
    }
    const port = chrome.runtime.connect({ name: 'publish-calendar' });
    let settled = false;
    const finish = (): void => {
      settled = true;
      signal.removeEventListener('abort', abort);
      port.disconnect();
    };
    const abort = (): void => {
      if (settled) return;
      finish();
      reject(new DOMException('Request cancelled.', 'AbortError'));
    };
    signal.addEventListener('abort', abort, { once: true });
    port.onDisconnect.addListener(() => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      reject(new Error('The SharePoint connection was interrupted. The update result may be unknown.'));
    });
    port.onMessage.addListener((message: unknown) => {
      finish();
      if (!message || typeof message !== 'object' || Array.isArray(message)) {
        reject(new Error('The SharePoint response was invalid.'));
        return;
      }
      const result = message as Record<string, unknown>;
      if (result.ok === true) resolve({ ok: true });
      else if (typeof result.error === 'string') {
        resolve({ error: result.error, signInRequired: result.signInRequired === true, outcomeUnknown: result.outcomeUnknown === true });
      } else reject(new Error('The SharePoint response was invalid.'));
    });
    port.postMessage({ action, url, data });
  });
}
