import AxeBuilder from '@axe-core/playwright';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, test as base, expect, type BrowserContext, type Page, type Route } from '@playwright/test';

const test = base.extend<{ context: BrowserContext }>({
  context: async ({}, use) => {
    const userDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'hbhr-team-leave-'));
    const packagedExtensionDirectory = await preparePackagedExtension();
    const context = await chromium.launchPersistentContext(userDataDirectory, {
      args: [
        `--disable-extensions-except=${packagedExtensionDirectory}`,
        `--load-extension=${packagedExtensionDirectory}`,
      ],
      channel: 'chromium',
      headless: true,
      viewport: { width: 1280, height: 900 },
    });

    try {
      await use(context);
    } finally {
      await context.close();
      await rm(userDataDirectory, { force: true, recursive: true });
      await rm(packagedExtensionDirectory, { force: true, recursive: true });
    }
  },
});

const HOST_SELECTOR = '#hbhr-team-leave-extension';
const NAV_SELECTOR = '#hbhr-team-leave-nav';
const TEAM_LEAVE_HASH = '#hbhr-team-leave';
const TEAM_LEAVE_URL = `https://app.hbhr.io/${TEAM_LEAVE_HASH}`;
const CURRENT_MONTH = new Date().toISOString().slice(0, 7);
const HOSTILE_NAME = '<img src=x onerror="window.__hbhrXss = true">';

type CalendarMode = 'ok' | 'auth';
type ProfileMode = 'ok' | 'auth' | 'missing-company' | 'temporary' | 'pending';
type HeaderVariant = 'docs' | 'info' | 'both';

interface FixtureOptions {
  accountId?: string;
  companyId?: string;
  calendarMode?: CalendarMode;
  headerVariant?: HeaderVariant;
  hostileName?: string;
  profileMode?: ProfileMode;
  syntheticEmployees?: number;
  adminCalendarEmpty?: boolean;
  adminMode?: boolean;
}

interface FixtureController {
  adminCalendarRequests: URL[];
  calendarRequests: URL[];
  directoryRequests: URL[];
  profileRequests: URL[];
  setCalendarMode(mode: CalendarMode): void;
  setAccount(accountId: string, companyId: string): void;
  setProfileMode(mode: ProfileMode): void;
  releaseProfile(): void;
}

async function preparePackagedExtension(): Promise<string> {
  const sourceDirectory = fileURLToPath(new URL('../../dist', import.meta.url));
  const packagedExtensionDirectory = await mkdtemp(path.join(os.tmpdir(), 'hbhr-team-leave-extension-'));
  await copyFile(path.join(sourceDirectory, 'manifest.json'), path.join(packagedExtensionDirectory, 'manifest.json'));
  await copyFile(path.join(sourceDirectory, 'content.js'), path.join(packagedExtensionDirectory, 'content.js'));
  await copyFile(path.join(sourceDirectory, 'transition.js'), path.join(packagedExtensionDirectory, 'transition.js'));
  for (const name of ['remote-worker.js', 'sharepoint-access.html', 'sharepoint-access.js']) {
    await copyFile(path.join(sourceDirectory, name), path.join(packagedExtensionDirectory, name));
  }
  for (const size of [16, 32, 48, 128]) {
    await copyFile(path.join(sourceDirectory, `icon-${size}.png`), path.join(packagedExtensionDirectory, `icon-${size}.png`));
  }
  return packagedExtensionDirectory;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

function headerFixture(variant: HeaderVariant = 'both'): string {
  const docsLink = variant === 'info' ? '' : '<a id="myDocsButton" href="/docs">Documents</a>';
  const infoLink = variant === 'docs' ? '' : '<a id="myInfoButton" href="/info">Information</a>';
  return `<header id="hbhr-header">
      <nav aria-label="HBHR navigation">
        <div class="docs-wrapper">${docsLink}${infoLink}</div>
      </nav>
    </header>`;
}

function dashboardFixture(headerVariant: HeaderVariant = 'both'): string {
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>HBHR Home</title></head>
  <body data-layout-mode="light" style="background: #fff; font-family: Poppins, sans-serif; font-size: 13px;">
    ${headerFixture(headerVariant)}
    <main class="page-content">
      <div class="container-fluid">
        <div class="user-dashboard-grid">
          <h1>HBHR Home</h1>
          <section class="dashboard-custom-widgets-container">
            <section class="custom-calendar-wrapper">
              <div id="native-host-fixture">
                <div id="user-calendar">Native HBHR calendar remains unchanged.</div>
              </div>
            </section>
          </section>
        </div>
      </div>
    </main>
  </body>
</html>`;
}

function profileFixture(accountId: string, companyId: string, includeCompany = true): string {
  const snapshot = includeCompany
    ? JSON.stringify({ data: { user_id: Number(accountId), company_id: Number(companyId) } })
    : JSON.stringify({ data: { user_id: Number(accountId) } });
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Profile</title></head>
  <body>
    <form action="/user/settings/profile/work-details/update"><input type="hidden" name="id" value="${accountId}"></form>
    <form action="/user/settings/profile/personal-details/update"><input type="hidden" name="id" value="${accountId}"></form>
    <form action="/user/settings/profile/password/update"><input type="password" name="password"></form>
    <div class="user-dbs-edit-form" wire:snapshot='${snapshot}'></div>
    <input id="unrelated-id" value="999">
  </body>
</html>`;
}

function directoryFixture(hostileName?: string, headerVariant: HeaderVariant = 'both', syntheticEmployees = 0): string {
  const employees = [
    ['201', hostileName ?? 'Ada Lovelace', 'Platform', 'Grace Hopper', 'East'],
    ['202', 'Lin Turing', 'Platform', 'Grace Hopper', 'West'],
    ...Array.from({ length: syntheticEmployees }, (_, index) => [
      String(1000 + index), `Employee ${index + 1}`, 'Platform', 'Grace Hopper', 'East',
    ]),
  ];
  const rows = employees
    .map(
      ([id, name, department, manager, region]) => `<tr>
        <td><a href="/people-directory/view/${id}">${escapeHtml(name)}</a></td>
        <td>${escapeHtml(department)}</td>
        <td>${escapeHtml(manager)}</td>
        <td>${escapeHtml(region)}</td>
      </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>People directory</title></head>
  <body>
    ${headerFixture(headerVariant)}
    <main>
      <table id="user-profile">
        <thead><tr><th>Name</th><th>Department</th><th>Line Manager</th><th>Region</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </main>
  </body>
</html>`;
}

function loginFixture(): string {
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Sign in</title></head>
  <body><form action="/login"><label>Password <input type="password"></label><button type="submit">Sign in</button></form></body>
</html>`;
}

function requestDate(month: string, day: number): string {
  const date = new Date(`${month}-${String(day).padStart(2, '0')}T12:00:00Z`);
  const parts = date.toUTCString().slice(0, 16).replace(',', '').split(' ');
  return `${parts[0]} ${parts[2]} ${parts[1]} ${parts[3]}`;
}

function daysInMonth(month: string): number {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

function calendarFixture(month: string): object {
  return {
    success: true,
    calendar_data: [
        {
          type: 'leave',
          id: 'leave-201-approved',
          user_id: '201',
          start: `${month}-03`,
          end: `${month}-03`,
          status: 'approved',
          only_text: "Ada Lovelace (Ada)'s Holidays/Annual Leave is approved",
        },
        {
          type: 'leave',
          id: 'leave-202-pending',
          user_id: '202',
          start: `${month}-03`,
          end: `${month}-03`,
          status: 'pending',
          only_text: "Lin Turing's Sick Leave is pending",
        },
        {
          type: 'public-holiday',
          start: `${month}-04`,
          end: `${month}-04`,
          only_text: 'Founders Day',
        },
    ],
  };
}

async function fulfill(route: Route, body: string | object, contentType: string, status = 200): Promise<void> {
  await route.fulfill({
    body: typeof body === 'string' ? body : JSON.stringify(body),
    contentType,
    status,
  });
}

async function installFixtures(page: Page, options: FixtureOptions = {}): Promise<FixtureController> {
  let calendarMode = options.calendarMode ?? 'ok';
  const accountId = options.accountId ?? '101';
  let currentAccountId = accountId;
  let currentCompanyId = options.companyId ?? '501';
  let profileMode = options.profileMode ?? 'ok';
  let releasePendingProfile: (() => void) | null = null;
  const calendarRequests: URL[] = [];
  const adminCalendarRequests: URL[] = [];
  const directoryRequests: URL[] = [];
  const profileRequests: URL[] = [];

  await page.route('https://app.hbhr.io/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/user/settings/profile') {
      profileRequests.push(url);
      if (profileMode === 'pending') {
        await new Promise<void>((resolve) => { releasePendingProfile = resolve; });
      }
      if (profileMode === 'auth') {
        await fulfill(route, loginFixture(), 'text/html', 401);
        return;
      }
      if (profileMode === 'temporary' && profileRequests.length === 1) {
        await fulfill(route, 'Temporary profile failure', 'text/plain', 503);
        return;
      }
      await fulfill(route, profileFixture(currentAccountId, currentCompanyId, profileMode !== 'missing-company'), 'text/html');
      return;
    }
    if (url.pathname === '/home/get-calendar') {
      calendarRequests.push(url);
      if (calendarMode === 'auth') {
        await fulfill(route, JSON.stringify({ error: 'expired' }), 'application/json', 401);
        return;
      }
      const month = new Date(`${url.searchParams.get('first_day')} 12:00:00 GMT`).toISOString().slice(0, 7);
      await fulfill(route, calendarFixture(month), 'application/json');
      return;
    }

    if (url.pathname === '/admin/leave/dashboard-calendar') {
      adminCalendarRequests.push(url);
      await fulfill(route, { data: options.adminCalendarEmpty ? [] : [{
        type: 'leave', id: '1', user_id: '201', start: '2026-01-01', end: '2026-01-02',
        status: 'approved', only_text: 'Synthetic leave', html: '<b>synthetic</b>',
      }] }, 'application/json');
      return;
    }

    if (url.pathname === '/people-directory') {
      directoryRequests.push(url);
      await fulfill(route, directoryFixture(options.hostileName, options.headerVariant, options.syntheticEmployees), 'text/html');
      return;
    }

    if (url.pathname === '/login') {
      await fulfill(route, loginFixture(), 'text/html');
      return;
    }

    if (['/', '/home', '/home/', '/admin', '/admin/dashboard', '/admin/leave/dashboard'].includes(url.pathname)) {
      const admin = (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) && options.adminMode;
      const dashboard = dashboardFixture(options.headerVariant);
      await fulfill(route, admin
        ? dashboard.replace('<main class="page-content">', '<input class="admin-user-toggle" type="checkbox" checked><main class="page-content">')
          .replace('class="user-dashboard-grid"', 'class="admin-dashboard-fixture"')
        : dashboard, 'text/html');
      return;
    }

    await fulfill(route, 'Not found', 'text/plain', 404);
  });

  return {
    adminCalendarRequests,
    calendarRequests,
    directoryRequests,
    profileRequests,
    setCalendarMode(mode) {
      calendarMode = mode;
    },
    setAccount(nextAccountId, nextCompanyId) {
      currentAccountId = nextAccountId;
      currentCompanyId = nextCompanyId;
    },
    setProfileMode(mode) {
      profileMode = mode;
    },
    releaseProfile() {
      releasePendingProfile?.();
      releasePendingProfile = null;
    },
  };
}

function widget(page: Page) {
  return page.locator(HOST_SELECTOR);
}

async function expectStandaloneWidget(page: Page): Promise<void> {
  await expect(widget(page)).toHaveCount(1);
  await expect(widget(page)).toBeVisible();
  await expect.poll(() => widget(page).evaluate((element) => element.tagName)).toBe('SECTION');
  await expect.poll(() => widget(page).evaluate((element) => element.parentElement?.matches('.page-content > .container-fluid') ?? false)).toBe(true);
  await expect(page.locator('.page-content > .container-fluid > .user-dashboard-grid')).toBeHidden();
  await expect(page.locator('#user-calendar')).toBeAttached();
  await expect(page.locator('#user-calendar')).toBeHidden();
}

async function openHome(page: Page, route = '/home'): Promise<void> {
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  await expect(page.locator(NAV_SELECTOR)).toBeVisible();
  if (new URL(route, 'https://app.hbhr.io').hash !== TEAM_LEAVE_HASH) {
    await expect(widget(page)).toHaveCount(0);
    await page.locator(NAV_SELECTOR).click();
  }
  await expect(page).toHaveURL(/#hbhr-team-leave$/);
  await expectStandaloneWidget(page);
  await expect(widget(page).getByRole('heading', { name: 'Team Leave', exact: true })).toBeVisible();
}

async function createTeam(page: Page, name = 'Platform', memberPattern: RegExp = /Ada Lovelace|Lin Turing/): Promise<void> {
  const root = widget(page);
  await root.getByRole('button', { name: 'Teams', exact: true }).click();
  await root.getByRole('button', { name: 'Create your first team' }).click();
  const dialog = root.getByRole('dialog', { name: 'Create team' });
  await dialog.getByLabel('Team name').fill(name);
  const checkboxes = await dialog.getByRole('checkbox', { name: memberPattern }).all();
  for (const checkbox of checkboxes) {
    await checkbox.check();
  }
  await dialog.getByRole('button', { name: 'Save team' }).click();
  await expect(root.getByRole('grid', { name: /team leave timeline/i })).toBeVisible();
}

async function switchAccount(page: Page, fixture: FixtureController, accountId: string, companyId: string): Promise<void> {
  fixture.setAccount(accountId, companyId);
  await page.evaluate(() => { location.hash = ''; });
  await expect(widget(page)).toHaveCount(0);
  await page.locator(NAV_SELECTOR).click();
  await expectStandaloneWidget(page);
}

async function seedExtensionStorage(page: Page, values: Record<string, unknown>): Promise<void> {
  const client = await page.context().newCDPSession(page);
  const contexts: Array<{ id: number; auxData?: { type?: string } }> = [];
  client.on('Runtime.executionContextCreated', (event: { context: { id: number; auxData?: { type?: string } } }) => {
    contexts.push(event.context);
  });
  await client.send('Runtime.enable');
  await page.goto('/home', { waitUntil: 'domcontentloaded' });

  for (const context of contexts.filter((candidate) => candidate.auxData?.type === 'isolated')) {
    const expression = `(async () => {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) return false;
      await chrome.storage.local.set(${JSON.stringify(values)});
      return true;
    })()`;
    let result: { result?: { value?: unknown } };
    try {
      result = await client.send('Runtime.evaluate', {
        awaitPromise: true,
        contextId: context.id,
        expression,
        returnByValue: true,
      }) as { result?: { value?: unknown } };
    } catch (error) {
      if (error instanceof Error && /Cannot find context/.test(error.message)) continue;
      throw error;
    }
    if (result.result?.value === true) {
      await client.detach();
      return;
    }
  }

  await client.detach();
  throw new Error('Synthetic extension storage context was unavailable.');
}

function legacyWorkspaceFixture(): object {
  return {
    version: 1,
    groups: [{ id: 'legacy-platform', name: 'Legacy Platform', memberIds: ['201', '202'] }],
    preferences: { selectedGroupId: 'legacy-platform', pending: false, threshold: 3, collapsed: false },
  };
}

const headerNavigationCases = [
  ['docs', 'myDocsButton', '/docs'],
  ['info', 'myInfoButton', '/info'],
] as const;

for (const [headerVariant, nativeButtonId, nativeHref] of headerNavigationCases) {
  test(`adds Team Leave navigation after ${headerVariant} header control`, async ({ page }) => {
    await installFixtures(page, { headerVariant });
    await page.goto('/home', { waitUntil: 'domcontentloaded' });

    await expect(page.locator(NAV_SELECTOR)).toBeVisible();
    await expect(page.locator(NAV_SELECTOR)).toHaveAttribute('href', TEAM_LEAVE_URL);
    await expect(page.locator('.docs-wrapper + div #hbhr-team-leave-nav')).toHaveCount(1);
    await expect(page.locator(`#${nativeButtonId}`)).toHaveAttribute('href', nativeHref);
    await expect(widget(page)).toHaveCount(0);
  });
}

test('hides Team Leave on admin paths outside admin mode and restores it on user paths', async ({ page }) => {
  await installFixtures(page);
  await page.goto('/home', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(NAV_SELECTOR)).toBeVisible();

  for (const adminPath of ['/admin', '/admin/dashboard', '/admin/leave/dashboard']) {
    await page.evaluate((path) => {
      history.pushState(null, '', path);
      document.body.append(document.createElement('span'));
    }, adminPath);
    await expect(page.locator(NAV_SELECTOR)).toHaveCount(0);
    await expect(page.locator('#hbhr-team-leave-nav-wrapper')).toHaveCount(0);
    await page.goBack();
    await expect(page.locator(NAV_SELECTOR)).toBeVisible();
    await page.goForward();
    await expect(page.locator(NAV_SELECTOR)).toHaveCount(0);
    await page.goBack();
    await expect(page.locator(NAV_SELECTOR)).toBeVisible();
  }

  await page.goto('/admin/dashboard', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(NAV_SELECTOR)).toHaveCount(0);
  await page.goto('/people-directory', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(NAV_SELECTOR)).toBeVisible();
  await page.evaluate(() => {
    history.pushState(null, '', '/administrator');
    document.body.append(document.createElement('span'));
  });
  await expect(page.locator(NAV_SELECTOR)).toBeVisible();
});

test('keeps native header links unchanged and does not mount on hashless home', async ({ page }) => {
  const fixture = await installFixtures(page);
  await page.goto('/home', { waitUntil: 'domcontentloaded' });

  await expect(page.locator('#myDocsButton')).toHaveAttribute('href', '/docs');
  await expect(page.locator('#myInfoButton')).toHaveAttribute('href', '/info');
  await expect(page.locator(NAV_SELECTOR)).toBeVisible();
  await expect(widget(page)).toHaveCount(0);
  expect(await page.locator('script').count()).toBe(0);
  await expect.poll(() => fixture.profileRequests.length).toBe(0);
  await expect.poll(() => fixture.directoryRequests.length).toBe(0);
  await expect.poll(() => fixture.calendarRequests.length).toBe(0);

  await page.locator(NAV_SELECTOR).click();
  await expect(page).toHaveURL(TEAM_LEAVE_URL);
  await expectStandaloneWidget(page);
  await expect.poll(() => fixture.directoryRequests.length).toBeGreaterThan(0);
});

test('shows verification shell before any HR data request', async ({ page }) => {
  const fixture = await installFixtures(page, { profileMode: 'pending' });
  await page.goto(`/home${TEAM_LEAVE_HASH}`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => fixture.profileRequests.length).toBe(1);
  await expect(widget(page).getByRole('heading', { name: 'Verifying your HBHR account...' })).toBeVisible();
  expect(fixture.directoryRequests).toHaveLength(0);
  expect(fixture.calendarRequests).toHaveLength(0);

  fixture.releaseProfile();
  await expect(widget(page).getByRole('heading', { name: 'Team Leave', exact: true })).toBeVisible();
});

test('does not multiply profile requests during DOM reconciliation', async ({ page }) => {
  const fixture = await installFixtures(page);
  await openHome(page);
  await expect.poll(() => fixture.profileRequests.length).toBe(1);
  await page.evaluate(() => {
    for (let index = 0; index < 12; index += 1) {
      document.body.classList.toggle(`synthetic-${index}`);
    }
  });
  await expect.poll(() => fixture.profileRequests.length).toBe(1);
});

test('aborts verification on section exit and ignores its late response', async ({ page }) => {
  const fixture = await installFixtures(page, { profileMode: 'pending' });
  await page.goto(`/home${TEAM_LEAVE_HASH}`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => fixture.profileRequests.length).toBe(1);
  await expect(widget(page).getByRole('heading', { name: 'Verifying your HBHR account...' })).toBeVisible();

  await page.evaluate(() => { location.hash = ''; });
  await expect(widget(page)).toHaveCount(0);
  fixture.releaseProfile();
  await expect.poll(() => fixture.directoryRequests.length).toBe(0);
  await expect.poll(() => fixture.calendarRequests.length).toBe(0);
});

test('retries a temporary profile failure without loading a workspace early', async ({ page }) => {
  const fixture = await installFixtures(page, { profileMode: 'temporary' });
  await page.goto(`/home${TEAM_LEAVE_HASH}`, { waitUntil: 'domcontentloaded' });
  await expect(widget(page).getByRole('heading', { name: 'Could not verify your HBHR account' })).toBeVisible();
  expect(fixture.directoryRequests).toHaveLength(0);
  await widget(page).getByRole('button', { name: 'Retry verification' }).click();
  await expect(widget(page).getByRole('heading', { name: 'Team Leave', exact: true })).toBeVisible();
  expect(fixture.profileRequests).toHaveLength(2);
});

test('blocks saved workspaces after authentication failure', async ({ page }) => {
  const fixture = await installFixtures(page);
  await openHome(page);
  await createTeam(page, 'Before auth expiry');

  fixture.setProfileMode('auth');
  await page.evaluate(() => { location.hash = ''; });
  await expect(widget(page)).toHaveCount(0);
  await page.locator(NAV_SELECTOR).click();
  await expect(widget(page).getByRole('heading', { name: 'Sign in required' })).toBeVisible();
  await expect(widget(page).getByRole('combobox', { name: 'Team' })).toHaveCount(0);
});

test('keeps missing company identity on explicit manual fallback', async ({ page }) => {
  const fixture = await installFixtures(page, { profileMode: 'missing-company' });
  await page.goto(`/home${TEAM_LEAVE_HASH}`, { waitUntil: 'domcontentloaded' });
  await expect(widget(page).getByRole('heading', { name: 'Account verification needs help' })).toBeVisible();
  expect(fixture.directoryRequests).toHaveLength(0);
  await widget(page).getByText('Use a manual workspace label').click();
  await widget(page).getByLabel('Manual workspace label').fill('synthetic-account');
  await widget(page).getByRole('button', { name: 'Open manual workspace' }).click();
  await expect(widget(page).getByRole('heading', { name: 'Team Leave', exact: true })).toBeVisible();
  expect(fixture.profileRequests).toHaveLength(1);
});

test('persists remote links separately for manual workspaces', async ({ page, context }) => {
  await installFixtures(page, { profileMode: 'missing-company' });
  const root = widget(page);
  const link = 'https://other.sharepoint.com/sites/team/Shared%20Documents/calendar.json';
  const openManualWorkspace = async (label: string): Promise<void> => {
    await expect(root.getByRole('heading', { name: 'Account verification needs help' })).toBeVisible();
    await root.getByText('Use a manual workspace label').click();
    await root.getByLabel('Manual workspace label').fill(label);
    await root.getByRole('button', { name: 'Open manual workspace' }).click();
    await expect(root.getByRole('heading', { name: 'Team Leave', exact: true })).toBeVisible();
  };
  await page.goto(`/home${TEAM_LEAVE_HASH}`, { waitUntil: 'domcontentloaded' });
  await openManualWorkspace('first');
  await root.getByRole('button', { name: 'Remote Calendar', exact: true }).click();
  await root.getByRole('button', { name: 'Remote Calendar settings' }).click();
  await root.getByRole('textbox', { name: 'SharePoint sharing link' }).fill(link);
  await root.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(root.getByRole('alert')).toContainText('Allow SharePoint access');
  const worker = context.serviceWorkers().find((candidate) => candidate.url().endsWith('/remote-worker.js'));
  if (!worker) throw new Error('Remote worker did not start.');
  await worker.evaluate((data) => {
    Object.defineProperty(chrome.permissions, 'contains', { value: async () => true, configurable: true });
    globalThis.fetch = async () => {
      const response = new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
      Object.defineProperty(response, 'url', { value: 'https://other.sharepoint.com/file' });
      return response;
    };
  }, {
    ...calendarFixture(CURRENT_MONTH),
    coverage: { start: `${CURRENT_MONTH}-02`, end: `${CURRENT_MONTH}-10` },
    extracted_on: '2026-01-02T03:04:05Z',
  });
  await root.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(root.getByRole('button', { name: 'Remove saved link' })).toBeVisible();
  await page.reload();
  await openManualWorkspace('first');
  await expect(root.getByRole('button', { name: 'Remote Calendar', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(root.getByText('File coverage:', { exact: false })).toBeVisible();
  await page.reload();
  await openManualWorkspace('second');
  await expect(root.getByRole('button', { name: 'HBHR Calendar' })).toHaveAttribute('aria-pressed', 'true');
  await root.getByRole('button', { name: 'Remote Calendar', exact: true }).click();
  await root.getByRole('button', { name: 'Remote Calendar settings' }).click();
  await expect(root.getByRole('textbox', { name: 'SharePoint sharing link' })).toBeEnabled();
  await expect(root.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue('');
  await expect(root.getByRole('button', { name: 'Remove saved link' })).toHaveCount(0);
});

test('recovers a legacy workspace only after explicit acceptance', async ({ page }) => {
  await installFixtures(page);
  await seedExtensionStorage(page, { 'hbhr:workspace:hbhr:user:101': legacyWorkspaceFixture() });
  await page.locator(NAV_SELECTOR).click();

  await expect(widget(page).getByRole('heading', { name: 'Previous workspace found' })).toBeVisible();
  await expect(widget(page).getByRole('option', { name: 'Legacy Platform (2)', exact: true })).toHaveCount(0);
  await widget(page).getByRole('button', { name: 'Recover saved workspace' }).click();
  await widget(page).getByRole('button', { name: 'Teams', exact: true }).click();
  await expect(widget(page).getByRole('option', { name: 'Legacy Platform (2)', exact: true })).toHaveCount(1);
});

test('keeps legacy workspace separate when recovery is refused', async ({ page }) => {
  await installFixtures(page);
  await seedExtensionStorage(page, { 'hbhr:workspace:hbhr:user:101': legacyWorkspaceFixture() });
  await page.locator(NAV_SELECTOR).click();

  await expect(widget(page).getByRole('heading', { name: 'Previous workspace found' })).toBeVisible();
  await widget(page).getByRole('button', { name: 'Start empty workspace' }).click();
  await widget(page).getByRole('button', { name: 'Teams', exact: true }).click();
  await expect(widget(page).getByRole('heading', { name: 'No team selected' })).toBeVisible();
  await expect(widget(page).getByRole('option', { name: 'Legacy Platform (2)', exact: true })).toHaveCount(0);
});

test('matches native selected button state across navigation, reload and history', async ({ page }) => {
  await installFixtures(page);
  await page.goto('/home', { waitUntil: 'domcontentloaded' });
  const nav = page.locator(NAV_SELECTOR);
  await expect(nav).not.toHaveClass(/menu-button-active/);
  await expect(nav).not.toHaveAttribute('aria-current', 'page');
  await nav.click();
  await expect(nav).toHaveClass(/menu-button-active/);
  await expect(nav).toHaveAttribute('aria-current', 'page');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(nav).toHaveClass(/menu-button-active/);
  await page.evaluate(() => { location.hash = ''; });
  await expect(nav).not.toHaveClass(/menu-button-active/);
  await expect(nav).not.toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(nav).toHaveClass(/menu-button-active/);
  await page.goForward();
  await expect(nav).not.toHaveClass(/menu-button-active/);
});

test('suppresses native dashboard paints during deep-link startup', async ({ page }) => {
  await installFixtures(page);
  await page.addInitScript(() => {
    const state = window as unknown as { nativeDashboardFlashed: boolean };
    state.nativeDashboardFlashed = false;
    function inspectFrame(): void {
      const dashboard = document.querySelector('.user-dashboard-grid');
      const host = document.querySelector('#hbhr-team-leave-extension');
      if (dashboard && !host && dashboard.getClientRects().length && getComputedStyle(dashboard).visibility === 'visible') {
        state.nativeDashboardFlashed = true;
      }
      if (!host) requestAnimationFrame(inspectFrame);
    }
    requestAnimationFrame(inspectFrame);
  });
  await openHome(page, `/home${TEAM_LEAVE_HASH}`);
  expect(await page.evaluate(() => (window as unknown as { nativeDashboardFlashed: boolean }).nativeDashboardFlashed)).toBe(false);
  await expect(page.locator('html')).not.toHaveAttribute('data-hbhr-team-leave-loading', '');
  await expect(page.locator('#hbhr-header')).toBeVisible();
});

test('opens Team Leave from home without reloading the document', async ({ page }) => {
  await installFixtures(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(NAV_SELECTOR)).toBeVisible();
  await page.evaluate(() => { document.body.dataset.transitionSentinel = 'same-document'; });
  await page.locator(NAV_SELECTOR).click();
  await expectStandaloneWidget(page);
  await expect(page.locator('body')).toHaveAttribute('data-transition-sentinel', 'same-document');
});

test('startup mask fails open when HBHR dashboard cannot be mounted', async ({ page }) => {
  await installFixtures(page);
  await page.route('https://app.hbhr.io/home', route => fulfill(route,
    dashboardFixture().replace('class="user-dashboard-grid"', 'class="changed-dashboard"'), 'text/html'));
  await page.goto(`/home${TEAM_LEAVE_HASH}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.changed-dashboard')).toBeVisible({ timeout: 12000 });
  await expect(page.locator('html')).not.toHaveAttribute('data-hbhr-team-leave-loading', '');
});

test('mounts from a deep link and remains mounted after reload', async ({ page }) => {
  await installFixtures(page);
  await openHome(page, `/home${TEAM_LEAVE_HASH}`);
  await expect(page).toHaveURL(/\/home#hbhr-team-leave$/);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/home#hbhr-team-leave$/);
  await expectStandaloneWidget(page);
});

test('back link restores dashboard and browser history toggles the standalone section', async ({ page }) => {
  await installFixtures(page);
  await page.goto('/home', { waitUntil: 'domcontentloaded' });
  await expect(widget(page)).toHaveCount(0);

  await page.locator(NAV_SELECTOR).click();
  await expectStandaloneWidget(page);
  await expect(widget(page).getByRole('link', { name: 'Back to dashboard' })).toHaveCount(0);
  await page.evaluate(() => { location.hash = ''; });

  await expect(widget(page)).toHaveCount(0);
  await expect(page.locator('.page-content > .container-fluid > .user-dashboard-grid')).toBeVisible();
  await expect(page.locator('#user-calendar')).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');

  await page.locator(NAV_SELECTOR).click();
  await expectStandaloneWidget(page);
  await page.goBack();
  await expect(widget(page)).toHaveCount(0);
  await expect(page.locator('.page-content > .container-fluid > .user-dashboard-grid')).toBeVisible();

  await page.goForward();
  await expectStandaloneWidget(page);
});

test('mounts on home, not directory or login, and preserves native calendar', async ({ page }) => {
  await installFixtures(page);
  await openHome(page, '/');
  await expect(page.locator('#user-calendar')).toHaveText('Native HBHR calendar remains unchanged.');

  await page.goto('/people-directory', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(NAV_SELECTOR)).toBeVisible();
  await expect(page.locator(HOST_SELECTOR)).toHaveCount(0);
  await expect(page.locator('#myDocsButton')).toHaveAttribute('href', '/docs');
  await expect(page.locator('#myInfoButton')).toHaveAttribute('href', '/info');

  await page.locator(NAV_SELECTOR).click();
  await expect(page).toHaveURL(TEAM_LEAVE_URL);
  await expectStandaloneWidget(page);

  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await expect(page.locator(HOST_SELECTOR)).toHaveCount(0);

  await openHome(page);
});

test('opens automatically from the authenticated profile and persists groups after reload', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  await createTeam(page, 'Platform');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/#hbhr-team-leave$/);
  await widget(page).getByRole('button', { name: 'Teams', exact: true }).click();
  await expect(page.locator(HOST_SELECTOR).getByRole('combobox', { name: 'Team' })).toHaveValue(/group-/);
  await expect(page.locator(HOST_SELECTOR).getByRole('grid', { name: /team leave timeline/i })).toBeVisible();
});

test('opens the everyone overview with an unfiltered calendar and filters the roster', async ({ page }) => {
  const fixture = await installFixtures(page);
  await openHome(page);
  const root = widget(page);
  await expect(root.getByRole('button', { name: 'Everyone' })).toHaveAttribute('aria-pressed', 'true');
  await expect(root.getByRole('grid', { name: /everyone leave timeline/i })).toBeVisible();
  await expect.poll(() => fixture.calendarRequests.length).toBeGreaterThan(0);
  expect(fixture.calendarRequests.at(-1)?.searchParams.getAll('user_id[]')).toEqual([]);
  await expect(root.getByRole('rowheader', { name: 'Ada Lovelace' })).toBeVisible();
  await expect(root.getByRole('rowheader', { name: 'Lin Turing' })).toBeVisible();
  await expect(root.getByRole('heading', { name: 'Warning days' })).toHaveCount(0);
  await expect(root.getByText('Confirmed away', { exact: true })).toHaveCount(0);
  await expect(root.getByText('Additional pending', { exact: true })).toHaveCount(0);
  await expect(root.getByRole('rowheader', { name: 'Daily summary' })).toBeVisible();
  await root.getByRole('textbox', { name: 'Search employees' }).fill('Ada');
  await expect(root.getByRole('rowheader', { name: 'Ada Lovelace' })).toBeVisible();
  await expect(root.getByRole('rowheader', { name: 'Lin Turing' })).toHaveCount(0);
  await root.getByRole('textbox', { name: 'Search employees' }).clear();
  const requests = fixture.calendarRequests.length;
  await root.getByRole('button', { name: 'Region All regions' }).click();
  await root.locator('.overview-multiselect__options').click({ position: { x: 2, y: 2 } });
  await expect(root.getByRole('button', { name: 'Region All regions' })).toHaveAttribute('aria-expanded', 'true');
  await root.getByRole('checkbox', { name: 'East' }).check();
  await expect(root.getByRole('rowheader', { name: 'Lin Turing' })).toHaveCount(0);
  await root.getByRole('checkbox', { name: 'West' }).check();
  await expect(root.getByRole('button', { name: 'Region 2 selected' })).toBeVisible();
  await expect(root.getByRole('rowheader', { name: 'Lin Turing' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(root.getByRole('button', { name: 'Region 2 selected' })).toBeFocused();
  await expect(root.getByRole('button', { name: 'Region 2 selected' })).toHaveAttribute('aria-expanded', 'false');
  await root.getByRole('button', { name: 'Region 2 selected' }).click();
  await page.locator('#hbhr-header').click();
  await expect(root.getByRole('button', { name: 'Region 2 selected' })).toHaveAttribute('aria-expanded', 'false');
  await root.getByRole('button', { name: 'Region 2 selected' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(root.getByRole('button', { name: 'Region 2 selected' })).toHaveAttribute('aria-expanded', 'false');
  expect(fixture.calendarRequests).toHaveLength(requests);
});

test('requires SharePoint permission and displays a remote calendar', async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' });
  await installFixtures(page);
  await openHome(page);
  const root = widget(page);
  const link = 'https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example';
  await root.getByRole('button', { name: 'Remote Calendar', exact: true }).click();
  await root.getByRole('button', { name: 'Remote Calendar settings' }).click();
  await root.getByRole('textbox', { name: 'SharePoint sharing link' }).fill(link);
  await root.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(root.getByRole('alert')).toContainText('Allow SharePoint access, then connect again.');
  const accessPagePromise = context.waitForEvent('page');
  await root.getByRole('button', { name: 'Allow SharePoint access' }).click();
  const accessPage = await accessPagePromise;
  await expect(accessPage.getByRole('heading', { name: 'Allow SharePoint access' })).toBeVisible();
  expect(new URL(accessPage.url()).protocol).toBe('chrome-extension:');
  await accessPage.close();
  const worker = context.serviceWorkers().find((candidate) => candidate.url().endsWith('/remote-worker.js'));
  expect(worker).toBeDefined();
  if (!worker) throw new Error('Remote worker did not start.');
  await worker.evaluate((data) => {
    Object.defineProperty(chrome.permissions, 'contains', { value: async () => true, configurable: true });
    globalThis.fetch = async () => {
      const response = new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
      Object.defineProperty(response, 'url', { value: 'https://pentahocloud.sharepoint.com/file' });
      return response;
    };
  }, {
    ...calendarFixture(CURRENT_MONTH),
    coverage: { start: `${CURRENT_MONTH}-02`, end: `${CURRENT_MONTH}-10` },
    extracted_on: '2026-01-02T03:04:05Z',
  });
  await root.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(root.getByRole('button', { name: 'Remove saved link' })).toBeVisible();
  await root.getByRole('dialog', { name: 'Remote Calendar settings' }).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(root.getByText('File coverage:', { exact: false })).toBeVisible();
  const status = root.getByRole('region', { name: 'Remote calendar status' });
  const coverageStart = status.locator(`time[datetime="${CURRENT_MONTH}-02"]`);
  await expect(coverageStart).toHaveText(new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${CURRENT_MONTH}-02T00:00:00Z`)));
  const extractionTime = status.locator('time[datetime="2026-01-02T03:04:05Z"]');
  await expect(extractionTime).toHaveAttribute('datetime', '2026-01-02T03:04:05Z');
  await expect(extractionTime).toHaveText('Jan 1, 2026, 7:04 PM');
  await expect(extractionTime).not.toContainText('2026-01-02T03:04:05Z');
  const refreshLabel = root.getByText(/^Last successful refresh:/);
  const refreshed = await refreshLabel.textContent();
  expect(refreshed).not.toBe('Last successful refresh: none');
  expect(refreshed).toMatch(/^Last successful refresh: .+, \d{1,2}:\d{2} [AP]M$/);
  await root.getByRole('button', { name: 'Year', exact: true }).click();
  await root.getByRole('button', { name: 'Next year' }).click();
  await expect(refreshLabel).toHaveText(refreshed ?? '');
  await root.getByRole('button', { name: 'Month', exact: true }).click();
  await root.getByRole('button', { name: 'Today' }).click();
  await expect(root.getByRole('gridcell', { name: `Ada Lovelace, ${CURRENT_MONTH}-01: outside file coverage` })).toBeVisible();
  await expect(root.getByRole('gridcell', { name: new RegExp(`Ada Lovelace, ${CURRENT_MONTH}-03: approved`) })).toBeVisible();
  await root.getByRole('button', { name: 'HBHR Calendar' }).click();
  await root.getByRole('button', { name: 'Remote Calendar', exact: true }).click();
  await expect(root.getByText('File coverage:', { exact: false })).toBeVisible();
  await root.getByRole('button', { name: 'Remote Calendar settings' }).click();
  await expect(root.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue(link);
  await root.getByRole('dialog', { name: 'Remote Calendar settings' }).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(root.getByText('File coverage:', { exact: false })).toBeVisible();
  await page.reload();
  await expect(root.getByRole('button', { name: 'Remote Calendar', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(root.getByText('File coverage:', { exact: false })).toBeVisible();
  await root.getByRole('button', { name: 'Remote Calendar settings' }).click();
  await expect(root.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue(link);
  await root.getByRole('button', { name: 'Remove saved link' }).click();
  await expect(root.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue('');
  await page.reload();
  await expect(root.getByRole('button', { name: 'Remote Calendar', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await root.getByRole('button', { name: 'Remote Calendar settings' }).click();
  await expect(root.getByRole('textbox', { name: 'SharePoint sharing link' })).toHaveValue('');
  await root.getByRole('dialog', { name: 'Remote Calendar settings' }).getByRole('button', { name: 'Close', exact: true }).click();
  await root.getByRole('button', { name: 'HBHR Calendar' }).click();
  await page.reload();
  await expect(root.getByRole('button', { name: 'HBHR Calendar' })).toHaveAttribute('aria-pressed', 'true');
});

test('publishes the admin calendar from the verified workspace', async ({ page, context }) => {
  const fixture = await installFixtures(page);
  await page.goto('https://app.hbhr.io/admin/dashboard');
  await page.evaluate(() => {
    const dashboard = document.querySelector('.user-dashboard-grid');
    if (dashboard) dashboard.className = 'admin-dashboard-fixture';
    const toggle = document.createElement('input');
    toggle.type = 'checkbox'; toggle.className = 'admin-user-toggle'; toggle.checked = true;
    document.body.append(toggle);
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const nav = page.locator(NAV_SELECTOR);
  await expect(nav).toBeVisible();
  await expect(page.locator('#hbhr-team-leave-admin-nav')).toHaveCount(0);
  const worker = context.serviceWorkers().find((candidate) => candidate.url().endsWith('/remote-worker.js'));
  if (!worker) throw new Error('Remote worker did not start.');
  await worker.evaluate(() => {
    Object.defineProperty(chrome.permissions, 'contains', { value: async () => true, configurable: true });
    Object.defineProperty(chrome.tabs, 'create', { value: async () => ({ id: 777 }), configurable: true });
    Object.defineProperty(chrome.tabs, 'get', { value: async () => ({
      status: 'complete', url: 'https://example.sharepoint.com/sites/team/page.aspx?id=%2Fsites%2Fteam%2Fcalendar.json',
    }), configurable: true });
    Object.defineProperty(chrome.tabs, 'remove', { value: async () => undefined, configurable: true });
    Object.defineProperty(chrome.scripting, 'executeScript', { value: async (details: { args: unknown[] }) => {
      Reflect.set(globalThis, '__publisherArgs', details.args);
      return [{ result: { ok: true } }];
    }, configurable: true });
    globalThis.fetch = async () => {
      const response = new Response('<html></html>');
      Object.defineProperty(response, 'url', { value: 'https://example.sharepoint.com/:u:/s/team/synthetic' });
      return response;
    };
  });
  await nav.click();
  await expect(page).toHaveURL(/\/admin\/dashboard#hbhr-team-leave$/);
  await expect(widget(page).getByRole('heading', { name: 'Team Leave', exact: true })).toBeVisible();
  await expect(widget(page).getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.admin-dashboard-fixture')).toBeHidden();
  expect(await worker.evaluate(() => Reflect.get(globalThis, '__publisherArgs'))).toBeUndefined();
  await widget(page).getByRole('button', { name: 'Publish Calendar settings' }).click();
  const settings = widget(page).getByRole('dialog', { name: 'Publish Calendar settings' });
  await settings.getByLabel('SharePoint file link').fill('https://example.sharepoint.com/:u:/s/team/synthetic');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(settings.getByRole('status')).toHaveText('Settings saved.');
  await settings.getByLabel('Months before current date').fill('25');
  await expect(settings.getByLabel('Months before current date')).toHaveJSProperty('validity.rangeOverflow', true);
  await settings.getByLabel('Months before current date').fill('0');
  await settings.getByLabel('Months after current date').fill('24');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(settings.getByRole('status')).toHaveText('Settings saved.');
  await settings.getByRole('button', { name: 'Close', exact: true }).click();
  await widget(page).getByRole('button', { name: 'Publish Calendar settings' }).click();
  await expect(widget(page).getByRole('dialog', { name: 'Publish Calendar settings' }).getByLabel('Months after current date')).toHaveValue('24');
  await widget(page).getByRole('dialog', { name: 'Publish Calendar settings' }).getByRole('button', { name: 'Close', exact: true }).click();
  await widget(page).getByRole('button', { name: 'Publish Calendar', exact: true }).click();
  const publisher = widget(page).getByRole('dialog', { name: 'Publish Calendar' });
  await publisher.getByRole('button', { name: 'Update calendar file' }).click();
  await expect(publisher.getByRole('status')).toContainText('Calendar updated for');
  const args = await worker.evaluate(() => Reflect.get(globalThis, '__publisherArgs') as unknown[]);
  expect(args[0]).toBe('publish');
  expect(args[4]).toBe('https://example.sharepoint.com/:u:/s/team/synthetic');
  const exported = JSON.parse(String(args[1]));
  const now = new Date();
  const expectedStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const expectedEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 25, 0)).toISOString().slice(0, 10);
  expect(exported).toMatchObject({
    success: true,
    coverage: { start: expectedStart, end: expectedEnd },
    calendar_data: [{ html: '<b>synthetic</b>' }],
  });
  expect(exported.extracted_on).toMatch(/^\d{4}-\d\d-\d\dT/);
  await page.goBack();
  await expect(widget(page)).toHaveCount(0);
  await expect(page.locator('.admin-dashboard-fixture')).toBeVisible();
  await page.goForward();
  await widget(page).getByRole('button', { name: 'Publish Calendar settings' }).click();
  await expect(widget(page).getByRole('dialog', { name: 'Publish Calendar settings' }).getByLabel('SharePoint file link')).toHaveValue('https://example.sharepoint.com/:u:/s/team/synthetic');
  await widget(page).getByRole('dialog', { name: 'Publish Calendar settings' }).getByRole('button', { name: 'Close', exact: true }).click();
  await widget(page).getByRole('button', { name: 'Publish Calendar', exact: true }).click();
  const [endYear, endMonth, endDay] = expectedEnd.split('-').map(Number);
  const isPublishEnd = (value: string | null) => {
    if (value === null) return false;
    const day = new Date(value);
    return day.getFullYear() === endYear && day.getMonth() === endMonth - 1 && day.getDate() === endDay;
  };
  const reopened = widget(page).getByRole('dialog', { name: 'Publish Calendar' });
  expect(fixture.adminCalendarRequests.filter((url) => isPublishEnd(url.searchParams.get('last_day')))).toHaveLength(1);
  await worker.evaluate(() => {
    Object.defineProperty(chrome.scripting, 'executeScript', {
      value: async () => {
        Reflect.set(globalThis, '__writeStarted', true);
        return new Promise(() => undefined);
      }, configurable: true,
    });
  });
  await reopened.getByRole('button', { name: 'Update calendar file' }).click();
  await expect.poll(() => worker.evaluate(() => Reflect.get(globalThis, '__writeStarted'))).toBe(true);
  await page.evaluate(() => {
    const toggle = document.querySelector<HTMLInputElement>('.admin-user-toggle');
    if (!toggle) throw new Error('Admin toggle missing');
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await widget(page).getByRole('button', { name: 'Publish Calendar', exact: true }).click();
  await expect(widget(page).getByRole('dialog', { name: 'Publish Calendar' }).getByText('A previous update may have completed. Check the SharePoint file before retrying.')).toBeVisible();
});

test('shows the Publish button on the Team Leave page in admin mode only', async ({ page }) => {
  const fixture = await installFixtures(page, { adminMode: true });
  await page.goto(`/admin/dashboard${TEAM_LEAVE_HASH}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator(NAV_SELECTOR)).toHaveAttribute('aria-current', 'page');
  await expect(widget(page).getByRole('button', { name: 'Publish Calendar', exact: true })).toBeVisible();
  await expect(widget(page).getByRole('button', { name: 'Refresh team leave' })).toBeVisible();
  await expect(page.locator('.admin-dashboard-fixture')).toBeHidden();
  await expect.poll(() => fixture.adminCalendarRequests.length).toBeGreaterThan(0);
  await page.evaluate(() => {
    history.pushState(null, '', '/admin/leave/dashboard#hbhr-team-leave');
    document.body.append(document.createElement('span'));
  });
  await expect.poll(() => fixture.profileRequests.length).toBe(2);
  await expect(widget(page).getByRole('button', { name: 'Publish Calendar', exact: true })).toBeVisible();
  await page.evaluate(() => { location.hash = ''; });
  await expect(widget(page)).toHaveCount(0);
  await expect(page.locator('.admin-dashboard-fixture')).toBeVisible();
});

test('uses manual workspaces and blocks empty admin calendars', async ({ page, context }) => {
  await installFixtures(page, { profileMode: 'missing-company', adminCalendarEmpty: true });
  await page.goto('https://app.hbhr.io/admin/dashboard');
  await expect(page.locator(NAV_SELECTOR)).toHaveCount(0);
  const worker = context.serviceWorkers().find((candidate) => candidate.url().endsWith('/remote-worker.js'));
  if (!worker) throw new Error('Remote worker did not start.');
  await worker.evaluate(async () => {
    await chrome.storage.local.set({
      'hbhr:publish-link:hbhr:manual:shared': 'https://example.sharepoint.com/shared-file',
      'hbhr:publish-pending:hbhr%3Amanual%3Ashared:synthetic': true,
    });
    Object.defineProperty(chrome.scripting, 'executeScript', {
      value: async () => { Reflect.set(globalThis, '__unexpectedWrite', true); return []; }, configurable: true,
    });
  });
  await page.evaluate(() => {
    const toggle = document.createElement('input');
    toggle.type = 'checkbox'; toggle.className = 'admin-user-toggle'; toggle.checked = true;
    document.body.append(toggle);
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.locator(NAV_SELECTOR).click();
  const root = widget(page);
  await expect(root.getByRole('heading', { name: 'Account verification needs help' })).toBeVisible();
  await root.getByText('Use a manual workspace label').click();
  await root.getByLabel('Manual workspace label').fill('shared');
  await root.getByRole('button', { name: 'Open manual workspace' }).click();
  await root.getByRole('button', { name: 'Publish Calendar', exact: true }).click();
  const publisher = root.getByRole('dialog', { name: 'Publish Calendar' });
  await expect(publisher.getByText('A previous update may have completed. Check the SharePoint file before retrying.')).toBeVisible();
  await expect(publisher.getByRole('button', { name: 'Update calendar file' })).toBeDisabled();
  await publisher.getByRole('button', { name: 'I checked the file' }).click();
  await publisher.getByRole('button', { name: 'Update calendar file' }).click();
  await expect(publisher.getByRole('alert')).toContainText('empty');
  await publisher.getByRole('button', { name: 'Done', exact: true }).click();
  await root.getByRole('button', { name: 'Publish Calendar settings' }).click();
  await expect(root.getByRole('dialog', { name: 'Publish Calendar settings' }).getByLabel('SharePoint file link')).toHaveValue('https://example.sharepoint.com/shared-file');
  expect(await worker.evaluate(() => Reflect.get(globalThis, '__unexpectedWrite'))).toBeUndefined();
});

test('blocks unapproved extension network requests before they reach the host', async ({ page, context }) => {
  await installFixtures(page);
  await openHome(page);
  const root = widget(page);
  await root.getByRole('button', { name: 'Remote Calendar', exact: true }).click();
  await root.getByRole('button', { name: 'Remote Calendar settings' }).click();
  await root.getByRole('textbox', { name: 'SharePoint sharing link' }).fill('https://pentahocloud.sharepoint.com/:u:/s/team/file?e=example');
  await root.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(root.getByRole('alert')).toContainText('Allow SharePoint access');
  const worker = context.serviceWorkers().find((candidate) => candidate.url().endsWith('/remote-worker.js'));
  if (!worker) throw new Error('Remote worker did not start.');
  await worker.evaluate('protectRedirects()');

  const matchedRuleIds = await worker.evaluate(async () => {
    const urls = [
      'https://pentahocloud.sharepoint.com/file',
      'https://other.sharepoint.com/file',
      'https://other.sharepoint.com.evil.example/file',
      'http://other.sharepoint.com/file',
      'https://other.sharepoint.com:8443/file',
    ];
    return Promise.all(urls.map(async (url) => {
      const result = await chrome.declarativeNetRequest.testMatchOutcome({
        url,
        initiator: `chrome-extension://${chrome.runtime.id}`,
        type: 'xmlhttprequest',
      });
      return result.matchedRules.map((rule) => rule.ruleId);
    }));
  });
  expect(matchedRuleIds).toEqual([[2], [2], [1], [1], [1]]);

  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    response.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end('synthetic');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Local test server has no port.');
    const blocked = await worker.evaluate(async (port) => {
      try {
        await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(3000) });
        return false;
      } catch {
        return true;
      }
    }, address.port);
    expect(blocked).toBe(true);
    expect(requests).toBe(0);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('requests SharePoint access only from the access page button', async ({ page, context }) => {
  await installFixtures(page);
  await openHome(page);
  const root = widget(page);
  await root.getByRole('button', { name: 'Remote Calendar settings' }).click();
  const accessPagePromise = context.waitForEvent('page');
  await root.getByRole('button', { name: 'Allow SharePoint access' }).click();
  const accessPage = await accessPagePromise;
  await accessPage.waitForLoadState();
  await accessPage.evaluate(() => {
    Object.defineProperty(chrome.permissions, 'request', {
      value: async (permission: chrome.permissions.Permissions) => {
        document.body.dataset.requestedOrigins = JSON.stringify(permission.origins);
        return true;
      },
      configurable: true,
    });
  });
  expect(await accessPage.locator('body').getAttribute('data-requested-origins')).toBeNull();
  await accessPage.getByRole('button', { name: 'Allow SharePoint access' }).click();
  await expect(accessPage.locator('body')).toHaveAttribute('data-requested-origins', '["https://*.sharepoint.com/*"]');
  await expect(accessPage.getByRole('status')).toContainText('Access granted');
});

test('opens remote settings without switching away from live data', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  const root = widget(page);
  const settings = root.getByRole('button', { name: 'Remote Calendar settings' });
  await settings.click();
  const dialog = root.getByRole('dialog', { name: 'Remote Calendar settings' });
  await expect(dialog.getByRole('textbox', { name: 'SharePoint sharing link' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Connect and use Remote Calendar' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(settings).toBeFocused();
  await expect(root.getByRole('button', { name: 'HBHR Calendar' })).toHaveAttribute('aria-pressed', 'true');
});

test('navigates the period views and keeps the year drill-down in Teams', async ({ page }) => {
  const fixture = await installFixtures(page);
  await openHome(page);
  const root = widget(page);
  await expect(root.getByRole('grid', { name: /everyone leave timeline/i })).toBeVisible();
  await root.getByRole('button', { name: '3 months', exact: true }).click();
  await expect(root.locator('.timeline__month-group')).toHaveCount(3);
  const shell = root.getByRole('region', { name: 'Leave timeline scroll area' });
  expect(await shell.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await shell.evaluate((element) => { element.scrollLeft = 300; });
  const sticky = await root.locator('.timeline__row--header .timeline__name').evaluate((element) => {
    const shellElement = element.closest('.timeline-shell');
    if (!shellElement) throw new Error('Timeline shell is unavailable.');
    return Math.abs(element.getBoundingClientRect().left - shellElement.getBoundingClientRect().left);
  });
  expect(sticky).toBeLessThan(3);
  await root.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(root.getByRole('grid', { name: /everyone leave timeline/i })).toBeVisible();
  await createTeam(page);
  const previousRequests = fixture.calendarRequests.length;
  await root.getByRole('button', { name: 'Year', exact: true }).click();
  await expect(root.getByRole('button', { name: /Show January/ })).toBeVisible();
  await expect.poll(() => fixture.calendarRequests.length).toBe(previousRequests + 12);
  expect(fixture.calendarRequests.slice(previousRequests).every((url) =>
    url.searchParams.getAll('user_id[]').join() === '201,202')).toBe(true);
  const year = CURRENT_MONTH.slice(0, 4);
  const januaryHeader = root.getByRole('button', { name: `Show January ${year}` }).locator('..');
  await expect(januaryHeader).not.toHaveAttribute('title');
  await expect(januaryHeader.locator('span:not(.sr-only)')).toHaveCount(0);
  const januaryLeave = root.getByRole('img', { name: `Ada Lovelace, ${year}-01-03: Holidays/Annual Leave (approved)` });
  await expect(januaryLeave).toBeVisible();
  const geometry = await januaryLeave.evaluate((element) => {
    const header = element.closest('.timeline')?.querySelector('.timeline__year-month');
    if (!header) throw new Error('Year month header is unavailable.');
    return {
      offset: element.getBoundingClientRect().left - header.getBoundingClientRect().left,
      width: element.getBoundingClientRect().width,
    };
  });
  expect(geometry.offset).toBeCloseTo(20, 0);
  expect(geometry.width).toBeCloseTo(10, 0);
  await januaryLeave.hover();
  await expect(januaryLeave.locator('.timeline__tooltip')).toBeVisible();
  await expect(januaryLeave.locator('.timeline__tooltip')).toHaveText(`${year}-01-03: Holidays/Annual Leave (approved)`);
  await januaryLeave.focus();
  await page.keyboard.press('Tab');
  const februaryLeave = root.getByRole('img', { name: `Ada Lovelace, ${year}-02-03: Holidays/Annual Leave (approved)` });
  await expect(februaryLeave).toBeFocused();
  await expect(februaryLeave.locator('.timeline__tooltip')).toBeVisible();
  await expect(februaryLeave.locator('..')).toHaveCSS('z-index', '3');
  async function expectNameAboveTrack(): Promise<void> {
    const layering = await root.getByRole('rowheader', { name: 'Ada Lovelace' }).evaluate((name) => {
      const track = name.parentElement?.querySelector('.timeline__year-track');
      const shadow = name.getRootNode();
      if (!track || !(shadow instanceof ShadowRoot)) throw new Error('Year timeline is unavailable.');
      const nameRect = name.getBoundingClientRect();
      const trackRect = track.getBoundingClientRect();
      const x = nameRect.right - 10;
      const y = (nameRect.top + nameRect.bottom) / 2;
      const topmost = shadow.elementFromPoint(x, y);
      return {
        overlaps: trackRect.left < x && trackRect.right > x,
        nameOnTop: topmost !== null && name.contains(topmost),
      };
    });
    expect(layering).toEqual({ overlaps: true, nameOnTop: true });
  }
  await shell.evaluate((element) => { element.scrollLeft = 150; });
  await expectNameAboveTrack();
  await expect.poll(() => februaryLeave.evaluate((element) => {
    const tooltip = element.querySelector('.timeline__tooltip');
    if (!tooltip) throw new Error('Year tooltip is unavailable.');
    return tooltip.getBoundingClientRect().left - element.getBoundingClientRect().left;
  })).toBeCloseTo(0, 0);
  const tooltipLeft = await februaryLeave.locator('.timeline__tooltip').evaluate((element) => element.getBoundingClientRect().left);
  await shell.evaluate((element) => { element.scrollLeft += 30; });
  await expect.poll(() => februaryLeave.locator('.timeline__tooltip').evaluate((element) => element.getBoundingClientRect().left))
    .toBeCloseTo(tooltipLeft - 30, 0);
  await februaryLeave.evaluate((element) => {
    if (!(element instanceof HTMLElement)) throw new Error('Year leave bar is unavailable.');
    element.blur();
  });
  const juneLeave = root.getByRole('img', { name: `Ada Lovelace, ${year}-06-03: Holidays/Annual Leave (approved)` });
  await juneLeave.evaluate((element) => {
    const scrollArea = element.closest('.timeline-shell');
    if (!scrollArea) throw new Error('Timeline shell is unavailable.');
    scrollArea.scrollLeft += element.getBoundingClientRect().right - scrollArea.getBoundingClientRect().right + 12;
  });
  await juneLeave.hover();
  await expect(juneLeave.locator('..')).toHaveCSS('z-index', '3');
  await expectNameAboveTrack();
  const tooltipBounds = await juneLeave.evaluate((element) => {
    const tooltip = element.querySelector('.timeline__tooltip');
    const scrollArea = element.closest('.timeline-shell');
    const name = element.closest('.timeline__row')?.querySelector('.timeline__name');
    if (!tooltip || !scrollArea || !name) throw new Error('Year tooltip layout is unavailable.');
    return {
      left: tooltip.getBoundingClientRect().left,
      right: tooltip.getBoundingClientRect().right,
      visibleLeft: name.getBoundingClientRect().right,
      visibleRight: scrollArea.getBoundingClientRect().right,
    };
  });
  expect(tooltipBounds.left).toBeGreaterThanOrEqual(tooltipBounds.visibleLeft);
  expect(tooltipBounds.right).toBeLessThanOrEqual(tooltipBounds.visibleRight);
  expect((await new AxeBuilder({ page }).exclude('#native-host-fixture').analyze()).violations).toEqual([]);
  await root.getByRole('button', { name: `Show January ${year}` }).click();
  await expect(root.getByRole('grid', { name: `January ${year} team leave timeline` })).toBeVisible();
});

test('shows generated type indicators and status patterns in daily and year views', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  const root = widget(page);
  const approved = root.getByRole('gridcell', { name: `Ada Lovelace, ${CURRENT_MONTH}-03: approved, Holidays/Annual Leave` }).locator('.leave-block');
  await expect(approved).toHaveText('HA');
  await expect(approved).toHaveCSS('background-image', 'none');
  const color = await approved.evaluate((element) => element.style.getPropertyValue('--leave-color'));
  const legend = root.getByRole('region', { name: 'Leave type legend' });
  await expect(legend).toContainText('Holidays/Annual Leave');
  await expect(legend).not.toContainText('Sick Leave');
  await expect(legend).not.toContainText('Leave types');
  await expect(legend).not.toContainText('Solid: approved. Striped: pending.');
  await root.getByRole('checkbox', { name: 'Show pending' }).check();
  const pending = root.getByRole('gridcell', { name: `Lin Turing, ${CURRENT_MONTH}-03: pending, Sick Leave` }).locator('.leave-block');
  await expect(pending).toHaveText('SL');
  expect(await pending.evaluate((element) => getComputedStyle(element).backgroundImage)).toContain('repeating-linear-gradient');
  await expect(legend).toContainText('Sick Leave');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const region = await legend.boundingBox();
    const list = await legend.locator('ul').boundingBox();
    expect(region).not.toBeNull();
    expect(list).not.toBeNull();
    expect(Math.abs((region!.x + region!.width / 2) - (list!.x + list!.width / 2))).toBeLessThan(1);
  }
  await root.getByRole('button', { name: 'Year', exact: true }).click();
  const yearBar = root.getByRole('img', { name: `Ada Lovelace, ${CURRENT_MONTH}-03: Holidays/Annual Leave (approved)` });
  expect(await yearBar.evaluate((element) => element.style.getPropertyValue('--leave-color'))).toBe(color);
  await page.evaluate(() => document.body.setAttribute('data-layout-mode', 'dark'));
  await expect(page.locator(HOST_SELECTOR)).toHaveAttribute('data-theme', 'dark');
  expect(await yearBar.evaluate((element) => element.style.getPropertyValue('--leave-color'))).toBe(color);
});

test('shows consistent daily tooltips in each period and both modes', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  const root = widget(page);
  const holidayHeader = root.getByRole('columnheader', { name: `${CURRENT_MONTH}-04, holiday: Founders Day` });
  await holidayHeader.hover();
  await expect(holidayHeader.locator('.timeline__tooltip')).toBeVisible();
  await expect(holidayHeader.locator('.timeline__tooltip')).toContainText('Public holiday: Founders Day');
  await holidayHeader.focus();
  await page.keyboard.press('Tab');
  const leave = root.getByRole('gridcell', { name: `Ada Lovelace, ${CURRENT_MONTH}-03: approved, Holidays/Annual Leave` });
  await expect(leave).toBeFocused();
  await expect(leave.locator('.timeline__tooltip')).toBeVisible();
  await expect(leave.locator('.timeline__tooltip')).toHaveText(`${CURRENT_MONTH}-03: Holidays/Annual Leave (approved)`);

  const summary = root.getByRole('gridcell', { name: `${CURRENT_MONTH}-03: 1 confirmed, 1 additional pending` });
  await summary.focus();
  await page.keyboard.press('Tab');
  const holidaySummary = root.getByRole('gridcell', { name: `${CURRENT_MONTH}-04: 0 confirmed, 0 additional pending, public holiday: Founders Day` });
  await expect(holidaySummary).toBeFocused();
  await expect(holidaySummary.locator('.timeline__tooltip')).toBeVisible();
  await expect(holidaySummary.locator('.timeline__tooltip')).toContainText('H: Founders Day (public holiday, not leave)');
  await expect(summary.locator('.timeline__tooltip')).toContainText('1 additional pending requests');
  expect((await new AxeBuilder({ page }).exclude('#native-host-fixture').analyze()).violations).toEqual([]);

  const search = root.getByRole('textbox', { name: 'Search employees' });
  await search.fill('No matching employee');
  const emptySummary = root.getByRole('gridcell', { name: `${CURRENT_MONTH}-04: 0 confirmed, 0 additional pending, public holiday: Founders Day` });
  await emptySummary.hover();
  const verticalBounds = await emptySummary.evaluate((element) => {
    const tooltip = element.querySelector('.timeline__tooltip');
    const shell = element.closest('.timeline-shell');
    if (!tooltip || !shell) throw new Error('Timeline tooltip is unavailable.');
    return {
      top: tooltip.getBoundingClientRect().top,
      bottom: tooltip.getBoundingClientRect().bottom,
      shellTop: shell.getBoundingClientRect().top,
      shellBottom: shell.getBoundingClientRect().bottom,
    };
  });
  expect(verticalBounds.bottom - verticalBounds.top).toBeLessThanOrEqual(verticalBounds.shellBottom - verticalBounds.shellTop);
  expect(verticalBounds.top).toBeGreaterThanOrEqual(verticalBounds.shellTop);
  expect(verticalBounds.bottom).toBeLessThanOrEqual(verticalBounds.shellBottom);
  await search.clear();
  await createTeam(page);
  await root.getByRole('button', { name: 'Year', exact: true }).click();
  const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${CURRENT_MONTH}-01T12:00:00Z`));
  await root.getByRole('button', { name: `Show ${monthLabel}` }).click();
  await root.getByRole('button', { name: 'Week', exact: true }).click();
  const firstWeekday = new Date(`${CURRENT_MONTH}-01T12:00:00Z`).getUTCDay();
  if (firstWeekday === 0 || firstWeekday === 6) {
    await root.getByRole('button', { name: 'Next week' }).click();
  }
  for (const period of ['Week', '3 months']) {
    await root.getByRole('button', { name: period, exact: true }).click();
    const teamLeave = root.getByRole('gridcell', { name: `Ada Lovelace, ${CURRENT_MONTH}-03: approved, Holidays/Annual Leave` });
    await expect(teamLeave).toBeVisible();
    await teamLeave.hover();
    await expect(teamLeave.locator('.timeline__tooltip')).toBeVisible();
    await expect(teamLeave.locator('.timeline__tooltip')).toHaveText(`${CURRENT_MONTH}-03: Holidays/Annual Leave (approved)`);
    const teamSummary = root.getByRole('gridcell', { name: `${CURRENT_MONTH}-03: 1 confirmed, 1 additional pending` });
    await teamSummary.hover();
    await expect(teamSummary.locator('.timeline__tooltip')).toBeVisible();
    await expect(teamSummary.locator('.timeline__tooltip')).toContainText('1 additional pending requests');
  }
  expect((await new AxeBuilder({ page }).exclude('#native-host-fixture').analyze()).violations).toEqual([]);
});

test('keeps long holiday tooltips visible outside a short timeline', async ({ page }) => {
  await installFixtures(page);
  await page.route('https://app.hbhr.io/home/get-calendar*', async (route) => {
    await fulfill(route, {
      success: true,
      calendar_data: Array.from({ length: 10 }, (_, index) => ({
        type: 'public-holiday',
        start: `${CURRENT_MONTH}-04`,
        end: `${CURRENT_MONTH}-04`,
        only_text: `Synthetic holiday with a long description ${index + 1}`,
      })),
    }, 'application/json');
  });
  await openHome(page);
  const root = widget(page);
  await root.getByRole('textbox', { name: 'Search employees' }).fill('No matching employee');
  const summary = root.getByRole('gridcell', { name: new RegExp(`^${CURRENT_MONTH}-04: 0 confirmed, 0 additional pending, public holiday:`) });
  await summary.hover();
  const visibility = await summary.evaluate((element) => {
    const tooltip = element.querySelector<HTMLElement>('.timeline__tooltip');
    const shell = element.closest('.timeline-shell');
    const shadow = element.getRootNode();
    if (!tooltip || !shell || !(shadow instanceof ShadowRoot)) throw new Error('Timeline tooltip is unavailable.');
    const tooltipRect = tooltip.getBoundingClientRect();
    const shellRect = shell.getBoundingClientRect();
    tooltip.style.pointerEvents = 'auto';
    try {
      const topmost = shadow.elementFromPoint(tooltipRect.left + 5, shellRect.top - 5);
      return {
        extendsAboveShell: tooltipRect.top < shellRect.top - 5,
        visibleAboveShell: topmost !== null && tooltip.contains(topmost),
        withinViewport: tooltipRect.top >= 0 && tooltipRect.bottom <= window.innerHeight,
      };
    } finally {
      tooltip.style.pointerEvents = '';
    }
  });
  expect(visibility).toEqual({ extendsAboveShell: true, visibleAboveShell: true, withinViewport: true });
});

test('keeps the year timeline sparse for a larger roster', async ({ page }) => {
  await installFixtures(page, { syntheticEmployees: 500 });
  await openHome(page);
  const root = widget(page);
  await expect(root.getByRole('rowheader', { name: 'Employee 500' })).toBeVisible();
  await root.getByRole('button', { name: 'Year', exact: true }).click();
  await expect(root.getByRole('gridcell', { name: /Employee 500, .* leave periods/ })).toBeAttached();
  const timeline = root.getByRole('grid', { name: /everyone leave timeline/i });
  expect(await timeline.getByRole('gridcell').count()).toBe(502);
  expect(await timeline.locator('*').count()).toBeLessThan(4000);
});

test('creates real groups, requests selected members, and persists them after reload', async ({ page }) => {
  const fixture = await installFixtures(page);
  await openHome(page);
  await createTeam(page, 'Platform');

  const teamSelect = widget(page).getByRole('combobox', { name: 'Team' });
  const selectedTeamId = await teamSelect.inputValue();
  expect(selectedTeamId).not.toBe('');
  await expect(teamSelect).toContainText('Platform (2)');
  await expect.poll(() => fixture.calendarRequests.length).toBeGreaterThan(0);

  const calendarRequest = fixture.calendarRequests.at(-1);
  expect(calendarRequest?.searchParams.getAll('user_id[]')).toEqual(['201', '202']);
  expect(calendarRequest?.searchParams.get('first_day')).toBe(requestDate(CURRENT_MONTH, 1));
  expect(calendarRequest?.searchParams.get('last_day')).toBe(requestDate(CURRENT_MONTH, daysInMonth(CURRENT_MONTH)));

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/#hbhr-team-leave$/);
  await widget(page).getByRole('button', { name: 'Teams', exact: true }).click();
  await expect(widget(page).getByRole('combobox', { name: 'Team' })).toHaveValue(selectedTeamId);
  await expect(widget(page).getByRole('combobox', { name: 'Team' })).toContainText('Platform (2)');
  await expect(widget(page).getByRole('grid', { name: /team leave timeline/i })).toBeVisible();
});

test('renders monthly leave counts, keeps pending disjoint, and shows warnings', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  await createTeam(page);

  const root = widget(page);
  await expect(root.getByLabel(new RegExp(`Ada Lovelace, ${CURRENT_MONTH}-03: approved`))).toBeVisible();
  await expect(root.getByLabel(new RegExp(`Lin Turing, ${CURRENT_MONTH}-${String(daysInMonth(CURRENT_MONTH)).padStart(2, '0')}: available`))).toBeVisible();
  await expect(root.getByText('Founders Day', { exact: true })).toBeVisible();
  const holidays = root.getByRole('region', { name: /Holidays in/ });
  await expect(holidays.locator('time')).toHaveAttribute('datetime', `${CURRENT_MONTH}-04`);
  const summaryCell = root.getByRole('gridcell', { name: `${CURRENT_MONTH}-03: 1 confirmed, 1 additional pending`, exact: true });
  await summaryCell.hover();
  await expect(summaryCell.locator('.timeline__tooltip')).toBeVisible();
  await expect(summaryCell.locator('.timeline__tooltip')).toContainText('1 approved leave');
  await expect(summaryCell.locator('.timeline__tooltip')).toContainText('1 additional pending requests');
  await expect(summaryCell).toHaveCSS('cursor', 'help');
  const approvedCell = root.getByLabel(`Ada Lovelace, ${CURRENT_MONTH}-03: approved, Holidays/Annual Leave`, { exact: true });
  await approvedCell.hover();
  await expect(approvedCell).toHaveCSS('cursor', 'help');
  await expect(approvedCell.locator('.timeline__tooltip')).toHaveText(`${CURRENT_MONTH}-03: Holidays/Annual Leave (approved)`);
  await expect(approvedCell.locator('.leave-block')).toHaveCSS('cursor', 'help');
  await expect(root.getByRole('gridcell', { name: /public holiday: Founders Day/ }).locator('.timeline__tooltip')).toContainText('H: Founders Day (public holiday, not leave)');
  for (const selector of ['.timeline__day-header', '.timeline__cell', '.timeline__summary-cell']) {
    const weekend = root.locator(`${selector}.is-weekend`).first();
    const holiday = root.locator(`${selector}.is-holiday`).first();
    const weekendBackground = await weekend.evaluate((element) => getComputedStyle(element).backgroundColor);
    await expect(holiday).toHaveCSS('background-color', weekendBackground);
  }
  await expect(root.locator('.summary-strip > div').nth(0)).toContainText('1');
  await expect(root.locator('.summary-strip > div').nth(1)).toContainText('1');
  await expect(root.getByText('No days meet the current threshold.')).toBeVisible();

  await root.getByRole('checkbox', { name: 'Show pending' }).check();
  await expect(root.getByLabel(new RegExp(`Lin Turing, ${CURRENT_MONTH}-03: pending`))).toBeVisible();
  const pendingCell = root.getByLabel(`Lin Turing, ${CURRENT_MONTH}-03: pending, Sick Leave`, { exact: true });
  await pendingCell.hover();
  await expect(pendingCell).toHaveCSS('cursor', 'help');
  await expect(pendingCell.locator('.timeline__tooltip')).toHaveText(`${CURRENT_MONTH}-03: Sick Leave (pending)`);
  await expect(pendingCell.locator('.leave-block')).toHaveCSS('cursor', 'help');

  const threshold = root.getByRole('spinbutton', { name: 'Warn at' });
  await threshold.fill('2');
  await expect(root.getByText('2 away')).toBeVisible();
  await expect(root.getByText('Confirmed + pending')).toBeVisible();
});

test('keeps last successful calendar visible when auth expires', async ({ page }) => {
  const fixture = await installFixtures(page);
  await openHome(page);
  await createTeam(page);
  const root = widget(page);
  const approvedCell = root.getByLabel(new RegExp(`Ada Lovelace, ${CURRENT_MONTH}-03: approved`));
  await expect(approvedCell).toBeVisible();

  fixture.setCalendarMode('auth');
  await root.getByRole('button', { name: 'Refresh team leave' }).click();
  await expect(root.getByRole('alert')).toContainText('Log into HBHR, then refresh.');
  await expect(root.getByRole('alert')).toContainText('Showing the last successful result.');
  await expect(approvedCell).toBeVisible();
});

test('remounts once after dashboard replacement and isolates company and account scopes', async ({ page }) => {
  const fixture = await installFixtures(page, { companyId: '501' });
  await openHome(page);
  await createTeam(page, 'Account 101');

  await page.evaluate(() => {
    const dashboard = document.querySelector('.user-dashboard-grid');
    if (!dashboard) {
      throw new Error('Synthetic dashboard missing.');
    }
    const replacement = document.createElement('div');
    replacement.className = 'user-dashboard-grid';
    replacement.innerHTML = '<section class="dashboard-custom-widgets-container"><section class="custom-calendar-wrapper"><div id="user-calendar">Replacement native calendar.</div></section></section>';
    dashboard.replaceWith(replacement);
  });
  await expectStandaloneWidget(page);
  await widget(page).getByRole('button', { name: 'Teams', exact: true }).click();
  await expect(widget(page).getByRole('grid', { name: /team leave timeline/i })).toBeVisible();
  await expect(page.locator('#user-calendar')).toHaveText('Replacement native calendar.');

  await switchAccount(page, fixture, '202', '501');
  await widget(page).getByRole('button', { name: 'Teams', exact: true }).click();
  await expect(widget(page).getByRole('heading', { name: 'No team selected' })).toBeVisible();
  await expect(widget(page).getByRole('combobox', { name: 'Team' })).toHaveValue('');
  await expect(widget(page).getByRole('option', { name: 'Account 101 (2)' })).toHaveCount(0);
  await expectStandaloneWidget(page);

  await switchAccount(page, fixture, '101', '502');
  await widget(page).getByRole('button', { name: 'Teams', exact: true }).click();
  await expect(widget(page).getByRole('heading', { name: 'No team selected' })).toBeVisible();

  await switchAccount(page, fixture, '101', '501');
  await widget(page).getByRole('button', { name: 'Teams', exact: true }).click();
  await expect(widget(page).getByRole('grid', { name: /team leave timeline/i })).toBeVisible();
  await expect(widget(page).getByRole('combobox', { name: 'Team' })).toContainText('Account 101 (2)');
  await expectStandaloneWidget(page);
});

test('matches the white native page background only while Team Leave is open in light mode', async ({ page }) => {
  await installFixtures(page);
  await page.goto('/home');
  await page.evaluate(() => {
    const content = document.querySelector('.page-content');
    if (!content) throw new Error('Page content is unavailable.');
    const main = document.createElement('div');
    main.className = 'main-content';
    content.before(main);
    main.append(content);
    const style = document.createElement('style');
    style.textContent = '.main-content, .page-content { background-color: rgb(251, 250, 249) !important; }';
    document.head.append(style);
  });
  const main = page.locator('.main-content');
  const content = page.locator('.page-content');
  await expect(content).toHaveCSS('background-color', 'rgb(251, 250, 249)');
  await page.locator(NAV_SELECTOR).click();
  await expectStandaloneWidget(page);
  await expect(main).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(content).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.evaluate(() => document.body.setAttribute('data-layout-mode', 'dark'));
  await expect(content).toHaveCSS('background-color', 'rgb(251, 250, 249)');
  await page.evaluate(() => document.body.setAttribute('data-layout-mode', 'light'));
  await expect(content).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.goBack();
  await expect(widget(page)).toHaveCount(0);
  await expect(main).toHaveCSS('background-color', 'rgb(251, 250, 249)');
  await expect(content).toHaveCSS('background-color', 'rgb(251, 250, 249)');
});

test('supports dark theme and horizontal timeline scrolling on narrow screens', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  await createTeam(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.body.setAttribute('data-layout-mode', 'dark'));

  await expect(page.locator(HOST_SELECTOR)).toHaveAttribute('data-theme', 'dark');
  const timeline = widget(page).locator('.timeline-shell');
  await expect(timeline).toBeVisible();
  expect(await timeline.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
});

test('renders hostile directory text as text', async ({ page }) => {
  await installFixtures(page, { hostileName: HOSTILE_NAME });
  await openHome(page);
  await createTeam(page, 'Safety', /<img/);

  await expect(widget(page).locator('.timeline__name').getByText(HOSTILE_NAME, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => Boolean((window as unknown as { __hbhrXss?: boolean }).__hbhrXss))).toBe(false);
  await expect(page.locator('img')).toHaveCount(0);
});

test('uses sibling-page typography, navy actions and compact native spacing', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  const root = widget(page);
  await root.getByRole('button', { name: 'Teams', exact: true }).click();
  expect(await root.evaluate(e => getComputedStyle(e).fontFamily)).toBe('Poppins, sans-serif');
  expect(await root.evaluate(e => getComputedStyle(e).fontSize)).toBe('13px');
  const title = root.getByRole('heading', { name: 'Team Leave', exact: true });
  expect(await title.evaluate(e => getComputedStyle(e).fontSize)).toBe('24px');
  expect(await title.evaluate(e => getComputedStyle(e).color)).toBe('rgb(24, 61, 134)');
  const action = root.getByRole('button', { name: 'Manage teams' });
  expect(await action.evaluate(e => getComputedStyle(e).borderRadius)).toBe('0px 20px 20px 0px');
  expect(await root.evaluate(e => getComputedStyle(e).marginTop)).toBe('0px');
  expect(await root.evaluate(e => getComputedStyle(e).paddingTop)).toBe('24px');
  expect(await root.evaluate(e => getComputedStyle(e).paddingLeft)).toBe('18px');
  await expect(page.locator(`${NAV_SELECTOR} > span`).first()).toHaveText('Team Leave');
  await expect(page.locator(`${NAV_SELECTOR} > .badge`)).toHaveCount(1);
});

test('aligns team dropdown with header actions rather than its label', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  await widget(page).getByRole('button', { name: 'Teams', exact: true }).click();
  const controls = widget(page).locator('.widget-controls');
  await expect(controls.getByText('Team', { exact: true })).toHaveCount(0);
  await expect(controls.getByRole('combobox', { name: 'Team' })).toHaveAccessibleName('Team');
  const selector = await controls.getByRole('combobox', { name: 'Team' }).boundingBox();
  expect(selector).not.toBeNull();
  const view = await controls.getByRole('group', { name: 'Leave view' }).boundingBox();
  expect(view).not.toBeNull();
  expect(Math.abs(view!.y - selector!.y)).toBeLessThan(1);
  expect(Math.abs(view!.height - selector!.height)).toBeLessThan(1);
});

test('opens team settings from Everyone without changing the view', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  const root = widget(page);
  const gear = root.getByRole('button', { name: 'Manage teams' });
  const teams = root.getByRole('button', { name: 'Teams', exact: true });
  const teamsBox = await teams.boundingBox();
  const gearBox = await gear.boundingBox();
  expect(teamsBox).not.toBeNull();
  expect(gearBox).not.toBeNull();
  expect(gearBox!.x).toBeCloseTo(teamsBox!.x + teamsBox!.width, 0);
  await gear.click();
  const dialog = root.getByRole('dialog', { name: 'Create team' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(gear).toBeFocused();
  await expect(root.getByRole('button', { name: 'Everyone' })).toHaveAttribute('aria-pressed', 'true');
});

test('places the calendar source between the view selector and Refresh in both modes and narrow layouts', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  const root = widget(page);
  const selector = root.getByRole('group', { name: 'Leave view' });
  const source = root.getByRole('group', { name: 'Calendar source' });
  const refresh = root.getByRole('button', { name: 'Refresh team leave' });

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const mode of ['Everyone', 'Teams']) {
      await root.getByRole('button', { name: mode, exact: true }).click();
      const selectorBox = await selector.boundingBox();
      const sourceBox = await source.boundingBox();
      const refreshBox = await refresh.boundingBox();
      expect(selectorBox).not.toBeNull();
      expect(sourceBox).not.toBeNull();
      expect(refreshBox).not.toBeNull();
      expect(sourceBox!.y).toBeGreaterThanOrEqual(selectorBox!.y - 1);
      expect(refreshBox!.y).toBeGreaterThanOrEqual(sourceBox!.y - 1);
      if (Math.abs(selectorBox!.y - sourceBox!.y) < 1) {
        expect(sourceBox!.x - (selectorBox!.x + selectorBox!.width)).toBeCloseTo(8, 0);
      }
      if (Math.abs(sourceBox!.y - refreshBox!.y) < 1) {
        expect(refreshBox!.x - (sourceBox!.x + sourceBox!.width)).toBeCloseTo(8, 0);
      }
      expect(sourceBox!.x + sourceBox!.width).toBeLessThanOrEqual(width);
    }
  }
});

test('passes axe for extension UI while excluding minimal host-native fixture', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);

  const results = await new AxeBuilder({ page }).exclude('#native-host-fixture').analyze();
  expect(results.violations).toEqual([]);
  await widget(page).getByRole('button', { name: 'Region All regions' }).click();
  const filterResults = await new AxeBuilder({ page }).exclude('#native-host-fixture').analyze();
  expect(filterResults.violations).toEqual([]);
  await page.keyboard.press('Escape');
  await widget(page).getByRole('button', { name: 'Remote Calendar settings' }).click();
  const dialogResults = await new AxeBuilder({ page }).exclude('#native-host-fixture').analyze();
  expect(dialogResults.violations).toEqual([]);
});

test('outlines the whole current-day column in light and dark themes', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  await createTeam(page);
  const root = widget(page);
  const today = new Date().toISOString().slice(0, 10);
  const header = root.getByRole('columnheader', { name: new RegExp(`^${today}`) });
  await expect(header).toHaveAttribute('aria-current', 'date');
  const highlighted = root.locator('.timeline .is-today');
  await expect(highlighted).toHaveCount(4);
  for (const cell of await highlighted.all()) {
    const borders = await cell.evaluate(e => {
      const style = getComputedStyle(e, '::after');
      return { left: style.borderLeftWidth, right: style.borderRightWidth, pointer: style.pointerEvents };
    });
    expect(borders).toEqual({ left: '3px', right: '3px', pointer: 'none' });
  }
  expect(await header.evaluate(e => getComputedStyle(e, '::after').borderTopWidth)).toBe('3px');
  const summary = root.locator('.timeline__summary-cell.is-today');
  expect(await summary.evaluate(e => getComputedStyle(e, '::after').borderBottomWidth)).toBe('3px');
  await page.evaluate(() => document.body.setAttribute('data-layout-mode', 'dark'));
  await expect.poll(() => header.evaluate(e => getComputedStyle(e, '::after').borderLeftColor)).toBe('rgb(251, 191, 36)');
  await root.getByRole('button', { name: 'Next month' }).click();
  await expect(highlighted).toHaveCount(0);
});

test('keeps the current-day outline behind sticky employee names while scrolling', async ({ page }) => {
  await installFixtures(page);
  await openHome(page);
  const timeline = widget(page).locator('.timeline');
  await expect(timeline).toBeVisible();

  const results = await timeline.evaluate((element) => {
    const shell = element.parentElement;
    const root = element.getRootNode();
    if (!shell || !(root instanceof ShadowRoot)) throw new Error('Timeline shell is unavailable.');
    const style = document.createElement('style');
    style.textContent = '.timeline .is-today::after { pointer-events: auto !important; }';
    root.appendChild(style);
    try {
      const rows = [
        element.querySelector('.timeline__row--header'),
        element.querySelector('.timeline__row:not(.timeline__row--header)'),
        element.querySelector('.timeline__row--summary'),
      ];
      shell.scrollLeft = 8;
      return rows.map((row) => {
        const name = row?.querySelector('.timeline__name');
        const cell = row?.children[1];
        if (!(name instanceof HTMLElement) || !(cell instanceof HTMLElement)) throw new Error('Timeline row is incomplete.');
        cell.classList.add('is-today');
        const nameRect = name.getBoundingClientRect();
        const cellRect = cell.getBoundingClientRect();
        const pointX = cellRect.left + 1;
        const pointY = (nameRect.top + nameRect.bottom) / 2;
        const topmost = root.elementFromPoint(pointX, pointY);
        return {
          overlaps: pointX > nameRect.left && pointX < nameRect.right,
          nameOnTop: topmost !== null && name.contains(topmost),
        };
      });
    } finally {
      style.remove();
    }
  });
  expect(results).toEqual([
    { overlaps: true, nameOnTop: true },
    { overlaps: true, nameOnTop: true },
    { overlaps: true, nameOnTop: true },
  ]);
});