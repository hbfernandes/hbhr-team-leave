import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { fetchAccountIdentity, fetchAdminCalendar } from './adapter';
import { publisherRequest } from './publisher';
import { clearPublishPending, defaultPublishWindow, loadPublishLink, loadPublishWindow, markPublishPending, pendingPublishKeys, type PublishWindow, removePublishLink, savePublishSettings } from './storage';

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'The operation failed.';
}

function parseMonths(text: string): number | null {
  const value = Number(text);
  return text.trim() !== '' && Number.isInteger(value) && value >= 0 && value <= 24 ? value : null;
}

export function AdminPublisher({ onDone, refreshKey, scope, view }: {
  onDone: () => void;
  refreshKey: number;
  scope: string;
  view: 'settings' | 'status';
}): ReactElement {
  const [url, setUrl] = useState('');
  const [savedUrl, setSavedUrl] = useState('');
  const [monthsBefore, setMonthsBefore] = useState(String(defaultPublishWindow.monthsBefore));
  const [monthsAfter, setMonthsAfter] = useState(String(defaultPublishWindow.monthsAfter));

  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pendingCheckFailed, setPendingCheckFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [signInRequired, setSignInRequired] = useState(false);
  const [pendingKeys, setPendingKeys] = useState<string[]>([]);
  const pendingUpdate = pendingKeys.length > 0;
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    const active = new AbortController();
    lifetime.current = active;
    return () => active.abort();
  }, []);

  async function publish(link: string, signal: AbortSignal): Promise<void> {
    setBusy(true);
    setError('');
    setNotice('');
    setSignInRequired(false);
    let pendingKey = '';
    try {
      if (scope.startsWith('hbhr:company:')) {
        const identity = await fetchAccountIdentity(signal);
        if (identity.scope !== scope) throw new Error('The HBHR account changed. Leave Team Leave and open it again.');
      }
      const calendar = await fetchAdminCalendar(await loadPublishWindow(scope), signal);
      if (signal.aborted) return;
      pendingKey = await markPublishPending(scope);
      if (signal.aborted) return;
      const result = await publisherRequest('publish', link, signal, calendar);
      if (signal.aborted) return;
      if (!result.outcomeUnknown) {
        await clearPublishPending([pendingKey]);
        pendingKey = '';
      } else setPendingKeys([pendingKey]);
      if (result.error) {
        setError(result.error);
        setSignInRequired(result.signInRequired === true);
      } else {
        setNotice(`Calendar updated for ${calendar.coverage.start} to ${calendar.coverage.end}.`);
      }
    } catch (reason) {
      if (!signal.aborted) {
        if (pendingKey) setPendingKeys([pendingKey]);
        setError(pendingKey
          ? `${message(reason)} The update result may be unknown. Check the file before retrying.`
          : message(reason));
      }
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const active = new AbortController();
    setLoading(true);
    setLoadFailed(false);
    setPendingCheckFailed(false);
    void Promise.allSettled([loadPublishLink(scope), pendingPublishKeys(scope), loadPublishWindow(scope)]).then(([linkResult, pendingResult, windowResult]) => {
      if (active.signal.aborted) return;
      if (windowResult.status === 'fulfilled') {
        setMonthsBefore(String(windowResult.value.monthsBefore));
        setMonthsAfter(String(windowResult.value.monthsAfter));
      } else {
        setError(`Export window could not be loaded: ${message(windowResult.reason)}`);
      }
      if (pendingResult.status === 'rejected') {
        setPendingCheckFailed(true);
        setError(message(pendingResult.reason));
        setLoading(false);
        return;
      }
      const pending = pendingResult.value;
      setPendingKeys(pending);
      if (linkResult.status === 'rejected') {
        setError(message(linkResult.reason));
        setLoadFailed(true);
        setLoading(false);
        return;
      }
      const link = linkResult.value;
      setUrl(link ?? '');
      setSavedUrl(link ?? '');
      setLoading(false);
    });
    return () => active.abort();
  }, [scope, refreshKey]);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const active = lifetime.current;
    if (!active) return;
    const before = parseMonths(monthsBefore);
    const after = parseMonths(monthsAfter);
    if (before === null || after === null) {
      setError('Enter whole numbers from 0 to 24 for the export window.');
      return;
    }
    setBusy(true);
    setNotice('');
    setError('');
    setSignInRequired(false);
    try {
      const link = url.trim();
      const result = await publisherRequest('validate', link, active.signal);
      if (active.signal.aborted) return;
      if (result.error) {
        setError(result.error);
        setSignInRequired(result.signInRequired === true);
        return;
      }
      await savePublishSettings(scope, link, { monthsBefore: before, monthsAfter: after } satisfies PublishWindow);
      if (!active.signal.aborted) {
        setSavedUrl(link);
        setUrl(link);
        setLoadFailed(false);
        setNotice('Settings saved.');
      }
    } catch (reason) {
      if (!active.signal.aborted) setError(message(reason));
    } finally {
      if (!active.signal.aborted) setBusy(false);
    }
  }

  async function forget(): Promise<void> {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await removePublishLink(scope);
      setSavedUrl('');
      setUrl('');
      setLoadFailed(false);
      setNotice('Publishing link removed.');
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  async function openAccess(): Promise<void> {
    try {
      const result: { error?: string } = await chrome.runtime.sendMessage({ type: 'open-sharepoint-access' });
      if (result?.error) setError(result.error);
    } catch (reason) {
      setError(message(reason));
    }
  }

  async function openSignIn(): Promise<void> {
    try {
      const result: { error?: string } = await chrome.runtime.sendMessage({ type: 'show-publisher-signin' });
      if (result?.error) setError(result.error);
    } catch (reason) {
      setError(message(reason));
    }
  }

  async function acknowledgePending(): Promise<void> {
    setBusy(true);
    try {
      await clearPublishPending(pendingKeys);
      setPendingKeys(await pendingPublishKeys(scope));
      setError('');
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  if (view === 'settings') {
    return (
      <form className="dialog-form" onSubmit={(event) => void save(event)}>
        <p className="export-window-label">Export <input
          aria-label="Months before current date"
          disabled={loading || busy || pendingUpdate || pendingCheckFailed}
          max={24}
          min={0}
          onChange={(event) => setMonthsBefore(event.target.value)}
          required
          step={1}
          type="number"
          value={monthsBefore}
        /> months before and <input
          aria-label="Months after current date"
          disabled={loading || busy || pendingUpdate || pendingCheckFailed}
          max={24}
          min={0}
          onChange={(event) => setMonthsAfter(event.target.value)}
          required
          step={1}
          type="number"
          value={monthsAfter}
        /> months after current date.</p>
        <label className="field-label" htmlFor="publish-link">SharePoint file link
          <input
            autoComplete="off"
            data-dialog-autofocus={true}
            disabled={loading || busy || pendingUpdate || pendingCheckFailed}
            id="publish-link"
            onChange={(event) => setUrl(event.target.value)}
            required
            type="url"
            value={url}
          />
        </label>
        <p className="precision-note">Allow SharePoint access, then enter the link and select Save. Save checks the link and keeps it, with the export window above, on this browser for this workspace. Publishing replaces all previous contents of the file with the export window above.</p>
        {busy && <p className="status-message" role="status">Checking SharePoint...</p>}
        {notice && <p className="status-message" role="status">{notice}</p>}
        {error && <p className="status-message status-message--error" role="alert">{error}</p>}
        {signInRequired && <button onClick={() => void openSignIn()} type="button">Open SharePoint sign-in</button>}
        <div className="dialog-actions">
          <button onClick={() => void openAccess()} type="button">Allow SharePoint access</button>
          {(savedUrl || loadFailed) && <button disabled={loading || busy || pendingUpdate || pendingCheckFailed} onClick={() => void forget()} type="button">Remove saved link</button>}
          <button disabled={loading || busy || pendingUpdate || pendingCheckFailed} type="submit">Save</button>
          <button onClick={onDone} type="button">Close</button>
        </div>
      </form>
    );
  }

  return (
    <div className="dialog-form">
      <p className="precision-note">{loading
        ? 'Checking the saved publishing link...'
        : savedUrl ? 'A publishing link is saved. Select Update calendar file to replace its contents with the current admin calendar for the saved export window.' : 'No publishing link is saved. Open the publish settings to add one.'}</p>
      {busy && <p className="status-message" role="status">Working with SharePoint...</p>}
      {notice && <p className="status-message" role="status">{notice}</p>}
      {error && <p className="status-message status-message--error" role="alert">{error}</p>}
      {signInRequired && <button onClick={() => void openSignIn()} type="button">Open SharePoint sign-in</button>}
      {pendingUpdate && <div className="status-message status-message--error" role="alert">
        <p>A previous update may have completed. Check the SharePoint file before retrying.</p>
        <button disabled={busy} onClick={() => void acknowledgePending()} type="button">I checked the file</button>
      </div>}
      <div className="dialog-actions">
        <button className="primary-button" data-dialog-autofocus={true} disabled={loading || busy || !savedUrl || pendingUpdate || pendingCheckFailed} onClick={() => {
          if (lifetime.current) void publish(savedUrl, lifetime.current.signal);
        }} type="button">Update calendar file</button>
        <button disabled={busy} onClick={onDone} type="button">Done</button>
      </div>
    </div>
  );
}
