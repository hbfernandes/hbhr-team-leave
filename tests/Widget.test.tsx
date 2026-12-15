import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  defaultWorkspace,
  periodMonths,
  type CalendarResult,
  type Employee,
  type Group,
  type Workspace,
} from '../src/domain';
import { AdapterError } from '../src/adapter';

const mocks = vi.hoisted(() => ({
  exportGroups: vi.fn(),
  fetchCalendar: vi.fn(),
  fetchCalendarRange: vi.fn(),
  fetchDirectory: vi.fn(),
  fetchEveryoneCalendar: vi.fn(),
  fetchRemoteCalendar: vi.fn(),
  inspectWorkspace: vi.fn(),
  loadRemoteLink: vi.fn(),
  loadWorkspace: vi.fn(),
  mergeGroups: vi.fn(),
  parseImport: vi.fn(),
  recoverLegacyWorkspace: vi.fn(),
  removeRemoteLink: vi.fn(),
  saveRemoteLink: vi.fn(),
  saveWorkspace: vi.fn(),
  subscribeWorkspace: vi.fn(),
}));

vi.mock('../src/adapter', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/adapter')>(),
  fetchCalendar: mocks.fetchCalendar,
  fetchCalendarRange: mocks.fetchCalendarRange,
  fetchDirectory: mocks.fetchDirectory,
  fetchEveryoneCalendar: mocks.fetchEveryoneCalendar,
}));

vi.mock('../src/storage', () => ({
  exportGroups: mocks.exportGroups,
  inspectWorkspace: mocks.inspectWorkspace,
  loadRemoteLink: mocks.loadRemoteLink,
  loadWorkspace: mocks.loadWorkspace,
  mergeGroups: mocks.mergeGroups,
  parseImport: mocks.parseImport,
  recoverLegacyWorkspace: mocks.recoverLegacyWorkspace,
  removeRemoteLink: mocks.removeRemoteLink,
  saveRemoteLink: mocks.saveRemoteLink,
  saveWorkspace: mocks.saveWorkspace,
  subscribeWorkspace: mocks.subscribeWorkspace,
}));

vi.mock('../src/remote', () => ({
  fetchRemoteCalendar: mocks.fetchRemoteCalendar,
}));

import { Widget } from '../src/Widget';

const scope = 'hbhr:user:42';
const employees: Employee[] = [
  {
    id: '1',
    name: 'Avery Stone',
    department: 'Engineering',
    manager: 'Jules North',
    region: 'East',
  },
  {
    id: '2',
    name: 'Mira Vale',
    department: 'Engineering',
    manager: 'Jules North',
    region: 'West',
  },
  {
    id: '3',
    name: 'Rowan Lake',
    department: 'Research',
    manager: 'Casey Hill',
    region: 'East',
  },
];

function workspaceWithGroup(memberIds: string[] = ['1', '2']): Workspace {
  const group: Group = { id: 'engineering', name: 'Engineering', memberIds };
  return {
    version: 1,
    groups: [group],
    preferences: { ...defaultWorkspace().preferences, selectedGroupId: group.id },
  };
}

function resultForMonth(month: string): CalendarResult {
  return {
    leaves: [
      {
        id: 'approved-1',
        userId: '1',
        start: `${month}-03`,
        end: `${month}-03`,
        label: 'Annual leave',
        status: 'approved',
      },
      {
        id: 'pending-2',
        userId: '2',
        start: `${month}-03`,
        end: `${month}-03`,
        label: 'Requested leave',
        status: 'pending',
      },
    ],
    holidays: [{ start: `${month}-04`, end: `${month}-04`, label: 'Founders Day' }],
    warnings: [],
  };
}

function setupMocks(initialWorkspace: Workspace = defaultWorkspace()): void {
  mocks.fetchRemoteCalendar.mockReset();
  mocks.loadRemoteLink.mockResolvedValue(null);
  mocks.saveRemoteLink.mockResolvedValue(undefined);
  mocks.removeRemoteLink.mockResolvedValue(undefined);
  mocks.loadWorkspace.mockResolvedValue(initialWorkspace);
  mocks.inspectWorkspace.mockImplementation(async () => ({
    status: 'valid',
    workspace: await mocks.loadWorkspace(),
  }));
  mocks.recoverLegacyWorkspace.mockResolvedValue({ status: 'source-missing' });
  mocks.fetchDirectory.mockResolvedValue(employees);
  mocks.fetchCalendar.mockImplementation((month: string) => Promise.resolve(resultForMonth(month)));
  mocks.fetchEveryoneCalendar.mockImplementation((month: string) => Promise.resolve(resultForMonth(month)));
  mocks.fetchCalendarRange.mockImplementation((start: string, end: string) => {
    const results = periodMonths(start, end).map(resultForMonth);
    return Promise.resolve({
      leaves: results.flatMap((result) => result.leaves),
      holidays: results.flatMap((result) => result.holidays),
      warnings: [],
    });
  });
  mocks.saveWorkspace.mockResolvedValue(undefined);
  mocks.subscribeWorkspace.mockReturnValue(vi.fn());
  mocks.exportGroups.mockImplementation((currentScope: string, groups: Group[]) =>
    JSON.stringify({ version: 1, scope: currentScope, groups }),
  );
}

async function openTeams(): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: 'Teams' }));
}

describe('Widget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupMocks();
  });

  it('offers the saved file after an access error until a refresh succeeds', async () => {
    const user = userEvent.setup();
    const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    mocks.loadRemoteLink.mockResolvedValue(link);
    mocks.fetchRemoteCalendar.mockRejectedValueOnce(new AdapterError('SharePoint access failed.', 'sharepoint-access'));
    mocks.fetchRemoteCalendar.mockRejectedValueOnce(new AdapterError('SharePoint access failed again.', 'sharepoint-access'));
    let finishRefresh: (value: unknown) => void = () => undefined;
    mocks.fetchRemoteCalendar.mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve; }));
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    expect(screen.queryByRole('button', { name: 'Open SharePoint' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    const button = await screen.findByRole('button', { name: 'Open SharePoint' });
    expect(screen.getByRole('alert')).toHaveTextContent('Select Open SharePoint, sign in if needed, and select Refresh.');
    expect(button.nextElementSibling).toHaveAccessibleName('Refresh team leave');
    await user.click(button);
    expect(open).toHaveBeenCalledWith(link, '_blank', 'noopener,noreferrer');
    await user.click(screen.getByRole('button', { name: 'Refresh team leave' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('SharePoint access failed again.');
    expect(screen.getByRole('button', { name: 'Open SharePoint' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Refresh team leave' }));
    expect(screen.getByRole('button', { name: 'Open SharePoint' })).toBeVisible();
    await act(async () => finishRefresh({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    }));
    await screen.findByText(/^File coverage:/);
    expect(screen.queryByRole('button', { name: 'Open SharePoint' })).not.toBeInTheDocument();
    open.mockRestore();
  });

  it('does not offer the saved file for unrelated errors', async () => {
    const user = userEvent.setup();
    mocks.loadRemoteLink.mockResolvedValue('https://pentahocloud.sharepoint.com/calendar.json');
    mocks.fetchRemoteCalendar.mockRejectedValueOnce(new AdapterError('The remote file is not valid JSON.'));
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The remote file is not valid JSON.');
    expect(screen.queryByRole('button', { name: 'Open SharePoint' })).not.toBeInTheDocument();
  });

  it('offers the failed link, not an old saved link, when a different link fails to connect', async () => {
    const user = userEvent.setup();
    const newLink = 'https://pentahocloud.sharepoint.com/new.json';
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    mocks.loadRemoteLink.mockResolvedValue('https://pentahocloud.sharepoint.com/old.json');
    mocks.fetchRemoteCalendar.mockResolvedValueOnce({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    });
    mocks.fetchRemoteCalendar.mockRejectedValueOnce(new AdapterError('SharePoint access failed.', 'sharepoint-access'));
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await screen.findByText(/^File coverage:/);
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    const input = screen.getByRole('textbox', { name: 'SharePoint sharing link' });
    await user.clear(input);
    await user.type(input, newLink);
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('SharePoint access failed.');
    expect(screen.getByRole('alert')).toHaveTextContent('Select Open SharePoint, sign in if needed, and select Connect.');
    await user.click(screen.getByRole('button', { name: 'Open SharePoint' }));
    expect(open).toHaveBeenCalledWith(newLink, '_blank', 'noopener,noreferrer');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'Open SharePoint' }));
    expect(open).toHaveBeenLastCalledWith(newLink, '_blank', 'noopener,noreferrer');
    open.mockRestore();
  });

  it('offers the entered link after a first connection fails and saves it only after success', async () => {
    const user = userEvent.setup();
    const link = 'https://pentahocloud.sharepoint.com/calendar.json';
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    mocks.fetchRemoteCalendar.mockRejectedValueOnce(new AdapterError('SharePoint access failed.', 'sharepoint-access'));
    mocks.fetchRemoteCalendar.mockResolvedValueOnce({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    });
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    const input = screen.getByRole('textbox', { name: 'SharePoint sharing link' });
    await waitFor(() => expect(input).toBeEnabled());
    await user.type(input, link);
    await user.click(screen.getByRole('button', { name: 'Connect and use Remote Calendar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Select Open SharePoint');
    await user.click(screen.getByRole('button', { name: 'Open SharePoint' }));
    expect(open).toHaveBeenCalledWith(link, '_blank', 'noopener,noreferrer');
    expect(mocks.saveRemoteLink).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(mocks.saveRemoteLink).toHaveBeenCalledWith(scope, link));
    expect(screen.queryByRole('button', { name: 'Open SharePoint' })).not.toBeInTheDocument();
    open.mockRestore();
  });

  it('restores the selected source per workspace and fetches the saved remote link on entry', async () => {
    const user = userEvent.setup();
    const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
    const workspaces = new Map<string, Workspace>();
    mocks.inspectWorkspace.mockImplementation(async (key: string) => {
      const saved = workspaces.get(key);
      return saved ? { status: 'valid', workspace: saved } : { status: 'missing' };
    });
    mocks.saveWorkspace.mockImplementation(async (key: string, value: Workspace) => { workspaces.set(key, value); });
    mocks.loadRemoteLink.mockResolvedValue(link);
    mocks.fetchRemoteCalendar.mockResolvedValue({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    });
    const { unmount } = render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await waitFor(() => expect(workspaces.get(scope)?.preferences.calendarSource).toBe('remote'));
    await screen.findByText(/^File coverage:/);
    unmount();
    mocks.fetchRemoteCalendar.mockClear();
    mocks.fetchEveryoneCalendar.mockClear();
    const reopened = render(<Widget scope={scope} />);
    await screen.findByText(/^File coverage:/);
    expect(screen.getByRole('button', { name: 'Remote Calendar' })).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(1);
    expect(mocks.fetchEveryoneCalendar).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'HBHR Calendar' }));
    await waitFor(() => expect(workspaces.get(scope)?.preferences.calendarSource).toBe('hbhr'));
    reopened.unmount();
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    expect(screen.getByRole('button', { name: 'HBHR Calendar' })).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(1);
  });

  it('restores remote without fetching when no link is saved and applies source changes from storage', async () => {
    const initial = defaultWorkspace();
    initial.preferences.calendarSource = 'remote';
    mocks.loadWorkspace.mockResolvedValue(initial);
    render(<Widget scope={scope} />);
    expect(await screen.findByText('Open Remote Calendar settings to connect a SharePoint file.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Remote Calendar' })).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.fetchRemoteCalendar).not.toHaveBeenCalled();
    expect(mocks.fetchEveryoneCalendar).not.toHaveBeenCalled();
    const subscription = mocks.subscribeWorkspace.mock.calls[0][1] as (workspace: Workspace) => void;
    act(() => subscription(defaultWorkspace()));
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    expect(screen.getByRole('button', { name: 'HBHR Calendar' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('reports a failure to save the selected source', async () => {
    mocks.saveWorkspace.mockRejectedValueOnce(new Error('Storage unavailable.'));
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await userEvent.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save team settings: Storage unavailable.');
  });

  it('does not revert a newer source choice when an earlier workspace write is observed', async () => {
    let finishSave: () => void = () => undefined;
    mocks.saveWorkspace.mockImplementationOnce(() => new Promise<void>((resolve) => { finishSave = resolve; }));
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await userEvent.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    const subscription = mocks.subscribeWorkspace.mock.calls[0][1] as (workspace: Workspace) => void;
    act(() => subscription(defaultWorkspace()));
    expect(screen.getByRole('button', { name: 'Remote Calendar' })).toHaveAttribute('aria-pressed', 'true');
    await act(async () => finishSave());
  });

  it('shows remote coverage and marks uncovered days in both modes and the year view', async () => {
    const user = userEvent.setup();
    const month = new Date().toISOString().slice(0, 7);
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup());
    mocks.fetchRemoteCalendar.mockResolvedValue({
      calendar: resultForMonth(month),
      coverage: { start: `${month}-02`, end: `${month}-10` },
      extractedOn: '2026-01-02T03:04:05.123Z',
    });
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Refresh team leave' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a SharePoint sharing link before refreshing.');
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    expect(screen.getByText(/file may contain employees and leave outside your HBHR directory/i)).toBeVisible();
    await user.type(screen.getByRole('textbox', { name: 'SharePoint sharing link' }), 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    await user.click(screen.getByRole('button', { name: /^Close$/ }));
    const coverage = await screen.findByText(/^File coverage:/);
    expect(coverage).toHaveTextContent('Some dates are outside file coverage');
    expect(coverage.querySelector(`time[datetime="${month}-02"]`)).toBeInTheDocument();
    expect(coverage.querySelector(`time[datetime="${month}-10"]`)).toBeInTheDocument();
    const extractionTime = coverage.querySelector('time[datetime="2026-01-02T03:04:05.123Z"]');
    expect(extractionTime).toHaveAttribute('datetime', '2026-01-02T03:04:05.123Z');
    expect(extractionTime?.textContent).toBe(new Intl.DateTimeFormat(undefined, {
      year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    }).format(new Date('2026-01-02T03:04:05.123Z')));
    expect(coverage).not.toHaveTextContent('2026-01-02T03:04:05.123Z');
    expect(screen.queryByText(/Daily leave overlap only/)).not.toBeInTheDocument();
    const refreshed = (await screen.findByText(/^Last successful refresh: (?!none)/)).textContent;
    expect(screen.getByRole('gridcell', { name: `Avery Stone, ${month}-01: outside file coverage` })).toHaveClass('is-unavailable');
    expect(screen.getByRole('gridcell', { name: `${month}-01: outside file coverage` })).toHaveTextContent('–');
    expect(screen.getByRole('gridcell', { name: `Avery Stone, ${month}-03: approved, Annual leave` })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Teams' }));
    expect(screen.getByRole('gridcell', { name: `Avery Stone, ${month}-01: outside file coverage` })).toBeVisible();
    expect(screen.getByText('No covered days meet the current threshold.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Year' }));
    expect(screen.getByText(/^Last successful refresh:/)).toHaveTextContent(refreshed ?? '');
    expect(screen.getByRole('grid', { name: /team leave timeline/i }).querySelectorAll('.timeline__year-unavailable').length).toBeGreaterThan(0);
    expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Refresh team leave' }));
    await waitFor(() => expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole('button', { name: 'HBHR Calendar' }));
    expect(screen.queryByRole('textbox', { name: 'SharePoint sharing link' })).not.toBeInTheDocument();
    expect(screen.queryByText(/File coverage:/)).not.toBeInTheDocument();
  });

  it('keeps the last successful live refresh while a new period loads or fails', async () => {
    const user = userEvent.setup();
    let rejectRequest: (error: Error) => void = () => undefined;
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    const refreshLabel = await screen.findByText(/^Last successful refresh: (?!none)/);
    const previousRefresh = refreshLabel.textContent;
    mocks.fetchEveryoneCalendar.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      rejectRequest = reject;
    }));
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await waitFor(() => expect(mocks.fetchEveryoneCalendar).toHaveBeenCalledTimes(2));
    expect(refreshLabel).toHaveTextContent(previousRefresh ?? '');
    await act(async () => rejectRequest(new Error('Calendar unavailable.')));
    expect(await screen.findByRole('alert')).toHaveTextContent('Calendar unavailable.');
    expect(refreshLabel).toHaveTextContent(previousRefresh ?? '');
  });

  it('ignores a remote response after switching sources or accounts', async () => {
    const user = userEvent.setup();
    let resolveRemote: (value: unknown) => void = () => undefined;
    mocks.fetchRemoteCalendar.mockImplementation(() => new Promise((resolve) => { resolveRemote = resolve; }));
    const { rerender } = render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    await user.type(screen.getByRole('textbox', { name: 'SharePoint sharing link' }), 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    rerender(<Widget scope="hbhr:user:other" />);
    await act(async () => resolveRemote({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    }));
    expect(screen.queryByText(/File coverage:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'SharePoint sharing link' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'HBHR Calendar' })).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.saveRemoteLink).not.toHaveBeenCalled();
  });

  it('saves a successful link, refreshes it on source switches, and removes it', async () => {
    const user = userEvent.setup();
    const verifiedScope = 'hbhr:company:10:user:42';
    const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
    let saved: string | null = null;
    mocks.loadRemoteLink.mockImplementation(async () => saved);
    mocks.saveRemoteLink.mockImplementation(async (_scope: string, url: string) => { saved = url; });
    mocks.removeRemoteLink.mockImplementation(async () => { saved = null; });
    mocks.fetchRemoteCalendar.mockResolvedValue({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    });
    const { unmount } = render(<Widget scope={verifiedScope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    const input = screen.getByRole('textbox', { name: 'SharePoint sharing link' });
    await waitFor(() => expect(input).toBeEnabled());
    await user.type(input, link);
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    await screen.findByRole('button', { name: 'Remove saved link' });
    expect(mocks.saveRemoteLink).toHaveBeenCalledWith(verifiedScope, link);
    await user.click(screen.getByRole('button', { name: /^Close$/ }));
    await user.click(screen.getByRole('button', { name: 'HBHR Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await waitFor(() => expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(2));
    expect(mocks.saveRemoteLink).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue(link));
    expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(2);
    unmount();
    render(<Widget scope={verifiedScope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await waitFor(() => expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(3));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue(link));
    await user.click(screen.getByRole('button', { name: 'Remove saved link' }));
    await waitFor(() => expect(mocks.removeRemoteLink).toHaveBeenCalledWith(verifiedScope));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue(''));
  });

  it('does not save failed connections and reports storage failures', async () => {
    const user = userEvent.setup();
    const verifiedScope = 'hbhr:company:10:user:42';
    mocks.fetchRemoteCalendar.mockRejectedValueOnce(new Error('Connection failed.'));
    render(<Widget scope={verifiedScope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    const input = screen.getByRole('textbox', { name: 'SharePoint sharing link' });
    await waitFor(() => expect(input).toBeEnabled());
    await user.type(input, 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Connection failed.');
    expect(mocks.saveRemoteLink).not.toHaveBeenCalled();
    mocks.fetchRemoteCalendar.mockResolvedValue({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    });
    mocks.saveRemoteLink.mockRejectedValueOnce(new Error('Storage unavailable.'));
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the SharePoint link.');
    expect(screen.getByText(/File coverage:/)).toBeVisible();
  });

  it('lets the user remove a saved link that cannot be loaded', async () => {
    const user = userEvent.setup();
    const verifiedScope = 'hbhr:company:10:user:42';
    mocks.loadRemoteLink.mockRejectedValueOnce(new Error('Invalid saved link.'));
    render(<Widget scope={verifiedScope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the saved SharePoint link.');
    await user.click(screen.getByRole('button', { name: 'Remove saved link' }));
    await waitFor(() => expect(mocks.removeRemoteLink).toHaveBeenCalledWith(verifiedScope));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('offers removal when editing the link while its save is in progress', async () => {
    const user = userEvent.setup();
    let finishSave: () => void = () => undefined;
    mocks.saveRemoteLink.mockImplementation(() => new Promise<void>((resolve) => { finishSave = resolve; }));
    mocks.fetchRemoteCalendar.mockResolvedValue({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    });
    render(<Widget scope="hbhr:company:10:user:42" />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    const input = screen.getByRole('textbox', { name: 'SharePoint sharing link' });
    await waitFor(() => expect(input).toBeEnabled());
    await user.type(input, 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(mocks.saveRemoteLink).toHaveBeenCalled());
    await user.type(input, '2');
    await act(async () => finishSave());
    expect(await screen.findByRole('button', { name: 'Remove saved link' })).toBeVisible();
  });

  it('discards a late link load after a scope change', async () => {
    const user = userEvent.setup();
    let finishLoad: (url: string) => void = () => undefined;
    mocks.loadRemoteLink.mockImplementationOnce(() => new Promise<string>((resolve) => { finishLoad = resolve; }));
    const { rerender } = render(<Widget scope="hbhr:company:10:user:42" />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Refresh team leave' })).toBeDisabled();
    rerender(<Widget scope="hbhr:company:11:user:42" />);
    await act(async () => finishLoad('https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example'));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toBeEnabled());
    expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue('');
  });

  it('reports a removal failure without hiding the saved link', async () => {
    const user = userEvent.setup();
    const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
    mocks.loadRemoteLink.mockResolvedValue(link);
    mocks.fetchRemoteCalendar.mockRejectedValue(new Error('Connection failed.'));
    mocks.removeRemoteLink.mockRejectedValueOnce(new Error('Storage unavailable.'));
    render(<Widget scope="hbhr:company:10:user:42" />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    await user.click(await screen.findByRole('button', { name: 'Remove saved link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not remove the saved SharePoint link.');
    expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue(link);
    expect(screen.getByRole('button', { name: 'Remove saved link' })).toBeVisible();
  });

  it('persists and removes links for manual workspaces', async () => {
    const user = userEvent.setup();
    const manualScope = 'hbhr:manual:example';
    const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
    let saved: string | null = null;
    mocks.loadRemoteLink.mockImplementation(async () => saved);
    mocks.saveRemoteLink.mockImplementation(async (_scope: string, value: string) => { saved = value; });
    mocks.removeRemoteLink.mockImplementation(async () => { saved = null; });
    mocks.fetchRemoteCalendar.mockResolvedValue({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    });
    const { unmount } = render(<Widget scope={manualScope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    const input = screen.getByRole('textbox', { name: 'SharePoint sharing link' });
    await waitFor(() => expect(input).toBeEnabled());
    await user.type(input, link);
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    await screen.findByText(/File coverage:/);
    await waitFor(() => expect(mocks.saveRemoteLink).toHaveBeenCalledWith(manualScope, link));
    await user.click(screen.getByRole('button', { name: /^Close$/ }));
    await user.click(screen.getByRole('button', { name: 'HBHR Calendar' }));
    await user.click(screen.getByRole('button', { name: /^Remote Calendar$/ }));
    await waitFor(() => expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(2));
    unmount();
    render(<Widget scope={manualScope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: /^Remote Calendar$/ }));
    await waitFor(() => expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(3));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    await user.click(screen.getByRole('button', { name: 'Remove saved link' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue(''));
    await user.click(screen.getByRole('button', { name: /^Close$/ }));
    await user.click(screen.getByRole('button', { name: 'HBHR Calendar' }));
    await user.click(screen.getByRole('button', { name: /^Remote Calendar$/ }));
    await waitFor(() => expect(screen.getByText('Open Remote Calendar settings to connect a SharePoint file.')).toBeVisible());
    expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(3);
  });

  it('does not fetch an unconfigured file or a link that loads after switching away', async () => {
    const user = userEvent.setup();
    let finishLoad: (url: string | null) => void = () => undefined;
    mocks.loadRemoteLink.mockImplementationOnce(() => new Promise<string | null>((resolve) => { finishLoad = resolve; }));
    render(<Widget scope="hbhr:company:10:user:42" />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: /^Remote Calendar$/ }));
    await user.click(screen.getByRole('button', { name: 'HBHR Calendar' }));
    await act(async () => finishLoad('https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example'));
    expect(mocks.fetchRemoteCalendar).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^Remote Calendar$/ }));
    await waitFor(() => expect(screen.getByText('Open Remote Calendar settings to connect a SharePoint file.')).toBeVisible());
    expect(mocks.fetchRemoteCalendar).not.toHaveBeenCalled();
  });

  it('reports an automatic refresh failure', async () => {
    const user = userEvent.setup();
    const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
    mocks.loadRemoteLink.mockResolvedValue(link);
    mocks.fetchRemoteCalendar.mockRejectedValueOnce(new Error('Allow SharePoint access, then connect again.'));
    render(<Widget scope="hbhr:company:10:user:42" />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: /^Remote Calendar$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Allow SharePoint access, then connect again.');
    expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(1);
  });

  it('saves an explicitly connected link if it was removed in another tab', async () => {
    const user = userEvent.setup();
    const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
    let saved: string | null = link;
    mocks.loadRemoteLink.mockImplementation(async () => saved);
    mocks.saveRemoteLink.mockImplementation(async (_scope: string, value: string) => { saved = value; });
    mocks.fetchRemoteCalendar.mockResolvedValue({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    });
    render(<Widget scope="hbhr:manual:example" />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: /^Remote Calendar$/ }));
    await screen.findByText(/File coverage:/);
    saved = null;
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(saved).toBe(link));
  });

  it('aborts an automatic refresh when switching back to HBHR Calendar', async () => {
    const user = userEvent.setup();
    const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
    let requestSignal: AbortSignal | undefined;
    mocks.loadRemoteLink.mockResolvedValue(link);
    mocks.fetchRemoteCalendar.mockImplementation((_url: string, signal: AbortSignal) => {
      requestSignal = signal;
      return new Promise(() => undefined);
    });
    render(<Widget scope="hbhr:company:10:user:42" />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: /^Remote Calendar$/ }));
    await waitFor(() => expect(requestSignal).toBeDefined());
    await user.click(screen.getByRole('button', { name: 'HBHR Calendar' }));
    expect(requestSignal?.aborted).toBe(true);
  });

  it('does not retain a failed manual link or carry a connected link into another workspace', async () => {
    const user = userEvent.setup();
    const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
    mocks.fetchRemoteCalendar.mockRejectedValueOnce(new Error('Connection failed.'));
    const { rerender } = render(<Widget scope="hbhr:manual:first" />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: /^Remote Calendar$/ }));
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    await user.type(screen.getByRole('textbox', { name: 'SharePoint sharing link' }), link);
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Connection failed.');
    await user.click(screen.getByRole('button', { name: /^Close$/ }));
    await user.click(screen.getByRole('button', { name: 'HBHR Calendar' }));
    await user.click(screen.getByRole('button', { name: /^Remote Calendar$/ }));
    expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    await user.type(screen.getByRole('textbox', { name: 'SharePoint sharing link' }), link);
    mocks.fetchRemoteCalendar.mockResolvedValueOnce({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    });
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    await screen.findByRole('button', { name: 'Remove saved link' });
    rerender(<Widget scope="hbhr:manual:second" />);
    await user.click(screen.getByRole('button', { name: /^Remote Calendar$/ }));
    expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(2);
  });

  it('opens remote settings without changing the live source or fetching', async () => {
    const user = userEvent.setup();
    const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
    mocks.loadRemoteLink.mockResolvedValue(link);
    render(<Widget scope="hbhr:company:10:user:42" />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    const settings = screen.getByRole('button', { name: 'Remote Calendar settings' });
    await user.click(settings);
    expect(await screen.findByRole('dialog', { name: 'Remote Calendar settings' })).toBeVisible();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue(link));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveFocus());
    expect(screen.getByRole('button', { name: 'HBHR Calendar' })).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.fetchRemoteCalendar).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^Close$/ }));
    await waitFor(() => expect(settings).toHaveFocus());
    expect(screen.getByRole('button', { name: 'HBHR Calendar' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('focuses an available control while the remote settings link loads', async () => {
    const user = userEvent.setup();
    let finishLoad: (url: string | null) => void = () => undefined;
    mocks.loadRemoteLink.mockImplementationOnce(() => new Promise<string | null>((resolve) => { finishLoad = resolve; }));
    render(<Widget scope="hbhr:company:10:user:42" />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Allow SharePoint access' })).toHaveFocus());
    await act(async () => finishLoad(null));
    expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toBeEnabled();
  });

  it('connects from settings opened while the live source is selected', async () => {
    const user = userEvent.setup();
    const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
    mocks.loadRemoteLink.mockResolvedValue(link);
    mocks.fetchRemoteCalendar.mockResolvedValue({
      calendar: resultForMonth(new Date().toISOString().slice(0, 7)),
      coverage: { start: '2026-01-01', end: '2026-12-31' },
      extractedOn: '2026-01-02T03:04:05Z',
    });
    render(<Widget scope="hbhr:company:10:user:42" />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Remote Calendar settings' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue(link));
    await user.click(screen.getByRole('button', { name: 'Connect and use Remote Calendar' }));
    await waitFor(() => expect(mocks.fetchRemoteCalendar).toHaveBeenCalledWith(link, expect.any(AbortSignal)));
    expect(mocks.fetchRemoteCalendar).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: /^Close$/ }));
    expect(screen.getByRole('button', { name: /^Remote Calendar$/ })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText(/File coverage:/)).toBeVisible();
  });

  it('opens the searchable everyone view without a team and keeps coverage watch in Teams', async () => {
    const user = userEvent.setup();
    render(<Widget scope={scope} />);
    expect(await screen.findByRole('grid', { name: /everyone leave timeline/i })).toBeVisible();
    expect(screen.queryByText('Everyone shows data visible to your account. HBHR may return incomplete data. Counts reflect the filters.')).not.toBeInTheDocument();
    expect(mocks.fetchEveryoneCalendar).toHaveBeenCalledWith(expect.any(String), expect.any(AbortSignal), false);
    expect(screen.getByRole('rowheader', { name: 'Rowan Lake' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Warning days' })).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: /Warn at/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Confirmed away')).not.toBeInTheDocument();
    expect(screen.queryByText('Additional pending')).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Search employees' }), 'avery');
    expect(screen.getByRole('rowheader', { name: 'Avery Stone' })).toBeVisible();
    expect(screen.queryByRole('rowheader', { name: 'Mira Vale' })).not.toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: /-03: 1 confirmed, 0 additional pending$/ })).toBeVisible();
    await openTeams();
    expect(await screen.findByRole('heading', { name: 'No team selected' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create your first team' })).toBeVisible();
    expect(mocks.fetchCalendar).not.toHaveBeenCalled();
  });

  it('opens the selected team editor from Everyone without changing the view', async () => {
    const user = userEvent.setup();
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup());
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    const settings = screen.getByRole('button', { name: 'Manage teams' });
    await user.click(settings);
    const dialog = await screen.findByRole('dialog', { name: 'Edit team' });
    expect(within(dialog).getByRole('textbox', { name: 'Team name' })).toHaveValue('Engineering');
    expect(screen.getByRole('button', { name: 'Everyone' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(settings).toHaveFocus());
    expect(screen.getByRole('button', { name: 'Everyone' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens the create team dialog from Everyone when no team exists', async () => {
    const user = userEvent.setup();
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Manage teams' }));
    expect(await screen.findByRole('dialog', { name: 'Create team' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Everyone' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not open team settings before the workspace loads', async () => {
    mocks.inspectWorkspace.mockImplementation(() => new Promise(() => undefined));
    render(<Widget scope={scope} />);
    expect(await screen.findByRole('button', { name: 'Manage teams' })).toBeDisabled();
  });

  it('switches periods in both modes and drills down from a year month', async () => {
    const user = userEvent.setup();
    const year = new Date().toISOString().slice(0, 4);
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup());
    mocks.fetchCalendarRange.mockResolvedValue({
      leaves: [
        { id: 'a', userId: '1', start: `${year}-01-03`, end: `${year}-01-03`, status: 'approved', label: 'Avery Stone (Avery) is on Holidays/Annual Leave' },
        { id: 'p1', userId: '1', start: `${year}-01-04`, end: `${year}-01-04`, status: 'pending', label: 'Avery Stone is on Leave' },
        { id: 'p2', userId: '2', start: `${year}-01-03`, end: `${year}-01-03`, status: 'pending', label: 'Leave' },
        { id: 'cross', userId: '1', start: `${year}-01-30`, end: `${year}-02-02`, status: 'approved', label: 'Training is on site' },
        { id: 'overlap', userId: '1', start: `${year}-01-31`, end: `${year}-01-31`, status: 'pending', label: 'Request' },
        { id: 'clip', userId: '1', start: `${Number(year) - 1}-12-30`, end: `${year}-01-02`, status: 'approved', label: 'Previous leave' },
        { id: 'outside', userId: '99', start: '1999-01-01', end: '1999-01-01', status: 'approved', label: 'Leave' },
      ],
      holidays: [{ start: `${year}-01-05`, end: `${year}-01-05`, label: 'Holiday' }],
      warnings: [],
    });
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Year' }));
    const activeLeave = await screen.findByRole('img', { name: `Avery Stone, ${year}-01-03: Holidays/Annual Leave (approved)` });
    expect(activeLeave).toBeVisible();
    expect(activeLeave.querySelector('.timeline__tooltip')?.textContent).toBe(`${year}-01-03: Holidays/Annual Leave (approved)`);
    const clipped = screen.getByRole('img', { name: `Avery Stone, ${Number(year) - 1}-12-30 to ${year}-01-02: Previous leave (approved)` });
    expect(clipped.querySelector('.timeline__tooltip')?.textContent).toBe(`${Number(year) - 1}-12-30 to ${year}-01-02: Previous leave (approved)`);
    const crossing = screen.getByRole('img', { name: `Avery Stone, ${year}-01-30 to ${year}-02-02: Training is on site (approved)` });
    expect(crossing).toBeVisible();
    expect(crossing.querySelector('.timeline__tooltip')?.textContent).toBe(`${year}-01-30 to ${year}-02-02: Training is on site (approved)`);
    const yearDays = new Date(Date.UTC(Number(year), 1, 29)).getUTCMonth() === 1 ? 366 : 365;
    expect(parseFloat(crossing.style.left)).toBeCloseTo(29 / yearDays * 100);
    expect(parseFloat(crossing.style.width)).toBeCloseTo(4 / yearDays * 100);
    expect(screen.queryByRole('rowheader', { name: 'Monthly summary' })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /January/ })).not.toHaveTextContent('H');
    expect(screen.getByRole('region', { name: /Holidays in/ })).toHaveTextContent('Holiday');
    expect(screen.getByRole('region', { name: /Holidays in/ })).toHaveTextContent('Public holidays are listed below. They are not counted as leave.');
    expect(screen.queryByRole('rowheader', { name: /Unknown employee/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Show pending' }));
    const pending = screen.getByRole('img', { name: `Avery Stone, ${year}-01-04: Leave (pending)` });
    expect(pending).toBeVisible();
    expect(pending.querySelector('.timeline__tooltip')?.textContent).toBe(`${year}-01-04: Leave (pending)`);
    expect(screen.queryByRole('img', { name: `Avery Stone, ${year}-01-31: Request (pending)` })).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Search employees' }), 'Avery');
    expect(screen.queryByRole('rowheader', { name: 'Mira Vale' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Teams' }));
    expect(await screen.findByRole('grid', { name: /team leave timeline/i })).toBeVisible();
    expect(mocks.fetchCalendarRange).toHaveBeenLastCalledWith(`${year}-01-01`, `${year}-12-31`, ['1', '2'], expect.any(AbortSignal), false);
    await user.clear(screen.getByRole('spinbutton', { name: /Warn at/ }));
    await user.type(screen.getByRole('spinbutton', { name: /Warn at/ }), '2');
    expect(screen.getByText(`${year}-01-03`)).toBeVisible();
    await user.click(screen.getByRole('button', { name: `Show January ${year}` }));
    expect(await screen.findByRole('grid', { name: `January ${year} team leave timeline` })).toBeVisible();
    expect(screen.getByRole('region', { name: /Holidays in/ })).toHaveTextContent('Public holidays are marked H in the calendar. They are not counted as leave.');
    expect(screen.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: '3 months' }));
    expect(await screen.findByRole('columnheader', { name: `March ${year}` })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Next 3 months' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Week' }));
    expect(await screen.findByRole('button', { name: 'Next week' })).toBeVisible();
    expect(screen.getByRole('grid', { name: /team leave timeline/i }).querySelectorAll('.timeline__row--header .timeline__day-header')).toHaveLength(7);
  });

  it('shows full leave dates for split and overlapping year bars', async () => {
    const user = userEvent.setup();
    const year = new Date().toISOString().slice(0, 4);
    mocks.fetchCalendarRange.mockResolvedValue({
      leaves: [
        { id: 'pending', userId: '1', start: `${year}-01-10`, end: `${year}-01-15`, status: 'pending', label: 'Requested leave' },
        { id: 'approved', userId: '1', start: `${year}-01-12`, end: `${year}-01-13`, status: 'approved', label: 'Annual leave' },
        { id: 'first', userId: '1', start: `${year}-01-20`, end: `${year}-01-23`, status: 'approved', label: 'First leave' },
        { id: 'second', userId: '1', start: `${year}-01-22`, end: `${year}-01-25`, status: 'approved', label: 'Second leave' },
        { id: 'end', userId: '2', start: `${year}-12-30`, end: `${Number(year) + 1}-01-02`, status: 'approved', label: 'Next year leave' },
      ],
      holidays: [],
      warnings: [],
    });
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Year' }));
    await user.click(screen.getByRole('checkbox', { name: 'Show pending' }));

    const splitBars = await screen.findAllByRole('img', { name: `Avery Stone, ${year}-01-10 to ${year}-01-15: Requested leave (pending)` });
    expect(splitBars).toHaveLength(2);
    for (const bar of splitBars) {
      expect(bar.querySelector('.timeline__tooltip')?.textContent).toBe(`${year}-01-10 to ${year}-01-15: Requested leave (pending)`);
    }
    expect(screen.getByRole('img', { name: `Avery Stone, ${year}-01-22 to ${year}-01-25: Second leave (approved)` })).toBeVisible();
    expect(screen.getByRole('img', { name: `Mira Vale, ${year}-12-30 to ${Number(year) + 1}-01-02: Next year leave (approved)` })).toBeVisible();
  });

  it('aborts an obsolete range and does not display its late result', async () => {
    const user = userEvent.setup();
    let resolveRange: (result: CalendarResult) => void = () => undefined;
    mocks.fetchCalendarRange.mockImplementation(() => new Promise<CalendarResult>((resolve) => { resolveRange = resolve; }));
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Year' }));
    const signal = mocks.fetchCalendarRange.mock.calls.at(-1)?.[3] as AbortSignal;
    await user.click(screen.getByRole('button', { name: 'Month' }));
    expect(signal.aborted).toBe(true);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await act(async () => resolveRange({ leaves: [], holidays: [], warnings: ['obsolete result'] }));
    expect(screen.queryByText('obsolete result')).not.toBeInTheDocument();
  });

  it('shows a range failure instead of a partial calendar', async () => {
    const user = userEvent.setup();
    mocks.fetchCalendarRange.mockRejectedValue(new Error('One month failed'));
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    await user.click(screen.getByRole('button', { name: 'Year' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('One month failed');
    expect(screen.queryByRole('grid', { name: /everyone leave timeline/i })).not.toBeInTheDocument();
  });

  it('shows the view when an older workspace was saved as collapsed', async () => {
    const workspace = workspaceWithGroup();
    workspace.preferences.collapsed = true;
    mocks.loadWorkspace.mockResolvedValue(workspace);
    render(<Widget scope={scope} />);

    expect(await screen.findByRole('grid', { name: /everyone leave timeline/i })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(Collapse|Expand)$/ })).not.toBeInTheDocument();
    expect(mocks.saveWorkspace).not.toHaveBeenCalled();
  });

  it('filters everyone totals and reports calendar members missing from the directory', async () => {
    const user = userEvent.setup();
    mocks.fetchEveryoneCalendar.mockImplementation((month: string) => {
      const result = resultForMonth(month);
      result.leaves.push({ ...result.leaves[0], id: 'unknown', userId: '4' });
      return Promise.resolve(result);
    });
    render(<Widget scope={scope} />);
    expect(await screen.findByText(/1 calendar member not found in the directory/)).toBeVisible();
    expect(screen.getByRole('rowheader', { name: /Unknown employee \(4\)/ })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Region All regions' }));
    await user.click(screen.getByRole('checkbox', { name: 'West' }));
    expect(screen.getByRole('rowheader', { name: 'Mira Vale' })).toBeVisible();
    expect(screen.queryByRole('rowheader', { name: 'Avery Stone' })).not.toBeInTheDocument();
    expect(screen.queryByRole('rowheader', { name: /Unknown employee/ })).not.toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: /-03: 0 confirmed, 1 additional pending$/ })).toBeVisible();
  });

  it('combines multiple everyone filter values and clears them without refetching', async () => {
    const user = userEvent.setup();
    render(<Widget scope={scope} />);
    await screen.findByRole('rowheader', { name: 'Avery Stone' });
    const calls = mocks.fetchEveryoneCalendar.mock.calls.length;

    await user.click(screen.getByRole('button', { name: 'Department All departments' }));
    await user.click(screen.getByRole('checkbox', { name: 'Engineering' }));
    expect(screen.queryByRole('rowheader', { name: 'Rowan Lake' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Research' }));
    expect(screen.getByRole('button', { name: 'Department 2 selected' })).toBeVisible();
    expect(screen.getByRole('rowheader', { name: 'Mira Vale' })).toBeVisible();
    expect(screen.getByRole('rowheader', { name: 'Rowan Lake' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Region All regions' }));
    expect(screen.queryByRole('checkbox', { name: 'Engineering' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'East' }));
    expect(screen.getByRole('rowheader', { name: 'Avery Stone' })).toBeVisible();
    expect(screen.getByRole('rowheader', { name: 'Rowan Lake' })).toBeVisible();
    expect(screen.queryByRole('rowheader', { name: 'Mira Vale' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Manager All managers' }));
    await user.click(screen.getByRole('checkbox', { name: 'Casey Hill' }));
    expect(screen.getByRole('rowheader', { name: 'Rowan Lake' })).toBeVisible();
    expect(screen.queryByRole('rowheader', { name: 'Avery Stone' })).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Search employees' }), 'Rowan');
    expect(screen.getByRole('rowheader', { name: 'Rowan Lake' })).toBeVisible();
    expect(screen.queryByRole('rowheader', { name: 'Avery Stone' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Region East' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Region East' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Region East' })).toHaveAttribute('aria-expanded', 'false');
    await user.click(screen.getByRole('button', { name: 'Region East' }));
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('button', { name: 'Region All regions' })).toBeVisible();
    expect(mocks.fetchEveryoneCalendar).toHaveBeenCalledTimes(calls);
  });

  it('keeps a removed directory value selected and removable after refresh', async () => {
    const user = userEvent.setup();
    mocks.fetchDirectory.mockResolvedValueOnce(employees).mockResolvedValueOnce(employees.filter((employee) => employee.region !== 'West'));
    render(<Widget scope={scope} />);
    await screen.findByRole('rowheader', { name: 'Mira Vale' });
    await user.click(screen.getByRole('button', { name: 'Region All regions' }));
    await user.click(screen.getByRole('checkbox', { name: 'West' }));
    await user.click(screen.getByRole('button', { name: 'Refresh team leave' }));
    await waitFor(() => expect(mocks.fetchDirectory).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole('button', { name: 'Region West' }));
    expect(screen.getByRole('checkbox', { name: 'West' })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'West' }));
    expect(screen.getByRole('rowheader', { name: 'Avery Stone' })).toBeVisible();
  });

  it('does not show an empty everyone calendar as available when the directory fails', async () => {
    mocks.fetchDirectory.mockRejectedValue(new Error('Directory unavailable'));
    render(<Widget scope={scope} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Directory unavailable');
    expect(screen.getByRole('alert')).toHaveTextContent('Everyone view needs the directory');
    expect(screen.queryByRole('grid', { name: /everyone leave timeline/i })).not.toBeInTheDocument();
  });

  it('does not refetch everyone when another tab changes the saved team', async () => {
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup());
    render(<Widget scope={scope} />);
    await screen.findByRole('grid', { name: /everyone leave timeline/i });
    expect(mocks.fetchEveryoneCalendar).toHaveBeenCalledTimes(1);
    const subscription = mocks.subscribeWorkspace.mock.calls[0][1] as (workspace: Workspace) => void;
    act(() => subscription(workspaceWithGroup(['3'])));
    expect(mocks.fetchEveryoneCalendar).toHaveBeenCalledTimes(1);
  });

  it('aborts an obsolete everyone request when switching to the saved team', async () => {
    let resolveEveryone: (result: CalendarResult) => void = () => undefined;
    let everyoneSignal: AbortSignal | undefined;
    mocks.fetchEveryoneCalendar.mockImplementation((_month: string, signal: AbortSignal) => {
      everyoneSignal = signal;
      return new Promise<CalendarResult>((resolve) => { resolveEveryone = resolve; });
    });
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup());
    render(<Widget scope={scope} />);
    await waitFor(() => expect(everyoneSignal).toBeDefined());
    await openTeams();
    expect(everyoneSignal?.aborted).toBe(true);
    expect(await screen.findByRole('grid', { name: /team leave timeline/i })).toBeVisible();
    resolveEveryone({ leaves: [], holidays: [], warnings: [] });
    expect(screen.getByRole('combobox', { name: 'Team' })).toHaveValue('engineering');
    expect(within(screen.getByRole('region', { name: 'Team summary' })).getByText('Confirmed away')).toBeVisible();
    expect(within(screen.getByRole('region', { name: 'Team summary' })).getByText('Additional pending')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Warning days' })).toBeVisible();
  });

  it('hides legacy teams until explicit recovery confirmation', async () => {
    const user = userEvent.setup();
    const verifiedScope = 'hbhr:company:7:user:42';
    const legacyScope = 'hbhr:user:42';
    const legacyWorkspace = workspaceWithGroup();
    mocks.inspectWorkspace.mockImplementation(async (requestedScope: string) => (
      requestedScope === verifiedScope
        ? { status: 'missing' }
        : { status: 'valid', workspace: legacyWorkspace }
    ));
    mocks.recoverLegacyWorkspace.mockResolvedValue({ status: 'recovered', workspace: legacyWorkspace });

    render(<Widget legacyScope={legacyScope} scope={verifiedScope} />);

    expect(await screen.findByRole('heading', { name: 'Previous workspace found' })).toBeVisible();
    expect(mocks.fetchEveryoneCalendar).not.toHaveBeenCalled();
    expect(screen.queryByRole('grid', { name: /team leave timeline/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /^Engineering \(2\)$/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Recover saved workspace' }));
    await openTeams();
    expect(await screen.findByRole('grid', { name: /team leave timeline/i })).toBeVisible();
    expect(mocks.recoverLegacyWorkspace).toHaveBeenCalledWith(verifiedScope, legacyScope, true);
  });

  it('starts an empty verified workspace when legacy recovery is refused', async () => {
    const user = userEvent.setup();
    const verifiedScope = 'hbhr:company:7:user:42';
    mocks.inspectWorkspace.mockImplementation(async (requestedScope: string) => (
      requestedScope === verifiedScope
        ? { status: 'missing' }
        : { status: 'valid', workspace: workspaceWithGroup() }
    ));

    render(<Widget legacyScope="hbhr:user:42" scope={verifiedScope} />);
    expect(await screen.findByRole('heading', { name: 'Previous workspace found' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Start empty workspace' }));

    await openTeams();
    expect(await screen.findByRole('heading', { name: 'No team selected' })).toBeVisible();
    expect(mocks.recoverLegacyWorkspace).not.toHaveBeenCalled();
  });

  it('reports invalid legacy data without replacing or displaying it', async () => {
    const verifiedScope = 'hbhr:company:7:user:42';
    mocks.inspectWorkspace.mockImplementation(async (requestedScope: string) => (
      requestedScope === verifiedScope ? { status: 'missing' } : { status: 'invalid' }
    ));

    render(<Widget legacyScope="hbhr:user:42" scope={verifiedScope} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('previous workspace could not be recovered');
    expect(screen.queryByRole('heading', { name: 'Previous workspace found' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /^Engineering \(2\)$/ })).not.toBeInTheDocument();
  });

  it('marks today across header, members and summary only in the current month', async () => {
    const user = userEvent.setup();
    const today = new Date().toISOString().slice(0, 10);
    setupMocks(workspaceWithGroup());
    render(<Widget scope={scope} />);
    await openTeams();
    const header = await screen.findByRole('columnheader', { name: new RegExp(`^${today}`) });
    expect(header).toHaveAttribute('aria-current', 'date');
    expect(header).toHaveClass('is-today');
    const grid = screen.getByRole('grid');
    expect(grid.querySelectorAll('.is-today')).toHaveLength(4);
    for (const cell of grid.querySelectorAll('.is-today')) {
      expect(cell.getAttribute('aria-label')).toContain(today);
    }
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await waitFor(() => expect(screen.getByRole('grid').querySelectorAll('.is-today')).toHaveLength(0));
    await user.click(screen.getByRole('button', { name: 'Today' }));
    expect(await screen.findByRole('columnheader', { name: new RegExp(`^${today}`) })).toHaveClass('is-today');
  });

  it('searches employee names only while retaining separate metadata filters', async () => {
    const user = userEvent.setup();
    render(<Widget scope={scope} />);
    await openTeams();
    await user.click(await screen.findByRole('button', { name: 'Create your first team' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create team' });
    const search = within(dialog).getByLabelText('Search employees');
    for (const term of ['Engineering', 'Jules', 'East', '1']) {
      await user.clear(search);
      await user.type(search, term);
      expect(dialog.querySelectorAll('.employee-option')).toHaveLength(0);
    }
    await user.clear(search);
    await user.type(search, '  aVeRy  ');
    expect(dialog.querySelectorAll('.employee-option')).toHaveLength(1);
    expect(within(dialog).getByRole('checkbox', { name: /Avery Stone/ })).toBeVisible();
    await user.clear(search);
    await user.selectOptions(within(dialog).getByLabelText('Department'), 'Research');
    expect(dialog.querySelectorAll('.employee-option')).toHaveLength(1);
    expect(within(dialog).getByRole('checkbox', { name: /Rowan Lake/ })).toBeVisible();
  });

  it('puts selected members above other employees and updates the divider on selection', async () => {
    const user = userEvent.setup();
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup(['3']));
    render(<Widget scope={scope} />);
    await openTeams();
    await user.click(await screen.findByRole('button', { name: 'Manage teams' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit team' });
    const order = () => Array.from(dialog.querySelectorAll('.employee-option strong')).map((node) => node.textContent);
    expect(order()).toEqual(['Rowan Lake', 'Avery Stone', 'Mira Vale']);
    expect(within(dialog).getByRole('heading', { name: 'Selected members (1)' })).toBeVisible();
    expect(within(dialog).getByRole('heading', { name: 'Other employees (2)' })).toHaveClass('employee-section-heading--divider');
    await user.click(within(dialog).getByRole('checkbox', { name: /Mira Vale/ }));
    expect(order()).toEqual(['Mira Vale', 'Rowan Lake', 'Avery Stone']);
    await user.click(within(dialog).getByRole('checkbox', { name: /Rowan Lake/ }));
    expect(order()).toEqual(['Mira Vale', 'Avery Stone', 'Rowan Lake']);
    await user.click(within(dialog).getByRole('checkbox', { name: /Mira Vale/ }));
    expect(within(dialog).queryByRole('heading', { name: /Selected members/ })).not.toBeInTheDocument();
    expect(dialog.querySelector('.employee-section-heading--divider')).toBeNull();
    expect(order()).toEqual(['Avery Stone', 'Mira Vale', 'Rowan Lake']);
  });

  it('creates a team, persists it, and requests only selected members', async () => {
    const user = userEvent.setup();
    render(<Widget scope={scope} />);

    await openTeams();
    await user.click(await screen.findByRole('button', { name: 'Create your first team' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create team' });
    await user.type(within(dialog).getByLabelText('Team name'), 'Platform');
    await user.click(within(dialog).getByRole('checkbox', { name: /Avery Stone/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Mira Vale/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save team' }));

    await waitFor(() => expect(mocks.saveWorkspace).toHaveBeenCalled());
    const saved = mocks.saveWorkspace.mock.calls.at(-1)?.[1] as Workspace;
    expect(saved.groups[0].name).toBe('Platform');
    expect(saved.groups[0].memberIds).toEqual(['1', '2']);
    expect(saved.preferences.selectedGroupId).toBe(saved.groups[0].id);
    await waitFor(() => expect(mocks.fetchCalendar).toHaveBeenCalledWith(
      expect.any(String),
      ['1', '2'],
      expect.any(AbortSignal),
      false,
    ));
  });

  it('renders approved leave by default, keeps pending disjoint, and shows threshold warnings', async () => {
    const user = userEvent.setup();
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup());
    render(<Widget scope={scope} />);

    await openTeams();
    expect(await screen.findByRole('grid', { name: /team leave timeline/i })).toBeVisible();
    expect(screen.getByLabelText(/Avery Stone, .*03: approved/)).toBeVisible();
    expect(screen.getByLabelText(/Mira Vale, .*03: available/)).toBeVisible();
    expect(screen.getByText('No days meet the current threshold.')).toBeVisible();

    await user.click(screen.getByRole('checkbox', { name: 'Show pending' }));
    expect(screen.getByLabelText(/Mira Vale, .*03: pending/)).toBeVisible();

    const threshold = screen.getByRole('spinbutton', { name: /Warn at/ });
    await user.clear(threshold);
    await user.type(threshold, '2');
    expect(await screen.findByText('2 away')).toBeVisible();
    expect(screen.getByText(/Confirmed \+ pending/)).toBeVisible();
  });

  it('lists only this month’s holiday dates chronologically and explains whole summary cells', async () => {
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup());
    mocks.fetchCalendar.mockImplementation((month: string) => Promise.resolve({
      ...resultForMonth(month),
      holidays: [
        { start: `${month}-08`, end: `${month}-09`, label: 'Two-day holiday' },
        { start: `${month}-04`, end: `${month}-04`, label: 'Founders Day' },
        { start: '1999-01-01', end: '1999-01-01', label: 'Outside month' },
      ],
    }));
    render(<Widget scope={scope} />);
    await openTeams();
    await screen.findByRole('grid', { name: /team leave timeline/i });
    const section = screen.getByRole('region', { name: /Holidays in/ });
    expect(section).toHaveTextContent('Public holidays are marked H in the calendar. They are not counted as leave.');
    const dates = Array.from(section.querySelectorAll('time'));
    expect(dates.map((date) => date.dateTime.slice(-2))).toEqual(['04', '08', '09']);
    expect(dates.every((date) => Boolean(date.textContent?.includes(date.dateTime.slice(0, 4))))).toBe(true);
    expect(within(section).queryByText('Outside month')).not.toBeInTheDocument();
    const summary = screen.getByRole('gridcell', { name: /: 1 confirmed, 1 additional pending$/ });
    expect(summary.querySelector('.timeline__tooltip')?.textContent?.split('\n').slice(1)).toEqual(['1 approved leave', '1 additional pending requests']);
    const holidaySummary = screen.getByRole('gridcell', { name: /public holiday: Founders Day/ });
    expect(holidaySummary.querySelector('.timeline__tooltip')).toHaveTextContent('H: Founders Day (public holiday, not leave)');
    expect(holidaySummary).toHaveClass('is-holiday');
    expect(holidaySummary.querySelector('.holiday-label')).not.toHaveAttribute('title');
  });

  it('shows date, leave type and status in whole-day tooltips, without member names', async () => {
    const user = userEvent.setup();
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup());
    mocks.fetchCalendar.mockImplementation((month: string) => {
      const result = resultForMonth(month);
      result.leaves[0].label = "Avery Stone (Avery)'s Holidays/Annual Leave is approved";
      result.leaves[1].label = 'Mira Vale’s Sick Leave is pending';
      return Promise.resolve(result);
    });
    render(<Widget scope={scope} />);
    await openTeams();
    const approved = await screen.findByLabelText(/Avery Stone, .*03: approved/);
    const date = new Date().toISOString().slice(0, 7) + '-03';
    expect(approved.querySelector('.timeline__tooltip')?.textContent).toBe(`${date}: Holidays/Annual Leave (approved)`);
    expect(approved.querySelector('.leave-block')).not.toHaveAttribute('title');
    await user.click(screen.getByRole('checkbox', { name: 'Show pending' }));
    expect(screen.getByLabelText(/Mira Vale, .*03: pending/).querySelector('.timeline__tooltip')?.textContent).toBe(`${date}: Sick Leave (pending)`);
  });

  it('uses the same indicator for the same type in live and remote calendars', async () => {
    const user = userEvent.setup();
    const month = new Date().toISOString().slice(0, 7);
    mocks.fetchEveryoneCalendar.mockImplementation((requestedMonth: string) => {
      const result = resultForMonth(requestedMonth);
      result.leaves[0].label = 'You are on Training';
      return Promise.resolve(result);
    });
    const remote = resultForMonth(month);
    remote.leaves[0].label = 'Avery Stone is on leave [ training ]';
    mocks.loadRemoteLink.mockResolvedValue('https://example.sharepoint.com/calendar.json');
    mocks.fetchRemoteCalendar.mockResolvedValue({
      calendar: remote,
      coverage: { start: `${month}-01`, end: `${month}-28` },
      extractedOn: '2026-01-02T03:04:05Z',
    });
    render(<Widget scope={scope} />);
    const live = await screen.findByRole('gridcell', { name: `Avery Stone, ${month}-03: approved, Training` });
    const liveStyle = live.querySelector('.leave-block')?.getAttribute('style');
    expect(live.querySelector('.leave-block')).toHaveTextContent('TR');
    await user.click(screen.getByRole('button', { name: 'Remote Calendar' }));
    const remoteCell = await screen.findByRole('gridcell', { name: `Avery Stone, ${month}-03: approved, training` });
    expect(remoteCell.querySelector('.leave-block')).toHaveTextContent('TR');
    expect(remoteCell.querySelector('.leave-block')?.getAttribute('style')).toBe(liveStyle);
  });

  it('displays admin and existing remote descriptions in month and year views', async () => {
    const user = userEvent.setup();
    const month = new Date().toISOString().slice(0, 7);
    const year = month.slice(0, 4);
    const initial = defaultWorkspace();
    initial.preferences.calendarSource = 'remote';
    mocks.loadWorkspace.mockResolvedValue(initial);
    mocks.loadRemoteLink.mockResolvedValue('https://example.sharepoint.com/calendar.json');
    const { parseRemoteCalendar } = await vi.importActual<typeof import('../src/remote')>('../src/remote');
    mocks.fetchRemoteCalendar.mockResolvedValue(parseRemoteCalendar({
      success: true,
      coverage: { start: `${year}-01-01`, end: `${year}-12-31` },
      extracted_on: '2026-01-02T03:04:05Z',
      calendar_data: [
        { type: 'leave', id: 'admin', user_id: '1', start: `${month}-03`, end: `${month}-03`, status: 'approved', only_text: 'Avery Stone is on leave [Holidays/Annual Leave]' },
        { type: 'leave', id: 'legacy', user_id: '1', start: `${month}-04`, end: `${month}-04`, status: 'approved', only_text: "Avery Stone's Training is approved" },
        { type: 'leave', id: 'pending', user_id: '2', start: `${month}-03`, end: `${month}-03`, status: 'pending', only_text: 'Mira Vale on leave [  Training  ]' },
        { type: 'leave', id: 'unknown', user_id: '99', start: `${month}-03`, end: `${month}-05`, status: 'approved', only_text: 'Another Person on leave [Study Leave]' },
        { type: 'leave', id: 'invalid', user_id: '3', start: `${month}-03`, end: `${month}-03`, status: 'approved', only_text: 'Rowan Lake on leave []' },
        { type: 'leave', id: 'blank', user_id: '3', start: `${month}-04`, end: `${month}-04`, status: 'approved', only_text: 'Rowan Lake on leave [   ]' },
        { type: 'leave', id: 'suffix', user_id: '3', start: `${month}-05`, end: `${month}-05`, status: 'approved', only_text: 'Rowan Lake on leave [Training] extra' },
      ],
    }));
    render(<Widget scope={scope} />);
    const admin = await screen.findByRole('gridcell', { name: `Avery Stone, ${month}-03: approved, Holidays/Annual Leave` });
    expect(admin.querySelector('.timeline__tooltip')).toHaveTextContent(`${month}-03: Holidays/Annual Leave (approved)`);
    expect(admin.querySelector('.leave-block')).toHaveTextContent('HA');
    const training = screen.getByRole('gridcell', { name: `Avery Stone, ${month}-04: approved, Training` });
    expect(training.querySelector('.leave-block')).toHaveTextContent('TR');
    expect(screen.getByRole('gridcell', { name: `Unknown employee (99), ${month}-03: approved, Study Leave` })).toBeVisible();
    const unknown = screen.getByRole('gridcell', { name: `Rowan Lake, ${month}-03: approved, Rowan Lake on leave []` });
    expect(unknown.querySelector('.leave-block')).toHaveTextContent('?');
    const legend = screen.getByRole('region', { name: 'Leave type legend' });
    expect(legend).toHaveTextContent('Holidays/Annual Leave');
    expect(legend).toHaveTextContent('Unknown leave type');
    expect(legend).not.toHaveTextContent('Rowan Lake');
    expect(screen.getByRole('gridcell', { name: `Rowan Lake, ${month}-04: approved, Rowan Lake on leave [ ]` })).toBeVisible();
    expect(screen.getByRole('gridcell', { name: `Rowan Lake, ${month}-05: approved, Rowan Lake on leave [Training] extra` })).toBeVisible();
    await user.click(screen.getByRole('checkbox', { name: 'Show pending' }));
    const pending = screen.getByRole('gridcell', { name: `Mira Vale, ${month}-03: pending, Training` });
    expect(pending.querySelector('.leave-block')).toHaveTextContent('TR');
    expect(pending.querySelector('.leave-block')).toHaveClass('leave-block--pending');
    expect(pending.querySelector('.leave-block')?.getAttribute('style')).toBe(training.querySelector('.leave-block')?.getAttribute('style'));
    await user.click(screen.getByRole('button', { name: 'Year' }));
    expect(screen.getByRole('img', { name: `Avery Stone, ${month}-03: Holidays/Annual Leave (approved)` })).toBeVisible();
    const yearPending = screen.getByRole('img', { name: `Mira Vale, ${month}-03: Training (pending)` });
    expect(yearPending).toHaveClass('timeline__year-bar--pending');
    expect(yearPending.style.getPropertyValue('--leave-color')).toBe(training.querySelector<HTMLElement>('.leave-block')?.style.getPropertyValue('--leave-color'));
    const longYearBar = screen.getByRole('img', { name: `Unknown employee (99), ${month}-03 to ${month}-05: Study Leave (approved)` });
    expect(longYearBar).toHaveTextContent(`${month}-03 to ${month}-05: Study Leave (approved)`);
    expect(longYearBar.textContent).toBe(longYearBar.querySelector('.timeline__tooltip')?.textContent);
    expect(screen.getByRole('region', { name: 'Leave type legend' })).toHaveTextContent('SL');
  });

  it('preserves missing member IDs after directory refresh fails', async () => {
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup(['1', 'missing-id']));
    mocks.fetchDirectory.mockRejectedValue(new Error('Directory unavailable'));

    render(<Widget scope={scope} />);

    await openTeams();
    expect(await screen.findByText(/2 saved members not found/)).toBeVisible();
    expect(screen.getByText(/Directory unavailable/)).toBeVisible();
    expect(screen.getByText(/Unknown employee \(missing-id\)/)).toBeVisible();
    expect(mocks.saveWorkspace).not.toHaveBeenCalled();
  });

  it('renames and deletes the selected team only after confirmation', async () => {
    const user = userEvent.setup();
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup());
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<Widget scope={scope} />);

    await openTeams();
    await user.click(await screen.findByRole('button', { name: 'Manage teams' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit team' });
    const nameInput = within(dialog).getByLabelText('Team name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Platform');
    await user.click(within(dialog).getByRole('button', { name: 'Save team' }));

    await waitFor(() => expect(mocks.saveWorkspace).toHaveBeenCalled());
    expect((mocks.saveWorkspace.mock.calls.at(-1)?.[1] as Workspace).groups[0].name).toBe('Platform');

    await user.click(screen.getByRole('button', { name: 'Manage teams' }));
    const editedDialog = await screen.findByRole('dialog', { name: 'Edit team' });
    await user.click(within(editedDialog).getByRole('button', { name: 'Delete team' }));
    expect(window.confirm).toHaveBeenCalledWith('Delete team "Platform"? This cannot be undone.');
    expect(screen.getByRole('dialog', { name: 'Edit team' })).toBeVisible();

    vi.mocked(window.confirm).mockReturnValue(true);
    await user.click(within(screen.getByRole('dialog', { name: 'Edit team' })).getByRole('button', { name: 'Delete team' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'No team selected' })).toBeVisible());
  });

  it('cancels obsolete month requests and keeps newest result', async () => {
    const user = userEvent.setup();
    const requests: Array<{ month: string; signal: AbortSignal; resolve: (result: CalendarResult) => void }> = [];
    mocks.fetchCalendar.mockImplementation((month: string, _ids: string[], signal: AbortSignal) =>
      new Promise<CalendarResult>((resolve) => requests.push({ month, signal, resolve })),
    );
    mocks.loadWorkspace.mockResolvedValue(workspaceWithGroup());
    render(<Widget scope={scope} />);

    await openTeams();
    await waitFor(() => expect(requests).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[0].signal.aborted).toBe(true);

    requests[0].resolve(resultForMonth(requests[0].month));
    requests[1].resolve(resultForMonth(requests[1].month));
    expect(await screen.findByRole('grid', { name: /team leave timeline/i })).toBeVisible();
    expect(screen.getByText(new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${requests[1].month}-01T00:00:00Z`)))).toBeVisible();
  });

  it('requires scope and replacement confirmation for imports', async () => {
    const user = userEvent.setup();
    mocks.parseImport.mockReturnValue({
      scope: 'hbhr:user:99',
      groups: [{ id: 'imported', name: 'Imported', memberIds: ['1', 'unknown'] }],
    });
    mocks.mergeGroups.mockReturnValue(workspaceWithGroup().groups);
    render(<Widget scope={scope} />);

    await openTeams();
    await user.click(await screen.findByRole('button', { name: 'Manage teams' }));
    await user.click(screen.getByRole('button', { name: 'Import teams' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import teams' });
    await user.click(within(dialog).getByLabelText('Team definition JSON'));
    await user.paste('{"version":1}');
    await user.click(within(dialog).getByRole('button', { name: 'Preview import' }));

    expect(await within(dialog).findByText(/not in current directory/)).toBeVisible();
    expect(within(dialog).getByText(/another workspace/)).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Import teams' })).toBeDisabled();

    await user.click(within(dialog).getByRole('checkbox', { name: /another workspace/ }));
    await user.click(within(dialog).getByLabelText(/Replace current teams/));
    expect(within(dialog).getByRole('button', { name: 'Import teams' })).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox', { name: /Replace all current teams/ }));
    expect(within(dialog).getByRole('button', { name: 'Import teams' })).toBeEnabled();
  });
});
