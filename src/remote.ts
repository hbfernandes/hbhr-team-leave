import { AdapterError, parseCalendar } from './adapter';
import { dateOnly, type CalendarResult } from './domain';

export interface RemoteCalendar {
  calendar: CalendarResult;
  coverage: { start: string; end: string };
  extractedOn: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseRemoteCalendar(value: unknown): RemoteCalendar {
  if (!isRecord(value) || !isRecord(value.coverage)) {
    throw new AdapterError('The remote file is missing coverage metadata.');
  }
  const { start, end } = value.coverage;
  if (typeof start !== 'string' || dateOnly(start) !== start ||
      typeof end !== 'string' || dateOnly(end) !== end || start > end) {
    throw new AdapterError('The remote file coverage dates are invalid.');
  }
  const extractedOn = value.extracted_on;
  if (typeof extractedOn !== 'string') throw new AdapterError('The remote file extraction timestamp is invalid.');
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(extractedOn);
  const timestamp = match ? new Date(extractedOn) : null;
  const normalized = match ? `${match[1]}.${(match[2] ?? '').padEnd(3, '0')}Z` : '';
  if (!timestamp || Number.isNaN(timestamp.getTime()) || timestamp.toISOString() !== normalized) {
    throw new AdapterError('The remote file extraction timestamp is invalid.');
  }
  if (!Array.isArray(value.calendar_data)) {
    throw new AdapterError('The remote file calendar data is missing.');
  }
  return { calendar: parseCalendar(value, null), coverage: { start, end }, extractedOn };
}

export function fetchRemoteCalendar(url: string, signal: AbortSignal): Promise<RemoteCalendar> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Remote calendar request aborted.', 'AbortError'));
      return;
    }
    const port = chrome.runtime.connect({ name: 'remote-calendar' });
    let settled = false;
    const finish = (): void => {
      settled = true;
      signal.removeEventListener('abort', abort);
      port.disconnect();
    };
    const abort = (): void => {
      if (settled) return;
      finish();
      reject(new DOMException('Remote calendar request aborted.', 'AbortError'));
    };
    signal.addEventListener('abort', abort, { once: true });
    port.onDisconnect.addListener(() => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      reject(new AdapterError('The remote calendar connection was interrupted.', 'network'));
    });
    port.onMessage.addListener((message: unknown) => {
      if (settled) return;
      finish();
      if (!isRecord(message)) {
        reject(new AdapterError('The remote calendar response was invalid.'));
      } else if (typeof message.error === 'string') {
        reject(new AdapterError(message.error, message.openFileSuggested === true ? 'sharepoint-access' : 'malformed'));
      } else {
        try {
          resolve(parseRemoteCalendar(message.data));
        } catch (error) {
          reject(error);
        }
      }
    });
    port.postMessage({ url });
  });
}
