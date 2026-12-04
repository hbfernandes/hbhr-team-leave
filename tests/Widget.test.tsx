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

const mocks = vi.hoisted(() => ({
  exportGroups: vi.fn(),
  fetchCalendar: vi.fn(),
  fetchCalendarRange: vi.fn(),
  fetchDirectory: vi.fn(),
  fetchEveryoneCalendar: vi.fn(),
  inspectWorkspace: vi.fn(),
  loadWorkspace: vi.fn(),
  mergeGroups: vi.fn(),
  parseImport: vi.fn(),
  recoverLegacyWorkspace: vi.fn(),
  saveWorkspace: vi.fn(),
  subscribeWorkspace: vi.fn(),
}));

vi.mock('../src/adapter', () => ({
  fetchCalendar: mocks.fetchCalendar,
  fetchCalendarRange: mocks.fetchCalendarRange,
  fetchDirectory: mocks.fetchDirectory,
  fetchEveryoneCalendar: mocks.fetchEveryoneCalendar,
}));

vi.mock('../src/storage', () => ({
  exportGroups: mocks.exportGroups,
  inspectWorkspace: mocks.inspectWorkspace,
  loadWorkspace: mocks.loadWorkspace,
  mergeGroups: mocks.mergeGroups,
  parseImport: mocks.parseImport,
  recoverLegacyWorkspace: mocks.recoverLegacyWorkspace,
  saveWorkspace: mocks.saveWorkspace,
  subscribeWorkspace: mocks.subscribeWorkspace,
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

  it('opens the searchable everyone view without a team and keeps coverage watch in Teams', async () => {
    const user = userEvent.setup();
    render(<Widget scope={scope} />);
    expect(await screen.findByRole('grid', { name: /everyone leave timeline/i })).toBeVisible();
    expect(screen.queryByText('Everyone shows data visible to your account. HBHR may return incomplete data. Counts reflect the filters.')).not.toBeInTheDocument();
    expect(mocks.fetchEveryoneCalendar).toHaveBeenCalledWith(expect.any(String), expect.any(AbortSignal));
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
    expect(mocks.fetchCalendarRange).toHaveBeenLastCalledWith(`${year}-01-01`, `${year}-12-31`, ['1', '2'], expect.any(AbortSignal));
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
    await user.selectOptions(screen.getByRole('combobox', { name: 'Region' }), 'West');
    expect(screen.getByRole('rowheader', { name: 'Mira Vale' })).toBeVisible();
    expect(screen.queryByRole('rowheader', { name: 'Avery Stone' })).not.toBeInTheDocument();
    expect(screen.queryByRole('rowheader', { name: /Unknown employee/ })).not.toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: /-03: 0 confirmed, 1 additional pending$/ })).toBeVisible();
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
