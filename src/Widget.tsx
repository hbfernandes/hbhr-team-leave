import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  defaultWorkspace,
  overlaps,
  periodDays,
  periodMonths,
  periodRange,
  shiftPeriod,
  type CalendarResult,
  type Employee,
  type Group,
  type Leave,
  type Preferences,
  type TimelinePeriod,
  type Workspace,
} from './domain';
import { AdapterError, fetchCalendar, fetchCalendarRange, fetchDirectory, fetchEveryoneCalendar } from './adapter';
import { fetchRemoteCalendar, type RemoteCalendar } from './remote';
import { AdminPublisher } from './AdminPublisher';
import { extractLeaveType, leaveIndicator, unknownLeaveIndicator, type LeaveIndicator } from './leave-indicator';
import {
  exportGroups,
  inspectWorkspace,
  loadRemoteLink,
  mergeGroups,
  parseImport,
  recoverLegacyWorkspace,
  removeRemoteLink,
  saveRemoteLink,
  saveWorkspace,
  subscribeWorkspace,
} from './storage';

type DirectoryStatus = 'idle' | 'loading' | 'ready' | 'error';
type CalendarStatus = 'idle' | 'loading' | 'ready' | 'stale' | 'error';
type DialogName = 'groups' | 'import' | 'export' | 'remote' | 'publish' | 'publish-settings' | null;

interface GroupDraft {
  id: string | null;
  name: string;
  memberIds: string[];
}

interface ImportPreview {
  scope: string;
  groups: Group[];
  unresolvedIds: string[];
  scopeMismatch: boolean;
}

const MAX_IMPORT_BYTES = 256 * 1024;

function currentDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function formatMonth(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, monthNumber - 1, 1)));
}

function formatDay(date: string): { number: string; weekday: string } {
  const [year, month, day] = date.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 1, day));
  return {
    number: String(day),
    weekday: new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      timeZone: 'UTC',
    }).format(value),
  };
}

function formatDate(date: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

function formatPeriod(period: TimelinePeriod, start: string, end: string): string {
  if (period === 'month') return formatMonth(start.slice(0, 7));
  if (period === 'year') return start.slice(0, 4);
  if (period === 'three-months') return `${formatMonth(start.slice(0, 7))} – ${formatMonth(end.slice(0, 7))}`;
  return `${formatDate(start)} – ${formatDate(end)}`;
}

function formatLastRefreshed(value: string | null): string {
  if (!value) {
    return 'Last successful refresh: none';
  }

  return `Last successful refresh: ${formatTimestamp(value)}`;
}

function formatTimestamp(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
}

function formatCoverageDate(date: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`));
}

function createGroupId(groups: Group[]): string {
  const existing = new Set(groups.map((group) => group.id));
  let candidate = `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  while (existing.has(candidate)) {
    candidate = `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
  return candidate;
}

function dateInRange(date: string, start: string, end: string): boolean {
  return date >= start && date <= end;
}

function distinctValues(
  employees: Employee[],
  key: keyof Pick<Employee, 'department' | 'manager' | 'region'>,
): string[] {
  return Array.from(new Set(employees.map((employee) => employee[key]).filter(Boolean))).sort((left, right) =>
    left.localeCompare(right),
  );
}

function uniqueIds(ids: string[]): string[] {
  return Array.from(new Set(ids));
}

function OverviewMultiSelect({
  id,
  label,
  allLabel,
  options,
  selected,
  onChange,
}: {
  id: string;
  label: string;
  allLabel: string;
  options: string[];
  selected: string[];
  onChange: (selected: string[]) => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const values = Array.from(new Set([...options, ...selected])).sort((left, right) => left.localeCompare(right));
  const summary = selected.length === 0 ? allLabel : selected.length === 1 ? selected[0] : `${selected.length} selected`;

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent): void {
      if (containerRef.current && !event.composedPath().includes(containerRef.current)) setOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  return (
    <div
      className="overview-multiselect"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
      ref={containerRef}
    >
      <span className="overview-multiselect__label" id={`${id}-label`}>{label}</span>
      <button
        aria-controls={open ? `${id}-options` : undefined}
        aria-expanded={open}
        aria-labelledby={`${id}-label ${id}-summary`}
        className="overview-multiselect__trigger"
        onClick={() => setOpen(!open)}
        ref={buttonRef}
        type="button"
      >
        <span id={`${id}-summary`}>{summary}</span>
        <span aria-hidden="true" className="overview-multiselect__arrow">▾</span>
      </button>
      {open && (
        <div className="overview-multiselect__panel" id={`${id}-options`}>
          <fieldset className="overview-multiselect__options">
            <legend className="sr-only">{label}</legend>
            {values.map((value) => (
              <label className="overview-multiselect__option" key={value}>
                <input
                  checked={selected.includes(value)}
                  onChange={(event) => onChange(event.target.checked ? [...selected, value] : selected.filter((item) => item !== value))}
                  type="checkbox"
                />
                <span>{value}</span>
              </label>
            ))}
          </fieldset>
          <button className="overview-multiselect__clear" disabled={selected.length === 0} onClick={() => onChange([])} type="button">Clear</button>
        </div>
      )}
    </div>
  );
}

function WidgetDialog({
  children,
  description,
  id,
  onCancel,
  title,
  dialogRef,
}: {
  children: ReactNode;
  description: string;
  id: string;
  onCancel: () => void;
  title: string;
  dialogRef: RefObject<HTMLDialogElement | null>;
}): ReactElement {
  return (
    <dialog
      aria-describedby={`${id}-description`}
      aria-labelledby={`${id}-title`}
      className="hbhr-dialog"
      id={id}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      ref={dialogRef}
    >
      <div className="hbhr-dialog__panel">
        <div className="hbhr-dialog__header">
          <div>
            <p className="hbhr-kicker">Team Leave</p>
            <h2 id={`${id}-title`}>{title}</h2>
            <p id={`${id}-description`}>{description}</p>
          </div>
          <button aria-label="Close dialog" className="icon-button" onClick={onCancel} type="button">
            <span aria-hidden="true">x</span>
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function SettingsIcon(): ReactElement {
  return (
    <svg aria-hidden="true" fill="none" height="18" viewBox="0 0 24 24" width="18">
      <path d="M10 2h4l.4 2.1 1.7.7 1.8-1.2 2.5 2.5-1.2 1.8.7 1.7 2.1.4v4l-2.1.4-.7 1.7 1.2 1.8-2.5 2.5-1.8-1.2-1.7.7L14 22h-4l-.4-2.1-1.7-.7-1.8 1.2-2.5-2.5 1.2-1.8-.7-1.7L2 14v-4l2.1-.4.7-1.7-1.2-1.8 2.5-2.5 1.8 1.2 1.7-.7L10 2Z" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.5" />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function Widget({ adminMode = false, scope, legacyScope }: { adminMode?: boolean; scope: string; legacyScope?: string }): ReactElement {
  const [mode, setMode] = useState<'everyone' | 'teams'>('everyone');
  const [calendarSource, setCalendarSource] = useState<'hbhr' | 'remote'>('hbhr');
  const [remoteScope, setRemoteScope] = useState('');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [savedRemoteUrl, setSavedRemoteUrl] = useState('');
  const [remoteLinkReadFailed, setRemoteLinkReadFailed] = useState(false);
  const [remoteLinkLoading, setRemoteLinkLoading] = useState(false);
  const [remoteCalendar, setRemoteCalendar] = useState<RemoteCalendar | null>(null);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteError, setRemoteError] = useState('');
  const [remoteAccessErrorUrl, setRemoteAccessErrorUrl] = useState('');
  const [overviewSearch, setOverviewSearch] = useState('');
  const [overviewDepartment, setOverviewDepartment] = useState<string[]>([]);
  const [overviewManager, setOverviewManager] = useState<string[]>([]);
  const [overviewRegion, setOverviewRegion] = useState<string[]>([]);
  const [workspace, setWorkspace] = useState<Workspace>(() => defaultWorkspace());
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [legacyRecoveryAvailable, setLegacyRecoveryAvailable] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [workspaceScope, setWorkspaceScope] = useState('');
  const [storageError, setStorageError] = useState('');
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [directoryStatus, setDirectoryStatus] = useState<DirectoryStatus>('idle');
  const [directoryError, setDirectoryError] = useState('');
  const [anchorDate, setAnchorDate] = useState(currentDate);
  const [period, setPeriod] = useState<TimelinePeriod>('month');
  const [calendar, setCalendar] = useState<CalendarResult | null>(null);
  const [calendarStatus, setCalendarStatus] = useState<CalendarStatus>('idle');
  const [calendarError, setCalendarError] = useState('');
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [directoryRefresh, setDirectoryRefresh] = useState(0);
  const [calendarRefresh, setCalendarRefresh] = useState(0);
  const [thresholdInput, setThresholdInput] = useState('3');
  const [activeDialog, setActiveDialog] = useState<DialogName>(null);
  const [groupDraft, setGroupDraft] = useState<GroupDraft | null>(null);
  const [groupFormError, setGroupFormError] = useState('');
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [managerFilter, setManagerFilter] = useState('');
  const [regionFilter, setRegionFilter] = useState('');
  const [importText, setImportText] = useState('');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [importError, setImportError] = useState('');
  const [importScopeConfirmed, setImportScopeConfirmed] = useState(false);
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [exportText, setExportText] = useState('');

  const directoryRequestId = useRef(0);
  const calendarRequestId = useRef(0);
  const remoteController = useRef<AbortController | null>(null);
  const remoteStorageQueue = useRef<Promise<void>>(Promise.resolve());
  const remoteContext = useRef(0);
  const remoteScopeContext = useRef(0);
  const calendarSourceRef = useRef<'hbhr' | 'remote'>('hbhr');
  const workspaceLoadedRef = useRef(false);
  const calendarKeyRef = useRef('');
  const calendarValueKeyRef = useRef('');
  const calendarValueRef = useRef<CalendarResult | null>(null);
  const saveSequence = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingWorkspaceSaves = useRef(new Map<string, number>());
  const groupDialogRef = useRef<HTMLDialogElement>(null);
  const importDialogRef = useRef<HTMLDialogElement>(null);
  const exportDialogRef = useRef<HTMLDialogElement>(null);
  const remoteDialogRef = useRef<HTMLDialogElement>(null);
  const publishDialogRef = useRef<HTMLDialogElement>(null);
  const publishSettingsDialogRef = useRef<HTMLDialogElement>(null);
  const [publishRefresh, setPublishRefresh] = useState(0);
  const focusReturnRef = useRef<HTMLElement | null>(null);
  const timelineShellRef = useRef<HTMLDivElement>(null);

  const selectedGroupId = workspace.preferences.selectedGroupId;
  const activeSource = calendarSource === 'remote' && remoteScope === scope ? 'remote' : 'hbhr';
  const remoteSettingsAvailable = activeSource === 'remote' || activeDialog === 'remote';
  const showOpenSharePoint = activeSource === 'remote' && remoteAccessErrorUrl !== '';
  const displayedRemoteError = remoteError && showOpenSharePoint
    ? `${remoteError} Select Open SharePoint, sign in if needed, and select ${activeDialog === 'remote' ? 'Connect' : 'Refresh'}.`
    : remoteError;
  const selectedGroup = workspace.groups.find((group) => group.id === selectedGroupId) ?? null;
  const selectedMemberKey = selectedGroup?.memberIds.join(',') ?? '';
  const { start: rangeStart, end: rangeEnd } = periodRange(anchorDate, period);
  const rangeLabel = formatPeriod(period, rangeStart, rangeEnd);
  const activeCalendarKey = mode === 'everyone'
    ? `${scope}|everyone|${period}|${rangeStart}|${rangeEnd}`
    : `${scope}|teams|${selectedGroup?.id ?? ''}|${period}|${rangeStart}|${rangeEnd}|${selectedMemberKey}`;
  const displayedCalendar = activeSource === 'remote'
    ? remoteCalendar?.calendar ?? null
    : calendarValueKeyRef.current === activeCalendarKey ? calendar : null;
  const days = periodDays(rangeStart, rangeEnd);
  const months = periodMonths(rangeStart, rangeEnd);
  const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
  const missingMemberIds = selectedGroup
    ? selectedGroup.memberIds.filter((memberId) => !employeeById.has(memberId))
    : [];

  useEffect(() => {
    let active = true;
    remoteContext.current += 1;
    remoteScopeContext.current += 1;
    setWorkspaceReady(false);
    workspaceLoadedRef.current = false;
    setLegacyRecoveryAvailable(false);
    setRecoveryBusy(false);
    setWorkspaceScope('');
    setWorkspace(defaultWorkspace());
    setEmployees([]);
    setStorageError('');
    setCalendar(null);
    setCalendarStatus('idle');
    setCalendarError('');
    setLastRefreshedAt(null);
    remoteController.current?.abort();
    remoteController.current = null;
    setCalendarSource('hbhr');
    calendarSourceRef.current = 'hbhr';
    setRemoteScope('');
    setRemoteUrl('');
    setSavedRemoteUrl('');
    setRemoteLinkReadFailed(false);
    setRemoteLinkLoading(false);
    setRemoteCalendar(null);
    setRemoteLoading(false);
    setRemoteError('');
    setRemoteAccessErrorUrl('');
    setActiveDialog(null);
    calendarKeyRef.current = '';
    calendarValueKeyRef.current = '';
    calendarValueRef.current = null;

    let unsubscribe = (): void => undefined;
    try {
      unsubscribe = subscribeWorkspace(scope, (nextWorkspace) => {
        if (!active) {
          return;
        }
        if (pendingWorkspaceSaves.current.has(scope)) {
          nextWorkspace = {
            ...nextWorkspace,
            preferences: { ...nextWorkspace.preferences, calendarSource: calendarSourceRef.current },
          };
        }
        if (workspaceLoadedRef.current) {
          applyCalendarSource(nextWorkspace.preferences.calendarSource);
        }
        setWorkspace(nextWorkspace);
        setThresholdInput(String(nextWorkspace.preferences.threshold));
      });
    } catch (error) {
      if (active) {
        setStorageError(errorMessage(error, 'Workspace storage is unavailable.'));
      }
    }

    void inspectWorkspace(scope)
      .then(async (inspection) => {
        if (!active) {
          return;
        }
        if (inspection.status === 'valid') {
          applyCalendarSource(inspection.workspace.preferences.calendarSource);
          workspaceLoadedRef.current = true;
          setWorkspace(inspection.workspace);
          setThresholdInput(String(inspection.workspace.preferences.threshold));
          setWorkspaceScope(scope);
          setWorkspaceReady(true);
          return;
        }
        if (inspection.status === 'invalid') {
          workspaceLoadedRef.current = true;
          setWorkspace(defaultWorkspace());
          setThresholdInput('3');
          setWorkspaceScope(scope);
          setStorageError('Saved workspace data was invalid. No saved teams were loaded.');
          setWorkspaceReady(true);
          return;
        }
        if (!legacyScope) {
          workspaceLoadedRef.current = true;
          setWorkspace(defaultWorkspace());
          workspaceLoadedRef.current = true;
          setThresholdInput('3');
          setWorkspaceScope(scope);
          setWorkspaceReady(true);
          return;
        }
        const legacyInspection = await inspectWorkspace(legacyScope);
        if (!active) {
          return;
        }
        if (legacyInspection.status === 'valid') {
          setLegacyRecoveryAvailable(true);
          return;
        }
        setWorkspace(defaultWorkspace());
        workspaceLoadedRef.current = true;
        setThresholdInput('3');
        setWorkspaceScope(scope);
        if (legacyInspection.status === 'invalid') {
          setStorageError('A previous workspace could not be recovered because its saved data is invalid. The original entry was kept.');
        }
        setWorkspaceReady(true);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setWorkspace(defaultWorkspace());
        setThresholdInput('3');
        setWorkspaceScope(scope);
        setStorageError(errorMessage(error, 'Could not load saved teams.'));
        setWorkspaceReady(true);
      });

    return () => {
      active = false;
      remoteContext.current += 1;
      remoteScopeContext.current += 1;
      remoteController.current?.abort();
      unsubscribe();
    };
  }, [legacyScope, scope]);

  useEffect(() => {
    if (!remoteSettingsAvailable) return;
    let active = true;
    const context = remoteContext.current;
    setRemoteLinkLoading(true);
    setRemoteLinkReadFailed(false);
    void remoteStorageQueue.current
      .then(() => loadRemoteLink(scope))
      .then((url) => {
        if (!active || remoteContext.current !== context) return;
        setSavedRemoteUrl(url ?? '');
        setRemoteUrl(url ?? '');
        if (url && activeSource === 'remote') void connectRemote(url, false);
      })
      .catch(() => {
        if (active && remoteContext.current === context) {
          setRemoteLinkReadFailed(true);
          setRemoteError('Could not load the saved SharePoint link.');
        }
      })
      .finally(() => {
        if (active && remoteContext.current === context) setRemoteLinkLoading(false);
      });
    return () => { active = false; };
  }, [remoteSettingsAvailable, scope]);

  async function handleLegacyRecovery(accept: boolean): Promise<void> {
    if (!legacyScope || recoveryBusy) {
      return;
    }
    if (!accept) {
      workspaceLoadedRef.current = true;
      setLegacyRecoveryAvailable(false);
      setWorkspace(defaultWorkspace());
      setThresholdInput('3');
      setWorkspaceScope(scope);
      setWorkspaceReady(true);
      return;
    }

    setRecoveryBusy(true);
    setStorageError('');
    try {
      const result = await recoverLegacyWorkspace(scope, legacyScope, true);
      if (result.status === 'recovered' || result.status === 'destination-exists') {
        applyCalendarSource(result.workspace.preferences.calendarSource);
        workspaceLoadedRef.current = true;
        setWorkspace(result.workspace);
        setThresholdInput(String(result.workspace.preferences.threshold));
        setWorkspaceScope(scope);
        setLegacyRecoveryAvailable(false);
        setWorkspaceReady(true);
      } else if (result.status === 'source-invalid') {
        workspaceLoadedRef.current = true;
        setStorageError('The previous workspace was invalid and could not be recovered. The original entry was kept.');
        setLegacyRecoveryAvailable(false);
        setWorkspace(defaultWorkspace());
        setWorkspaceScope(scope);
        setWorkspaceReady(true);
      } else if (result.status === 'destination-invalid') {
        workspaceLoadedRef.current = true;
        setStorageError('The verified workspace destination is invalid. No legacy data was copied.');
        setLegacyRecoveryAvailable(false);
        setWorkspace(defaultWorkspace());
        setWorkspaceScope(scope);
        setWorkspaceReady(true);
      } else {
        workspaceLoadedRef.current = true;
        setStorageError('The previous workspace is no longer available. The original entry was kept.');
        setLegacyRecoveryAvailable(false);
        setWorkspace(defaultWorkspace());
        setWorkspaceScope(scope);
        setWorkspaceReady(true);
      }
    } catch (error) {
      workspaceLoadedRef.current = true;
      setStorageError(`Could not recover the previous workspace: ${errorMessage(error, 'storage error')} The original entry was kept.`);
      setLegacyRecoveryAvailable(false);
      setWorkspace(defaultWorkspace());
      setWorkspaceScope(scope);
      setWorkspaceReady(true);
    } finally {
      setRecoveryBusy(false);
    }
  }

  useEffect(() => {
    const requestId = ++directoryRequestId.current;
    const controller = new AbortController();
    setDirectoryStatus('loading');
    setDirectoryError('');

    void fetchDirectory(controller.signal)
      .then((nextEmployees) => {
        if (controller.signal.aborted || requestId !== directoryRequestId.current) {
          return;
        }
        setEmployees(nextEmployees);
        setDirectoryStatus('ready');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || requestId !== directoryRequestId.current) {
          return;
        }
        setDirectoryStatus('error');
        setDirectoryError(errorMessage(error, 'Could not refresh the HBHR directory.'));
      });

    return () => controller.abort();
  }, [scope, directoryRefresh]);

  useEffect(() => {
    const group = workspace.groups.find((candidate) => candidate.id === workspace.preferences.selectedGroupId);
    const memberIds = group?.memberIds ?? [];
    const requestKey = mode === 'everyone'
      ? `${scope}|everyone|${period}|${rangeStart}|${rangeEnd}`
      : `${scope}|teams|${group?.id ?? ''}|${period}|${rangeStart}|${rangeEnd}|${memberIds.join(',')}`;
    const requestId = ++calendarRequestId.current;
    const controller = new AbortController();
    const keyChanged = calendarKeyRef.current !== requestKey;
    calendarKeyRef.current = requestKey;

    if (keyChanged) {
      setCalendar(null);
      calendarValueKeyRef.current = '';
      calendarValueRef.current = null;
    }

    if (activeSource !== 'hbhr' || workspaceScope !== scope || !workspaceReady || (mode === 'teams' && (!group || memberIds.length === 0))) {
      controller.abort();
      setCalendarStatus('idle');
      setCalendarError('');
      return () => controller.abort();
    }

    setCalendarStatus('loading');
    setCalendarError('');
    const requestMemberIds = [...memberIds];

    const request = rangeStart.slice(0, 7) === rangeEnd.slice(0, 7)
      ? mode === 'everyone'
        ? fetchEveryoneCalendar(rangeStart.slice(0, 7), controller.signal, adminMode)
        : fetchCalendar(rangeStart.slice(0, 7), requestMemberIds, controller.signal, adminMode)
      : fetchCalendarRange(rangeStart, rangeEnd, mode === 'everyone' ? null : requestMemberIds, controller.signal, adminMode);
    void request
      .then((result) => {
        if (
          controller.signal.aborted ||
          requestId !== calendarRequestId.current ||
          calendarKeyRef.current !== requestKey
        ) {
          return;
        }
        setCalendar(result);
        calendarValueKeyRef.current = requestKey;
        calendarValueRef.current = result;
        setCalendarStatus('ready');
        setLastRefreshedAt(new Date().toISOString());
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          requestId !== calendarRequestId.current ||
          calendarKeyRef.current !== requestKey
        ) {
          return;
        }
        setCalendarStatus(
          calendarValueKeyRef.current === requestKey && calendarValueRef.current ? 'stale' : 'error',
        );
        setCalendarError(errorMessage(error, 'Could not refresh the team calendar.'));
      });

    return () => controller.abort();
  }, [
    adminMode,
    calendarRefresh,
    activeSource,
    mode,
    period,
    rangeStart,
    rangeEnd,
    scope,
    mode === 'teams' ? selectedGroupId : '',
    mode === 'teams' ? selectedMemberKey : '',
    workspaceScope,
    workspaceReady,
  ]);

  useEffect(() => {
    const dialogs: Array<[DialogName, HTMLDialogElement | null]> = [
      ['groups', groupDialogRef.current],
      ['import', importDialogRef.current],
      ['export', exportDialogRef.current],
      ['remote', remoteDialogRef.current],
      ['publish', publishDialogRef.current],
      ['publish-settings', publishSettingsDialogRef.current],
    ];

    for (const [name, dialog] of dialogs) {
      if (!dialog) {
        continue;
      }
      if (name === activeDialog && !dialog.open) {
        try {
          dialog.showModal();
        } catch {
          dialog.setAttribute('open', '');
        }
        window.setTimeout(() => {
          dialog.querySelector<HTMLElement>('[data-dialog-autofocus]')?.focus();
        }, 0);
      } else if (name !== activeDialog && dialog.open) {
        try {
          dialog.close();
        } catch {
          dialog.removeAttribute('open');
        }
      }
    }
  }, [activeDialog]);

  useEffect(() => {
    setThresholdInput(String(workspace.preferences.threshold));
  }, [workspace.preferences.threshold]);

  function persistWorkspace(nextWorkspace: Workspace): void {
    const sequence = ++saveSequence.current;
    pendingWorkspaceSaves.current.set(scope, (pendingWorkspaceSaves.current.get(scope) ?? 0) + 1);
    saveQueue.current = saveQueue.current
      .catch(() => undefined)
      .then(() => saveWorkspace(scope, nextWorkspace))
      .then(
        () => {
          if (sequence === saveSequence.current) {
            setStorageError('');
          }
        },
        (error: unknown) => {
          if (sequence === saveSequence.current) {
            setStorageError(`Could not save team settings: ${errorMessage(error, 'storage error')}`);
          }
        },
      )
      .finally(() => {
        const remaining = (pendingWorkspaceSaves.current.get(scope) ?? 1) - 1;
        if (remaining === 0) pendingWorkspaceSaves.current.delete(scope);
        else pendingWorkspaceSaves.current.set(scope, remaining);
      });
  }

  function commitWorkspace(nextWorkspace: Workspace): void {
    setWorkspace(nextWorkspace);
    persistWorkspace(nextWorkspace);
  }

  function updatePreferences(patch: Partial<Preferences>): void {
    commitWorkspace({
      ...workspace,
      preferences: { ...workspace.preferences, ...patch },
    });
  }

  function rememberFocus(event: MouseEvent<HTMLButtonElement>): void {
    focusReturnRef.current = event.currentTarget;
  }

  function closeDialog(): void {
    if (activeDialog === 'remote' && activeSource !== 'remote') {
      remoteContext.current += 1;
      setRemoteUrl('');
      setSavedRemoteUrl('');
      setRemoteLinkReadFailed(false);
      setRemoteLinkLoading(false);
      setRemoteError('');
    }
    setActiveDialog(null);
    window.setTimeout(() => {
      const target = focusReturnRef.current;
      if (target && target.isConnected) {
        target.focus();
      }
    }, 0);
  }

  function openRemoteSettings(event: MouseEvent<HTMLButtonElement>): void {
    rememberFocus(event);
    if (activeSource !== 'remote') {
      setRemoteLinkLoading(true);
    }
    setActiveDialog('remote');
  }

  function openGroupEditor(event: MouseEvent<HTMLButtonElement>, group?: Group): void {
    rememberFocus(event);
    setGroupFormError('');
    setEmployeeSearch('');
    setDepartmentFilter('');
    setManagerFilter('');
    setRegionFilter('');
    setGroupDraft(
      group
        ? { id: group.id, name: group.name, memberIds: [...group.memberIds] }
        : { id: null, name: '', memberIds: [] },
    );
    setActiveDialog('groups');
  }

  function openImportDialog(event: MouseEvent<HTMLButtonElement>): void {
    rememberFocus(event);
    setImportText('');
    setImportMode('merge');
    setImportPreview(null);
    setImportError('');
    setImportScopeConfirmed(false);
    setReplaceConfirmed(false);
    setActiveDialog('import');
  }

  function openExportDialog(event: MouseEvent<HTMLButtonElement>): void {
    rememberFocus(event);
    try {
      setExportText(exportGroups(scope, workspace.groups));
    } catch (error) {
      setExportText('');
      setStorageError(errorMessage(error, 'Could not export teams.'));
    }
    setActiveDialog('export');
  }

  function handleGroupSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!groupDraft) {
      return;
    }

    const name = groupDraft.name.trim();
    if (!name) {
      setGroupFormError('Enter a team name.');
      return;
    }
    if (name.length > 200 || /[\u0000-\u001f\u007f]/.test(name)) {
      setGroupFormError('Team name must be 200 characters or fewer.');
      return;
    }

    const group: Group = {
      id: groupDraft.id ?? createGroupId(workspace.groups),
      name,
      memberIds: uniqueIds(groupDraft.memberIds),
    };
    const groups = groupDraft.id
      ? workspace.groups.map((candidate) => (candidate.id === group.id ? group : candidate))
      : [...workspace.groups, group];
    const selectedId = workspace.preferences.selectedGroupId || group.id;
    commitWorkspace({
      ...workspace,
      groups,
      preferences: { ...workspace.preferences, selectedGroupId: selectedId },
    });
    setGroupDraft(null);
    closeDialog();
  }

  function handleDeleteGroup(): void {
    if (!groupDraft?.id) {
      return;
    }
    const group = workspace.groups.find((candidate) => candidate.id === groupDraft.id);
    if (!group || !window.confirm(`Delete team "${group.name}"? This cannot be undone.`)) {
      return;
    }

    const groups = workspace.groups.filter((candidate) => candidate.id !== group.id);
    const selectedId = workspace.preferences.selectedGroupId === group.id ? groups[0]?.id ?? '' : workspace.preferences.selectedGroupId;
    commitWorkspace({
      ...workspace,
      groups,
      preferences: { ...workspace.preferences, selectedGroupId: selectedId },
    });
    setGroupDraft(null);
    closeDialog();
  }

  function toggleMember(memberId: string): void {
    if (!groupDraft) {
      return;
    }
    const memberIds = groupDraft.memberIds.includes(memberId)
      ? groupDraft.memberIds.filter((id) => id !== memberId)
      : [...groupDraft.memberIds, memberId];
    setGroupDraft({ ...groupDraft, memberIds });
  }

  function previewImport(): void {
    setImportError('');
    setImportPreview(null);
    try {
      if (new TextEncoder().encode(importText).byteLength > MAX_IMPORT_BYTES) {
        throw new Error('Import is too large.');
      }
      const parsed = parseImport(importText);
      const knownIds = new Set(employees.map((employee) => employee.id));
      const unresolvedIds = uniqueIds(
        parsed.groups.flatMap((group) => group.memberIds.filter((memberId) => !knownIds.has(memberId))),
      );
      setImportPreview({
        scope: parsed.scope,
        groups: parsed.groups,
        unresolvedIds,
        scopeMismatch: parsed.scope !== scope,
      });
    } catch (error) {
      setImportError(errorMessage(error, 'Could not preview import.'));
    }
  }

  function applyImport(): void {
    if (!importPreview) {
      return;
    }
    if (importPreview.scopeMismatch && !importScopeConfirmed) {
      setImportError('Confirm the different workspace scope before importing.');
      return;
    }
    if (importMode === 'replace' && !replaceConfirmed) {
      setImportError('Confirm replacement before importing.');
      return;
    }

    try {
      const groups = importMode === 'merge' ? mergeGroups(workspace.groups, importPreview.groups) : importPreview.groups;
      const selectedId = groups.some((group) => group.id === workspace.preferences.selectedGroupId)
        ? workspace.preferences.selectedGroupId
        : groups[0]?.id ?? '';
      commitWorkspace({
        ...workspace,
        groups,
        preferences: { ...workspace.preferences, selectedGroupId: selectedId },
      });
      closeDialog();
    } catch (error) {
      setImportError(errorMessage(error, 'Could not import teams.'));
    }
  }

  function handleThresholdChange(event: ChangeEvent<HTMLInputElement>): void {
    const value = event.target.value;
    setThresholdInput(value);
    const threshold = Number(value);
    if (Number.isSafeInteger(threshold) && threshold >= 1 && threshold <= 1_000) {
      updatePreferences({ threshold });
    }
  }

  function handleThresholdBlur(): void {
    const threshold = Number(thresholdInput);
    if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 1_000) {
      setThresholdInput(String(workspace.preferences.threshold));
    }
  }

  function handleRefresh(): void {
    setDirectoryRefresh((value) => value + 1);
    if (activeSource === 'remote') {
      if (remoteUrl.trim()) void connectRemote(remoteUrl);
      else setRemoteError('Enter a SharePoint sharing link before refreshing.');
    } else {
      setCalendarRefresh((value) => value + 1);
    }
  }

  function applyCalendarSource(source: 'hbhr' | 'remote', preserveRemoteSettings = false): void {
    if (source === calendarSourceRef.current) return;
    calendarSourceRef.current = source;
    remoteContext.current += 1;
    remoteController.current?.abort();
    remoteController.current = null;
    if (!preserveRemoteSettings) {
      setRemoteUrl('');
      setSavedRemoteUrl('');
      setRemoteLinkReadFailed(false);
      setRemoteLinkLoading(source === 'remote');
    }
    setRemoteCalendar(null);
    setRemoteLoading(false);
    setRemoteError('');
    setRemoteAccessErrorUrl('');
    setLastRefreshedAt(null);
    setRemoteScope(source === 'remote' ? scope : '');
    setCalendarSource(source);
  }

  function changeCalendarSource(source: 'hbhr' | 'remote', preserveRemoteSettings = false): void {
    if (source === calendarSourceRef.current) return;
    applyCalendarSource(source, preserveRemoteSettings);
    updatePreferences({ calendarSource: source });
  }

  async function connectRemote(url: string, persistLink = true): Promise<void> {
    const context = remoteContext.current;
    const scopeContext = remoteScopeContext.current;
    remoteController.current?.abort();
    const controller = new AbortController();
    remoteController.current = controller;
    setRemoteCalendar(null);
    setRemoteLoading(true);
    setRemoteError('');
    try {
      const result = await fetchRemoteCalendar(url.trim(), controller.signal);
      if (!controller.signal.aborted && remoteController.current === controller) {
        setRemoteCalendar(result);
        setRemoteAccessErrorUrl('');
        setLastRefreshedAt(new Date().toISOString());
        if (persistLink) {
          let saved = false;
          const save = remoteStorageQueue.current.then(async () => {
            if (!controller.signal.aborted) {
              await saveRemoteLink(scope, url.trim());
              saved = true;
            }
          });
          remoteStorageQueue.current = save.catch(() => undefined);
          try {
            await save;
            if (saved && remoteContext.current === context) {
              setSavedRemoteUrl(url.trim());
              setRemoteLinkReadFailed(false);
            }
          } catch {
            if (remoteContext.current === context) {
              setRemoteError('Could not save the SharePoint link.');
            } else if (remoteScopeContext.current === scopeContext) {
              setStorageError('Could not save the SharePoint link.');
            }
          }
        }
      }
    } catch (error) {
      if (!controller.signal.aborted && remoteController.current === controller) {
        setRemoteError(errorMessage(error, 'Could not load the remote calendar.'));
        setRemoteAccessErrorUrl(error instanceof AdapterError && error.code === 'sharepoint-access' ? url.trim() : '');
      }
    } finally {
      if (!controller.signal.aborted && remoteController.current === controller) {
        setRemoteLoading(false);
        remoteController.current = null;
      }
    }
  }

  function openRemoteSharePoint(): void {
    window.open(remoteAccessErrorUrl, '_blank', 'noopener,noreferrer');
  }

  async function forgetRemoteLink(): Promise<void> {
    const context = remoteContext.current;
    const scopeContext = remoteScopeContext.current;
    remoteController.current?.abort();
    remoteController.current = null;
    setRemoteLoading(false);
    setRemoteLinkLoading(true);
    setRemoteError('');
    const remove = remoteStorageQueue.current.then(() => removeRemoteLink(scope));
    remoteStorageQueue.current = remove.catch(() => undefined);
    try {
      await remove;
      if (remoteContext.current === context) {
        setSavedRemoteUrl('');
        setRemoteAccessErrorUrl('');
        setRemoteLinkReadFailed(false);
        setRemoteUrl('');
        setRemoteCalendar(null);
        if (activeSource === 'remote') setLastRefreshedAt(null);
      }
    } catch {
      if (remoteContext.current === context) {
        setRemoteError('Could not remove the saved SharePoint link.');
      } else if (remoteScopeContext.current === scopeContext) {
        setStorageError('Could not remove the saved SharePoint link.');
      }
    } finally {
      if (remoteContext.current === context) setRemoteLinkLoading(false);
    }
  }

  async function openSharePointAccess(): Promise<void> {
    try {
      const response: unknown = await chrome.runtime.sendMessage({ type: 'open-sharepoint-access' });
      if (!response || typeof response !== 'object' || !('ok' in response) || response.ok !== true) {
        throw new Error('Could not open the SharePoint access page.');
      }
    } catch {
      setRemoteError('Could not open the SharePoint access page.');
    }
  }

  const visibleEmployees = employees.filter((employee) => {
    const search = employeeSearch.trim().toLowerCase();
    const searchable = employee.name.toLowerCase();
    return (
      (!search || searchable.includes(search)) &&
      (!departmentFilter || employee.department === departmentFilter) &&
      (!managerFilter || employee.manager === managerFilter) &&
      (!regionFilter || employee.region === regionFilter)
    );
  });

  const overviewEmployees = employees.filter((employee) =>
    (!overviewSearch.trim() || employee.name.toLowerCase().includes(overviewSearch.trim().toLowerCase())) &&
    (overviewDepartment.length === 0 || overviewDepartment.includes(employee.department)) &&
    (overviewManager.length === 0 || overviewManager.includes(employee.manager)) &&
    (overviewRegion.length === 0 || overviewRegion.includes(employee.region)),
  );
  const unknownOverviewIds = uniqueIds(
    (displayedCalendar?.leaves ?? [])
      .filter((leave) => leave.start <= rangeEnd && leave.end >= rangeStart)
      .map((leave) => leave.userId).filter((id) => !employeeById.has(id)),
  );
  const overviewMemberIds = [
    ...overviewEmployees.map((employee) => employee.id),
    ...unknownOverviewIds.filter((id) =>
      overviewDepartment.length === 0 && overviewManager.length === 0 && overviewRegion.length === 0 &&
      `unknown employee (${id})`.toLowerCase().includes(overviewSearch.trim().toLowerCase()),
    ),
  ];
  const timelineMemberIds = mode === 'everyone' ? overviewMemberIds : selectedGroup?.memberIds ?? [];
  const isCovered = (date: string): boolean => activeSource !== 'remote' ||
    (remoteCalendar !== null && dateInRange(date, remoteCalendar.coverage.start, remoteCalendar.coverage.end));
  const partialCoverage = activeSource === 'remote' && remoteCalendar !== null &&
    (rangeStart < remoteCalendar.coverage.start || rangeEnd > remoteCalendar.coverage.end);
  const overlapRows = displayedCalendar
    ? overlaps(days.filter(isCovered), displayedCalendar.leaves, timelineMemberIds)
    : [];
  const overlapByDate = new Map(overlapRows.map((row) => [row.date, row]));
  const holidayByDate = new Map<string, string[]>();
  for (const holiday of displayedCalendar?.holidays ?? []) {
    for (const date of days) {
      if (isCovered(date) && dateInRange(date, holiday.start, holiday.end)) {
        holidayByDate.set(date, [...(holidayByDate.get(date) ?? []), holiday.label]);
      }
    }
  }
  const approvedPeople = new Set(overlapRows.flatMap((row) => row.approved));
  const pendingPeople = new Set(overlapRows.flatMap((row) => row.pending));
  const warningDays = overlapRows.filter((row) => {
    const count = workspace.preferences.pending
      ? row.approved.length + row.pending.length
      : row.approved.length;
    return count >= workspace.preferences.threshold;
  });
  const timelineStyle = {
    '--day-count': days.length,
    '--column-width': period === 'year' ? '10px' : '37px',
  } as CSSProperties;
  const today = new Date().toISOString().slice(0, 10);
  const todayIndex = days.indexOf(today);
  const leavesByMember = new Map<string, CalendarResult['leaves']>();
  const leaveDisplay = new Map<Leave, { label: string; indicator: LeaveIndicator }>();
  for (const leave of displayedCalendar?.leaves ?? []) {
    const memberLeaves = leavesByMember.get(leave.userId) ?? [];
    memberLeaves.push(leave);
    leavesByMember.set(leave.userId, memberLeaves);
    const typeName = extractLeaveType(leave.label, employeeById.get(leave.userId)?.name);
    leaveDisplay.set(leave, {
      label: typeName ?? leave.label,
      indicator: typeName ? leaveIndicator(typeName) : unknownLeaveIndicator,
    });
  }

  function memberName(memberId: string): string {
    return employeeById.get(memberId)?.name ?? `Unknown employee (${memberId})`;
  }

  function leaveFor(memberId: string, date: string): (Leave & { indicator: LeaveIndicator }) | null {
    if (!isCovered(date)) return null;
    const leaves = (leavesByMember.get(memberId) ?? []).filter(
      (leave) => dateInRange(date, leave.start, leave.end),
    );
    const leave = leaves.find((candidate) => candidate.status === 'approved') ?? leaves[0];
    if (!leave || (leave.status === 'pending' && !workspace.preferences.pending)) {
      return null;
    }
    const display = leaveDisplay.get(leave);
    if (!display) throw new Error('Leave display information is missing.');
    return { ...leave, ...display };
  }

  const visibleIndicators = new Map<string, LeaveIndicator>();
  for (const memberId of timelineMemberIds) {
    for (const date of days) {
      const leave = leaveFor(memberId, date);
      if (leave) visibleIndicators.set(leave.indicator.key, leave.indicator);
    }
  }

  function yearSegments(memberId: string): Array<{ startIndex: number; endIndex: number; leave: NonNullable<ReturnType<typeof leaveFor>> }> {
    const segments: Array<{ startIndex: number; endIndex: number; leave: NonNullable<ReturnType<typeof leaveFor>> }> = [];
    days.forEach((date, index) => {
      const leave = leaveFor(memberId, date);
      if (!leave) return;
      const previous = segments.at(-1);
      if (previous && previous.endIndex === index - 1 && previous.leave.id === leave.id &&
          previous.leave.start === leave.start && previous.leave.end === leave.end &&
          previous.leave.status === leave.status && previous.leave.label === leave.label) {
        previous.endIndex = index;
      } else {
        segments.push({ startIndex: index, endIndex: index, leave });
      }
    });
    return segments;
  }

  function yearTodayMarker(header = false): ReactElement | null {
    if (todayIndex < 0) return null;
    return (
      <span
        aria-hidden="true"
        className={`timeline__year-today${header ? ' timeline__year-today--header' : ''}`}
        style={{ left: `${todayIndex / days.length * 100}%`, width: `${100 / days.length}%` }}
      />
    );
  }

  function yearUncovered(): ReactElement[] {
    const segments: Array<{ start: number; end: number }> = [];
    days.forEach((date, index) => {
      if (isCovered(date)) return;
      const previous = segments.at(-1);
      if (previous && previous.end === index - 1) previous.end = index;
      else segments.push({ start: index, end: index });
    });
    return segments.map(({ start, end }) => (
      <span
        aria-hidden="true"
        className="timeline__year-unavailable"
        key={start}
        style={{ left: `${start / days.length * 100}%`, width: `${(end - start + 1) / days.length * 100}%` }}
      />
    ));
  }

  function positionTimelineTooltip(anchor: HTMLElement): void {
    const tooltip = anchor.querySelector<HTMLElement>('.timeline__tooltip');
    const shell = anchor.closest<HTMLElement>('.timeline-shell');
    if (!tooltip || !shell) return;
    const bounds = anchor.getBoundingClientRect();
    const shellBounds = shell.getBoundingClientRect();
    const name = anchor.closest('.timeline__row')?.querySelector<HTMLElement>('.timeline__name');
    const leftEdge = Math.max(shellBounds.left + 4, (name?.getBoundingClientRect().right ?? shellBounds.left) + 4);
    const width = Math.max(0, Math.min(260, shellBounds.right - leftEdge - 4));
    const left = Math.max(leftEdge, Math.min(bounds.left, shellBounds.right - width - 4));
    tooltip.style.left = `${left}px`;
    tooltip.style.maxWidth = `${width}px`;
    const height = tooltip.getBoundingClientRect().height;
    const lastRow = anchor.closest('.timeline__row')?.matches(':last-child') ?? false;
    const preferredTop = lastRow ? bounds.top - height - 4 : bounds.bottom + 4;
    const fitsInShell = height <= shellBounds.height - 4;
    const topLimit = fitsInShell ? shellBounds.top + 2 : 4;
    const bottomLimit = fitsInShell ? shellBounds.bottom - 2 : window.innerHeight - 4;
    tooltip.style.top = `${Math.max(topLimit, Math.min(preferredTop, bottomLimit - height))}px`;
  }

  function repositionTimelineTooltips(): void {
    timelineShellRef.current
      ?.querySelectorAll<HTMLElement>('.timeline__tooltip-anchor:hover, .timeline__tooltip-anchor:focus-visible')
      .forEach(positionTimelineTooltip);
  }

  useEffect(() => {
    window.addEventListener('scroll', repositionTimelineTooltips, true);
    window.addEventListener('resize', repositionTimelineTooltips);
    return () => {
      window.removeEventListener('scroll', repositionTimelineTooltips, true);
      window.removeEventListener('resize', repositionTimelineTooltips);
    };
  }, []);

  function renderTimeline(): ReactElement {
    return (
      <>
      {visibleIndicators.size > 0 && <section aria-label="Leave type legend" className="leave-legend">
        <ul>
          {Array.from(visibleIndicators.values()).sort((left, right) => left.name.localeCompare(right.name)).map((indicator) => (
            <li key={indicator.key}>
              <span aria-hidden="true" className="leave-block leave-block--approved" style={indicator.style}>{indicator.label}</span>
              <span>{indicator.name}</span>
            </li>
          ))}
        </ul>
      </section>}
      <div aria-label="Leave timeline scroll area" className="timeline-shell" onScroll={repositionTimelineTooltips} ref={timelineShellRef} role="region" tabIndex={0}>
        <div aria-label={`${rangeLabel} ${mode === 'everyone' ? 'everyone' : 'team'} leave timeline`} className={`timeline timeline--${period}`} role="grid" style={timelineStyle}>
          {period === 'three-months' && (
            <div className="timeline__row timeline__row--month-groups" role="row">
              <div aria-hidden="true" className="timeline__name timeline__name--header" />
              {months.map((month) => (
                <div className="timeline__month-group" key={month} role="columnheader" style={{ gridColumn: `span ${days.filter((date) => date.startsWith(month)).length}` }}>
                  {formatMonth(month)}
                </div>
              ))}
            </div>
          )}
          <div className="timeline__row timeline__row--header" role="row">
            <div className="timeline__name timeline__name--header" role="columnheader">
              {mode === 'everyone' ? 'Employee' : 'Team member'}
            </div>
            {period === 'year' ? (
              <div className="timeline__year-header" role="presentation">
                {months.map((month) => {
                  const startIndex = days.indexOf(`${month}-01`);
                  const monthDates = days.filter((date) => date.startsWith(month));
                  return (
                    <div
                      className="timeline__year-month"
                      key={month}
                      role="columnheader"
                      style={{ left: `${startIndex / days.length * 100}%`, width: `${monthDates.length / days.length * 100}%` }}
                    >
                      <button
                        aria-label={`Show ${formatMonth(month)}`}
                        className="timeline__month-button"
                        onClick={() => { setAnchorDate(`${month}-01`); setPeriod('month'); }}
                        type="button"
                      >
                        {formatMonth(month).split(' ')[0]}
                      </button>
                      {month === today.slice(0, 7) && <span aria-current="date" className="sr-only">Today: {today}</span>}
                    </div>
                  );
                })}
                {yearTodayMarker(true)}
              </div>
            ) : days.map((date) => {
              const day = formatDay(date);
              const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
              const holidays = holidayByDate.get(date) ?? [];
              const unavailable = !isCovered(date);
              return (
                <div
                  aria-label={`${date}${unavailable ? ', outside file coverage' : ''}${holidays.length ? `, holiday: ${holidays.join(', ')}` : ''}`}
                  aria-current={date === today ? 'date' : undefined}
                  className={`timeline__day-header${holidays.length ? ' timeline__tooltip-anchor' : ''}${weekday === 0 || weekday === 6 ? ' is-weekend' : ''}${holidays.length ? ' is-holiday' : ''}${unavailable ? ' is-unavailable' : ''}${date === today ? ' is-today' : ''}`}
                  key={date}
                  onFocus={holidays.length ? (event) => positionTimelineTooltip(event.currentTarget) : undefined}
                  onMouseEnter={holidays.length ? (event) => positionTimelineTooltip(event.currentTarget) : undefined}
                  role="columnheader"
                  tabIndex={holidays.length ? 0 : undefined}
                >
                  <span>{day.weekday}</span>
                  <strong>{day.number}</strong>
                  {holidays.length > 0 && <i aria-hidden="true" className="holiday-dot" />}
                  {holidays.length > 0 && <span aria-hidden="true" className="timeline__tooltip">{`${formatDate(date)}\nPublic holiday: ${holidays.join(', ')}`}</span>}
                </div>
              );
            })}
          </div>
          {timelineMemberIds.map((memberId) => {
            const name = memberName(memberId);
            return (
              <div className="timeline__row" key={memberId} role="row">
                <div className="timeline__name" role="rowheader" title={name}>
                  <span>{name}</span>
                  {!employeeById.has(memberId) && <small>Not in directory</small>}
                </div>
                {period === 'year' ? (
                  <div aria-colspan={months.length} aria-label={`${name}, ${rangeLabel} leave periods`} className="timeline__year-track" role="gridcell">
                    {yearUncovered()}
                    {yearSegments(memberId).map((segment) => {
                      const { start, end } = segment.leave;
                      const description = `${start}${end === start ? '' : ` to ${end}`}: ${segment.leave.label} (${segment.leave.status})`;
                      return (
                        <span
                          aria-label={`${name}, ${description}`}
                          className={`timeline__year-bar timeline__tooltip-anchor timeline__year-bar--${segment.leave.status}`}
                          key={segment.startIndex}
                          onFocus={(event) => positionTimelineTooltip(event.currentTarget)}
                          onMouseEnter={(event) => positionTimelineTooltip(event.currentTarget)}
                          role="img"
                          style={{
                            ...segment.leave.indicator.style,
                            left: `${segment.startIndex / days.length * 100}%`,
                            width: `${(segment.endIndex - segment.startIndex + 1) / days.length * 100}%`,
                          }}
                          tabIndex={0}
                        >
                          <span aria-hidden="true" className="timeline__tooltip">{description}</span>
                        </span>
                      );
                    })}
                    {yearTodayMarker()}
                  </div>
                ) : days.map((date) => {
                  const leave = leaveFor(memberId, date);
                  const unavailable = !isCovered(date);
                  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
                  return (
                    <div
                      aria-label={`${name}, ${date}: ${unavailable ? 'outside file coverage' : leave ? `${leave.status}, ${leave.label}` : mode === 'everyone' ? 'no leave shown' : 'available'}`}
                      className={`timeline__cell${leave ? ' timeline__tooltip-anchor' : ''}${weekday === 0 || weekday === 6 ? ' is-weekend' : ''}${holidayByDate.has(date) ? ' is-holiday' : ''}${unavailable ? ' is-unavailable' : ''}${date === today ? ' is-today' : ''}`}
                      key={`${memberId}-${date}`}
                      onFocus={leave ? (event) => positionTimelineTooltip(event.currentTarget) : undefined}
                      onMouseEnter={leave ? (event) => positionTimelineTooltip(event.currentTarget) : undefined}
                      role="gridcell"
                      tabIndex={leave ? 0 : undefined}
                    >
                      {leave && (
                        <>
                          <span aria-hidden="true" className={`leave-block leave-block--${leave.status}`} style={leave.indicator.style}>{leave.indicator.label}</span>
                          <span aria-hidden="true" className="timeline__tooltip">{`${date}: ${leave.label} (${leave.status})`}</span>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {period !== 'year' && <div className="timeline__row timeline__row--summary" role="row">
            <div className="timeline__name" role="rowheader">
              <strong>Daily summary</strong>
            </div>
            {days.map((date) => {
              const unavailable = !isCovered(date);
              const row = overlapByDate.get(date);
              const holiday = holidayByDate.get(date);
              const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
              const approved = row?.approved.length ?? 0;
              const pending = row?.pending.length ?? 0;
              const summaryDescription = [
                formatDate(date),
                ...(unavailable ? ['Outside file coverage'] : [`${approved} approved leave`, `${pending} additional pending requests`]),
                ...(holiday ? [`H: ${holiday.join(', ')} (public holiday, not leave)`] : []),
              ].join('\n');
              return (
                <div
                  aria-label={unavailable ? `${date}: outside file coverage` : `${date}: ${approved} confirmed, ${pending} additional pending${holiday ? `, public holiday: ${holiday.join(', ')}` : ''}`}
                  className={`timeline__summary-cell timeline__tooltip-anchor${weekday === 0 || weekday === 6 ? ' is-weekend' : ''}${holiday ? ' is-holiday' : ''}${unavailable ? ' is-unavailable' : ''}${date === today ? ' is-today' : ''}`}
                  key={`summary-${date}`}
                  onFocus={(event) => positionTimelineTooltip(event.currentTarget)}
                  onMouseEnter={(event) => positionTimelineTooltip(event.currentTarget)}
                  role="gridcell"
                  tabIndex={0}
                >
                  {unavailable ? <span aria-hidden="true">–</span> : <><b>{approved}</b><em>{pending}</em></>}
                  {holiday && <span className="holiday-label">H</span>}
                  <span aria-hidden="true" className="timeline__tooltip">{summaryDescription}</span>
                </div>
              );
            })}
          </div>}
        </div>
      </div>
      </>
    );
  }

  function renderGroupDialog(): ReactElement {
    const departments = distinctValues(employees, 'department');
    const managers = distinctValues(employees, 'manager');
    const regions = distinctValues(employees, 'region');
    const selectedIds = new Set(groupDraft?.memberIds ?? []);
    const employeeSections = [
      { title: 'Selected members', employees: visibleEmployees.filter((employee) => selectedIds.has(employee.id)) },
      { title: 'Other employees', employees: visibleEmployees.filter((employee) => !selectedIds.has(employee.id)) },
    ].filter((section) => section.employees.length > 0);
    return (
      <WidgetDialog
        description="Create or edit a saved team using HBHR employee IDs."
        dialogRef={groupDialogRef}
        id="team-dialog"
        onCancel={closeDialog}
        title={groupDraft?.id ? 'Edit team' : 'Create team'}
      >
        <form className="dialog-form" onSubmit={handleGroupSubmit}>
          <label className="field-label" htmlFor="team-name">
            Team name
            <input
              autoComplete="off"
              data-dialog-autofocus
              id="team-name"
              maxLength={200}
              onChange={(event) => setGroupDraft(groupDraft ? { ...groupDraft, name: event.target.value } : groupDraft)}
              value={groupDraft?.name ?? ''}
            />
          </label>
          {groupFormError && <p className="form-error" role="alert">{groupFormError}</p>}

          <div className="dialog-actions dialog-actions--secondary">
            <button onClick={openImportDialog} type="button">Import teams</button>
            <button onClick={openExportDialog} type="button">Export teams</button>
          </div>

          <div className="picker-heading">
            <div>
              <h3>Members</h3>
              <p>{groupDraft?.memberIds.length ?? 0} selected. Saved IDs stay selected if directory refresh misses them.</p>
            </div>
            <div className="dialog-actions--secondary">
              <button
                onClick={() => {
                  setGroupFormError('');
                  setEmployeeSearch('');
                  setDepartmentFilter('');
                  setManagerFilter('');
                  setRegionFilter('');
                  setGroupDraft({ id: null, name: '', memberIds: [] });
                }}
                type="button"
              >
                New team
              </button>
              {groupDraft?.id && <button className="danger-button" onClick={handleDeleteGroup} type="button">Delete team</button>}
            </div>
          </div>
          <label className="field-label" htmlFor="employee-search">
            Search employees
            <input
              autoComplete="off"
              id="employee-search"
              onChange={(event) => setEmployeeSearch(event.target.value)}
              placeholder="Employee name"
              value={employeeSearch}
            />
          </label>
          <div className="filter-grid">
            <label className="field-label" htmlFor="department-filter">
              Department
              <select id="department-filter" onChange={(event) => setDepartmentFilter(event.target.value)} value={departmentFilter}>
                <option value="">All departments</option>
                {departments.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="field-label" htmlFor="manager-filter">
              Manager
              <select id="manager-filter" onChange={(event) => setManagerFilter(event.target.value)} value={managerFilter}>
                <option value="">All managers</option>
                {managers.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="field-label" htmlFor="region-filter">
              Region
              <select id="region-filter" onChange={(event) => setRegionFilter(event.target.value)} value={regionFilter}>
                <option value="">All regions</option>
                {regions.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
          </div>
          <fieldset className="employee-list">
            <legend className="sr-only">Select team members</legend>
            {visibleEmployees.length === 0 && <p className="empty-copy">No employees match these filters.</p>}
            {employeeSections.flatMap((section, index) => [
              <h4 className={`employee-section-heading${index > 0 ? ' employee-section-heading--divider' : ''}`} key={section.title}>
                {section.title} ({section.employees.length})
              </h4>,
              ...section.employees.map((employee) => (
              <label className="employee-option" key={employee.id}>
                <input
                  checked={groupDraft?.memberIds.includes(employee.id) ?? false}
                  data-employee-id={employee.id}
                  onChange={() => toggleMember(employee.id)}
                  type="checkbox"
                />
                <span className="employee-option__copy">
                  <strong>{employee.name}</strong>
                  <small>{[employee.department, employee.manager, employee.region].filter(Boolean).join(' / ') || 'Directory details unavailable'}</small>
                </span>
              </label>
              )),
            ])}
          </fieldset>
          {groupDraft && groupDraft.memberIds.some((memberId) => !employeeById.has(memberId)) && (
            <p className="warning-copy" role="status">Some saved members are absent from the refreshed directory. Their IDs will be preserved.</p>
          )}
          <div className="dialog-actions">
            <button onClick={closeDialog} type="button">Cancel</button>
            <button className="primary-button" type="submit">Save team</button>
          </div>
        </form>
      </WidgetDialog>
    );
  }

  function renderImportDialog(): ReactElement {
    const importReady = Boolean(
      importPreview &&
      (!importPreview.scopeMismatch || importScopeConfirmed) &&
      (importMode === 'merge' || replaceConfirmed),
    );
    return (
      <WidgetDialog
        description="Preview versioned team definitions before storing them in this workspace."
        dialogRef={importDialogRef}
        id="import-dialog"
        onCancel={closeDialog}
        title="Import teams"
      >
        <form
          className="dialog-form"
          onSubmit={(event) => {
            event.preventDefault();
            applyImport();
          }}
        >
          <label className="field-label" htmlFor="import-text">
            Team definition JSON
            <textarea
              data-dialog-autofocus
              id="import-text"
              onChange={(event) => {
                setImportText(event.target.value);
                setImportPreview(null);
                setImportError('');
                setImportScopeConfirmed(false);
                setReplaceConfirmed(false);
              }}
              placeholder="Paste exported team definitions here"
              rows={8}
              value={importText}
            />
          </label>
          <button onClick={previewImport} type="button">Preview import</button>
          {importError && <p className="form-error" role="alert">{importError}</p>}
          {importPreview && (
            <section className="import-preview" aria-label="Import preview">
              <p><strong>{importPreview.groups.length}</strong> team definition{importPreview.groups.length === 1 ? '' : 's'} ready.</p>
              <ul>
                {importPreview.groups.map((group) => <li key={group.id}>{group.name} ({group.memberIds.length} members)</li>)}
              </ul>
              {importPreview.unresolvedIds.length > 0 && (
                <p className="warning-copy">{importPreview.unresolvedIds.length} member ID{importPreview.unresolvedIds.length === 1 ? '' : 's'} not in current directory. IDs will be preserved.</p>
              )}
              {importPreview.scopeMismatch && (
                <label className="confirmation-option">
                  <input
                    checked={importScopeConfirmed}
                    onChange={(event) => setImportScopeConfirmed(event.target.checked)}
                    type="checkbox"
                  />
                  <span>This import is from another workspace ({importPreview.scope}).</span>
                </label>
              )}
              <fieldset className="import-mode">
                <legend>Import action</legend>
                <label><input checked={importMode === 'merge'} name="import-mode" onChange={() => { setImportMode('merge'); setReplaceConfirmed(false); }} type="radio" /> Merge with current teams</label>
                <label><input checked={importMode === 'replace'} name="import-mode" onChange={() => { setImportMode('replace'); setReplaceConfirmed(false); }} type="radio" /> Replace current teams</label>
              </fieldset>
              {importMode === 'replace' && (
                <label className="confirmation-option">
                  <input checked={replaceConfirmed} onChange={(event) => setReplaceConfirmed(event.target.checked)} type="checkbox" />
                  <span>Replace all current teams in this workspace.</span>
                </label>
              )}
            </section>
          )}
          <div className="dialog-actions">
            <button onClick={closeDialog} type="button">Cancel</button>
            <button className="primary-button" disabled={!importReady} type="submit">Import teams</button>
          </div>
        </form>
      </WidgetDialog>
    );
  }

  function renderExportDialog(): ReactElement {
    return (
      <WidgetDialog
        description="Export contains team definitions only. It never includes leave records or credentials."
        dialogRef={exportDialogRef}
        id="export-dialog"
        onCancel={closeDialog}
        title="Export teams"
      >
        <div className="dialog-form">
          <label className="field-label" htmlFor="export-text">
            Team definition JSON
            <textarea data-dialog-autofocus id="export-text" readOnly rows={10} value={exportText} />
          </label>
          <div className="dialog-actions">
            <button onClick={closeDialog} type="button">Close</button>
          </div>
        </div>
      </WidgetDialog>
    );
  }

  function openPublishDialog(event: MouseEvent<HTMLButtonElement>): void {
    rememberFocus(event);
    setPublishRefresh((count) => count + 1);
    setActiveDialog('publish');
  }

  function openPublishSettings(event: MouseEvent<HTMLButtonElement>): void {
    rememberFocus(event);
    setPublishRefresh((count) => count + 1);
    setActiveDialog('publish-settings');
  }

  function renderPublishDialog(): ReactElement {
    return (
      <WidgetDialog
        description="Update the SharePoint file used by other HBHR users with the current admin calendar."
        dialogRef={publishDialogRef}
        id="publish-dialog"
        onCancel={closeDialog}
        title="Publish Calendar"
      >
        <AdminPublisher onDone={closeDialog} refreshKey={publishRefresh} scope={scope} view="status" />
      </WidgetDialog>
    );
  }

  function renderPublishSettingsDialog(): ReactElement {
    return (
      <WidgetDialog
        description="Configure the SharePoint file that receives the admin calendar."
        dialogRef={publishSettingsDialogRef}
        id="publish-settings-dialog"
        onCancel={closeDialog}
        title="Publish Calendar settings"
      >
        <AdminPublisher onDone={closeDialog} refreshKey={publishRefresh} scope={scope} view="settings" />
      </WidgetDialog>
    );
  }

  function renderRemoteDialog(): ReactElement {
    return (
      <WidgetDialog
        description="Configure the SharePoint file used for the remote calendar."
        dialogRef={remoteDialogRef}
        id="remote-dialog"
        onCancel={closeDialog}
        title="Remote Calendar settings"
      >
        <form className="dialog-form" onSubmit={(event) => {
          event.preventDefault();
          if (activeSource !== 'remote') changeCalendarSource('remote', true);
          void connectRemote(remoteUrl);
        }}>
          <label className="field-label" htmlFor="remote-calendar-url">SharePoint sharing link
            <input
              autoComplete="off"
              data-dialog-autofocus={remoteLinkLoading ? undefined : true}
              disabled={remoteLinkLoading}
              id="remote-calendar-url"
              onChange={(event) => {
                remoteController.current?.abort();
                remoteController.current = null;
                setRemoteUrl(event.target.value);
                setRemoteCalendar(null);
                setRemoteLoading(false);
                setRemoteError('');
                setRemoteAccessErrorUrl('');
                if (activeSource === 'remote') setLastRefreshedAt(null);
              }}
              required
              type="url"
              value={remoteUrl}
            />
          </label>
          <p className="precision-note">Allow SharePoint access, then enter the link and select Connect. A successful link is saved on this browser for this workspace. The file may contain employees and leave outside your HBHR directory. File access is separate from HBHR access.</p>
          {remoteLoading && <p className="status-message">Loading remote calendar...</p>}
          {displayedRemoteError && <p className="status-message status-message--error" role="alert">{displayedRemoteError}</p>}
          <div className="dialog-actions">
            <button data-dialog-autofocus={remoteLinkLoading ? true : undefined} onClick={() => void openSharePointAccess()} type="button">Allow SharePoint access</button>
            {(savedRemoteUrl || remoteLinkReadFailed) && <button disabled={remoteLinkLoading} onClick={() => void forgetRemoteLink()} type="button">Remove saved link</button>}
            {showOpenSharePoint && <button onClick={openRemoteSharePoint} type="button">Open SharePoint</button>}
            <button disabled={remoteLoading || remoteLinkLoading} type="submit">{activeSource === 'remote' ? 'Connect' : 'Connect and use Remote Calendar'}</button>
            <button onClick={closeDialog} type="button">Close</button>
          </div>
        </form>
      </WidgetDialog>
    );
  }

  return (
    <article aria-busy={directoryStatus === 'loading' || calendarStatus === 'loading' || remoteLoading} className="hbhr-team-widget">
      <header className="widget-header">
        <div className="widget-heading">
          <p className="hbhr-kicker">HBHR dashboard</p>
          <h2>Team Leave</h2>
          <p className="widget-subtitle">Leave overview and team overlap.</p>
        </div>
        <div className="widget-controls">
          {mode === 'teams' && (
              <div className="team-select-label">
                <select
                  aria-label="Team"
                  id="team-select"
                  onChange={(event) => updatePreferences({ selectedGroupId: event.target.value })}
                  value={selectedGroupId}
                >
                  <option value="">Select a team</option>
                  {workspace.groups.map((group) => <option key={group.id} value={group.id}>{group.name} ({group.memberIds.length})</option>)}
                </select>
              </div>
          )}
          <div className="view-actions">
            <div aria-label="Leave view" className="mode-switch" role="group">
              <button aria-pressed={mode === 'everyone'} onClick={() => setMode('everyone')} type="button">Everyone</button>
              <button aria-pressed={mode === 'teams'} onClick={() => setMode('teams')} type="button">Teams</button>
              <button
                aria-controls="team-dialog"
                aria-haspopup="dialog"
                aria-label="Manage teams"
                className="mode-settings"
                data-active={mode === 'teams'}
                disabled={!workspaceReady || workspaceScope !== scope || legacyRecoveryAvailable}
                onClick={(event) => openGroupEditor(event, selectedGroup ?? undefined)}
                title="Manage teams"
                type="button"
              >
                <SettingsIcon />
              </button>
            </div>
            {!legacyRecoveryAvailable && <div aria-label="Calendar source" className="mode-switch source-switch" role="group">
              <button aria-pressed={activeSource === 'hbhr'} disabled={!workspaceReady || workspaceScope !== scope} onClick={() => changeCalendarSource('hbhr')} type="button">HBHR Calendar</button>
              <button aria-pressed={activeSource === 'remote'} disabled={!workspaceReady || workspaceScope !== scope} onClick={() => changeCalendarSource('remote')} type="button">Remote Calendar</button>
              <button
                aria-controls="remote-dialog"
                aria-haspopup="dialog"
                aria-label="Remote Calendar settings"
                className="mode-settings"
                data-active={activeSource === 'remote'}
                disabled={!workspaceReady || workspaceScope !== scope}
                onClick={openRemoteSettings}
                title="Remote Calendar settings"
                type="button"
              >
                <SettingsIcon />
              </button>
            </div>}
            {adminMode && <div aria-label="Publish Calendar" className="mode-switch source-switch" role="group">
              <button aria-controls="publish-dialog" aria-haspopup="dialog" disabled={!workspaceReady || workspaceScope !== scope} onClick={openPublishDialog} type="button">
                Publish Calendar
              </button>
              <button
                aria-controls="publish-settings-dialog"
                aria-haspopup="dialog"
                aria-label="Publish Calendar settings"
                className="mode-settings"
                disabled={!workspaceReady || workspaceScope !== scope}
                onClick={openPublishSettings}
                title="Publish Calendar settings"
                type="button"
              >
                <SettingsIcon />
              </button>
            </div>}
            {showOpenSharePoint && activeDialog !== 'remote' && <button onClick={openRemoteSharePoint} type="button">Open SharePoint</button>}
            <button aria-label="Refresh team leave" disabled={directoryStatus === 'loading' || calendarStatus === 'loading' || remoteLoading || remoteLinkLoading} onClick={handleRefresh} type="button">
              Refresh
            </button>
          </div>
        </div>
      </header>

      {storageError && <p className="status-message status-message--error" role="alert">{storageError}</p>}
      {directoryError && <p className="status-message status-message--error" role="alert">
        {directoryError} {mode === 'everyone'
          ? employees.length > 0
            ? 'Showing the last successful directory. Use Refresh to retry.'
            : 'Everyone view needs the directory. Use Refresh to retry.'
          : 'Saved teams were kept.'}
      </p>}

        <div id="team-leave-body">
          {legacyRecoveryAvailable && (
            <section aria-label="Legacy workspace recovery" className="empty-state recovery-state" role="status">
              <span aria-hidden="true" className="empty-mark">?</span>
              <h3>Previous workspace found</h3>
              <p>A saved workspace exists under an older user-only scope. It has no verified company ownership, so its teams will stay hidden until you choose what to do.</p>
              <div className="dialog-actions">
                <button className="primary-button" disabled={recoveryBusy} onClick={() => void handleLegacyRecovery(true)} type="button">
                  {recoveryBusy ? 'Recovering...' : 'Recover saved workspace'}
                </button>
                <button disabled={recoveryBusy} onClick={() => void handleLegacyRecovery(false)} type="button">Start empty workspace</button>
              </div>
            </section>
          )}
          {!legacyRecoveryAvailable && <div className="widget-toolbar">
            <div className="month-controls" aria-label="Period navigation">
              <button aria-label={`Previous ${period === 'three-months' ? '3 months' : period}`} onClick={() => setAnchorDate((value) => shiftPeriod(value, period, -1))} type="button">&lt;</button>
              <strong aria-live="polite">{rangeLabel}</strong>
              <button aria-label={`Next ${period === 'three-months' ? '3 months' : period}`} onClick={() => setAnchorDate((value) => shiftPeriod(value, period, 1))} type="button">&gt;</button>
              <button onClick={() => setAnchorDate(currentDate())} type="button">Today</button>
            </div>
            <div aria-label="Timeline period" className="mode-switch period-switch" role="group">
              {([['week', 'Week'], ['month', 'Month'], ['three-months', '3 months'], ['year', 'Year']] as const).map(([value, label]) => (
                <button aria-pressed={period === value} key={value} onClick={() => setPeriod(value)} type="button">{label}</button>
              ))}
            </div>
            <div className="view-options">
              <label className="checkbox-label">
                <input checked={workspace.preferences.pending} onChange={(event) => updatePreferences({ pending: event.target.checked })} type="checkbox" />
                Show pending
              </label>
              {mode === 'teams' && (
                <label className="threshold-label" htmlFor="warning-threshold">
                  Warn at
                  <input id="warning-threshold" inputMode="numeric" max={1_000} min={1} onBlur={handleThresholdBlur} onChange={handleThresholdChange} type="number" value={thresholdInput} />
                  away
                </label>
              )}
            </div>
          </div>}

          {!legacyRecoveryAvailable && <div className="calendar-status">
            {activeSource === 'remote' && <section aria-label="Remote calendar status">
                {remoteCalendar && <p className="refresh-note" role="status">
                  File coverage: <time dateTime={remoteCalendar.coverage.start}>{formatCoverageDate(remoteCalendar.coverage.start)}</time> to <time dateTime={remoteCalendar.coverage.end}>{formatCoverageDate(remoteCalendar.coverage.end)}</time>. Extracted: <time dateTime={remoteCalendar.extractedOn}>{formatTimestamp(remoteCalendar.extractedOn)}</time>.
                  {partialCoverage ? ' Some dates are outside file coverage. Summaries and warnings use covered dates only.' : ''}
                </p>}
                {!remoteCalendar && !remoteLoading && !remoteLinkLoading && !remoteError && <p className="precision-note">Open Remote Calendar settings to connect a SharePoint file.</p>}
                {remoteLoading && activeDialog !== 'remote' && <p className="status-message">Loading remote calendar...</p>}
                {displayedRemoteError && activeDialog !== 'remote' && <p className="status-message status-message--error" role="alert">{displayedRemoteError}</p>}
            </section>}
            <p className="refresh-note" aria-live="polite">{formatLastRefreshed(lastRefreshedAt)}</p>
          </div>}
          {!legacyRecoveryAvailable && period === 'year' && <p className="precision-note" role="note">Year bars show leave by date. Hover or focus a bar for details; open a month for daily counts.</p>}

          {!legacyRecoveryAvailable && directoryStatus === 'loading' && <p className="status-message">Refreshing employee directory...</p>}
          {!legacyRecoveryAvailable && activeSource === 'hbhr' && calendarStatus === 'loading' && <p className="status-message">Loading {mode === 'everyone' ? 'everyone' : 'team'} calendar...</p>}
          {!legacyRecoveryAvailable && activeSource === 'hbhr' && calendarError && <p className="status-message status-message--error" role="alert">{calendarError}{calendarStatus === 'stale' ? ' Showing the last successful result.' : ''}</p>}

          {!legacyRecoveryAvailable && !workspaceReady && <section className="empty-state"><h3>Loading saved teams...</h3></section>}
          {!legacyRecoveryAvailable && workspaceReady && mode === 'everyone' && (
            <div className="overview-filters">
              <label className="field-label" htmlFor="overview-search">
                Search employees
                <input id="overview-search" onChange={(event) => setOverviewSearch(event.target.value)} placeholder="Employee name" value={overviewSearch} />
              </label>
              <OverviewMultiSelect allLabel="All departments" id="overview-department" label="Department" onChange={setOverviewDepartment} options={distinctValues(employees, 'department')} selected={overviewDepartment} />
              <OverviewMultiSelect allLabel="All managers" id="overview-manager" label="Manager" onChange={setOverviewManager} options={distinctValues(employees, 'manager')} selected={overviewManager} />
              <OverviewMultiSelect allLabel="All regions" id="overview-region" label="Region" onChange={setOverviewRegion} options={distinctValues(employees, 'region')} selected={overviewRegion} />
            </div>
          )}
          {!legacyRecoveryAvailable && workspaceReady && mode === 'teams' && !selectedGroup && (
            <section className="empty-state">
              <span aria-hidden="true" className="empty-mark">+</span>
              <h3>No team selected</h3>
              <p>Create a team or choose one from the selector to see leave overlap.</p>
              <button className="primary-button" onClick={(event) => openGroupEditor(event)} type="button">Create your first team</button>
            </section>
          )}
          {!legacyRecoveryAvailable && workspaceReady && mode === 'teams' && selectedGroup && selectedGroup.memberIds.length === 0 && (
            <section className="empty-state">
              <span aria-hidden="true" className="empty-mark">+</span>
              <h3>{selectedGroup.name} has no members</h3>
              <p>Add employees to this team before requesting calendar data.</p>
              <button className="primary-button" onClick={(event) => openGroupEditor(event, selectedGroup)} type="button">Add members</button>
            </section>
          )}
          {!legacyRecoveryAvailable && workspaceReady && mode === 'everyone' && directoryStatus === 'ready' && displayedCalendar && timelineMemberIds.length === 0 && (
            <section className="empty-state"><h3>No employees to show</h3><p>No employees match the current filters.</p></section>
          )}
          {!legacyRecoveryAvailable && workspaceReady && displayedCalendar &&
            (mode === 'teams' ? Boolean(selectedGroup && selectedGroup.memberIds.length > 0) : directoryStatus === 'ready' || employees.length > 0) && (
            <>
              {mode === 'teams' && <section aria-label="Team summary" className="summary-strip">
                <div><span>{period === 'year' ? 'People with approved leave' : 'Confirmed away'}</span><strong>{approvedPeople.size}</strong></div>
                <div><span>{period === 'year' ? 'People with additional pending leave' : 'Additional pending'}</span><strong>{pendingPeople.size}</strong></div>
                <div><span>Warning days</span><strong>{warningDays.length}</strong></div>
              </section>}
              {mode === 'teams' && missingMemberIds.length > 0 && (
                <p className="warning-copy" role="status">{missingMemberIds.length} saved member{missingMemberIds.length === 1 ? '' : 's'} not found in the refreshed directory. Membership is preserved.</p>
              )}
              {mode === 'everyone' && unknownOverviewIds.length > 0 && (
                <p className="warning-copy" role="status">{unknownOverviewIds.length} calendar member{unknownOverviewIds.length === 1 ? '' : 's'} not found in the directory, including members with hidden pending leave. Metadata filters exclude these members.</p>
              )}
              {renderTimeline()}
              {mode === 'teams' && <section aria-labelledby="warning-days-title" className="warning-section">
                <div className="section-heading">
                  <div>
                    <p className="hbhr-kicker">Coverage watch</p>
                    <h3 id="warning-days-title">Warning days</h3>
                  </div>
                  <span>{workspace.preferences.pending ? 'Confirmed + pending' : 'Confirmed only'}</span>
                </div>
                {warningDays.length === 0 ? (
                  <p className="empty-copy">{partialCoverage ? 'No covered days meet the current threshold.' : 'No days meet the current threshold.'}</p>
                ) : (
                  <ul className="warning-list">
                    {warningDays.map((row) => {
                      const ids = workspace.preferences.pending ? [...row.approved, ...row.pending] : row.approved;
                      return <li key={row.date}><time dateTime={row.date}>{row.date}</time><strong>{ids.length} away</strong><span>{ids.map(memberName).join(', ')}</span></li>;
                    })}
                  </ul>
                )}
              </section>}
              {holidayByDate.size > 0 && (
                <section className="holiday-section" aria-labelledby="month-holidays-title">
                  <div className="section-heading">
                    <div>
                      <p className="hbhr-kicker">Calendar dates</p>
                      <h3 id="month-holidays-title">Holidays in {rangeLabel}</h3>
                    </div>
                  </div>
                  <p className="empty-copy">
                    {period === 'year'
                      ? 'Public holidays are listed below. They are not counted as leave.'
                      : 'Public holidays are marked H in the calendar. They are not counted as leave.'}
                  </p>
                  <ul className="holiday-list">
                    {days.filter((date) => holidayByDate.has(date)).map((date) => (
                      <li key={date}>
                        <time dateTime={date}>{formatDate(date)}</time>
                        <strong>{Array.from(new Set(holidayByDate.get(date))).join(', ')}</strong>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {displayedCalendar.warnings.length > 0 && (
                <section className="data-notes" aria-label="Calendar notes">
                  <h3>Calendar notes</h3>
                  {displayedCalendar.warnings.map((warning, index) => <p key={`${warning}-${index}`}>{warning}</p>)}
                </section>
              )}
            </>
          )}
        </div>

      {renderGroupDialog()}
      {renderImportDialog()}
      {renderExportDialog()}
      {renderRemoteDialog()}
      {adminMode && renderPublishSettingsDialog()}
      {adminMode && renderPublishDialog()}
    </article>
  );
}
