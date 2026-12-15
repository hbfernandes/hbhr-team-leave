import {
  type CalendarResult,
  dateOnly,
  type Employee,
  type Holiday,
  type Leave,
  monthDays,
  periodMonths,
} from './domain';
import type { PublishWindow } from './storage';

const DIRECTORY_PATH = '/people-directory';
const CALENDAR_PATH = '/home/get-calendar';
const ADMIN_CALENDAR_PATH = '/admin/leave/dashboard-calendar';
const PROFILE_PATH = '/user/settings/profile';
const PROFILE_ORIGIN = 'https://app.hbhr.io';
const REQUEST_TIMEOUT_MS = 10_000;
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const PROFILE_ID_PATTERN = /^[1-9][0-9]{0,127}$/;

export type AdapterErrorCode =
  | 'authentication'
  | 'network'
  | 'sharepoint-access'
  | 'timeout'
  | 'server'
  | 'profile-missing-company'
  | 'profile-conflict'
  | 'profile-unsupported'
  | 'malformed';

export class AdapterError extends Error {
  readonly code: AdapterErrorCode;

  constructor(message: string, code: AdapterErrorCode = 'malformed') {
    super(message);
    this.name = 'AdapterError';
    this.code = code;
  }
}

export interface AccountIdentity {
  userId: string;
  companyId: string;
  scope: string;
  source: 'authenticated-profile';
}

export interface AdminCalendarExport {
  success: true;
  calendar_data: unknown[];
  coverage: { start: string; end: string };
  extracted_on: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function normalizedHeader(value: string): string {
  return cleanText(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function isTruthyFlag(value: string | null): boolean {
  return value !== null && /^(?:1|true|yes|on|server)$/i.test(value.trim());
}

function looksLikeLogin(document: Document): boolean {
  if (document.querySelector('input[type="password"], form[action*="login" i]')) {
    return true;
  }

  const title = cleanText(document.querySelector('title')?.textContent).toLowerCase();
  const body = cleanText(document.body?.textContent).toLowerCase();
  return /\blog\s*in\b|\bsign\s*in\b/.test(title) && body.length < 20_000;
}

function profileIdFromHref(href: string | null): string | null {
  if (!href || /^\s*(?:javascript:|data:|mailto:)/i.test(href)) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(href, 'https://hbhr.invalid/');
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return null;
  }

  for (const key of ['user_id', 'userId', 'employee_id', 'employeeId', 'id']) {
    const value = url.searchParams.get(key);
    if (value && SAFE_ID_PATTERN.test(value)) {
      return value;
    }
  }

  const pathParts = url.pathname.split('/').filter(Boolean);
  for (let index = pathParts.length - 1; index >= 0; index -= 1) {
    const pathPart = pathParts[index];
    const parentPart = (pathParts[index - 1] ?? '').toLowerCase();
    if (
      SAFE_ID_PATTERN.test(pathPart) &&
      (/^\d+$/.test(pathPart) ||
        /^(?:user|users|profile|profiles|employee|employees|person|people|staff)$/.test(parentPart))
    ) {
      return pathPart;
    }
  }

  return null;
}

function tableIsIncomplete(root: Element, document: Document, rowCount: number): boolean {
  const elements = [root, ...Array.from(root.querySelectorAll('*'))];
  const serverFlagNames = ['data-server-side', 'data-serverside', 'data-server-side-pagination'];
  if (
    elements.some((element) =>
      serverFlagNames.some((name) => isTruthyFlag(element.getAttribute(name))) ||
      isTruthyFlag(element.getAttribute('serverside')),
    )
  ) {
    return true;
  }

  if (
    elements.some((element) => {
      const pagination = element.getAttribute('data-pagination');
      const mode = element.getAttribute('data-mode');
      return pagination?.toLowerCase() === 'server' || mode?.toLowerCase() === 'server';
    })
  ) {
    return true;
  }

  const pageIndicators = elements.filter((element) =>
    [
      'data-page',
      'data-current-page',
      'data-total-pages',
      'data-page-count',
      'data-total-rows',
      'data-total-count',
    ].some(
      (name) => element.hasAttribute(name),
    ),
  );
  if (pageIndicators.length > 0) {
    return true;
  }

  const summary = cleanText(document.body?.textContent);
  const summaryMatch =
    /showing\s+\d+\s+(?:to|-)?\s*\d+\s+of\s+(\d+)/i.exec(summary) ??
    /\b\d+\s*(?:-|to)\s*\d+\s+of\s+(\d+)\b/i.exec(summary);
  if (summaryMatch && Number(summaryMatch[1]) > rowCount) {
    return true;
  }

  const ariaRowCount = root.getAttribute('aria-rowcount');
  if (ariaRowCount && Number(ariaRowCount) > rowCount) {
    return true;
  }

  const scripts = Array.from(document.scripts)
    .filter((script) => !script.src)
    .map((script) => script.textContent ?? '')
    .join('\n');
  return /\bserverSide\s*:\s*true\b|["']serverSide["']\s*:\s*true\b/.test(scripts);
}

function findHeaderIndex(headers: string[], aliases: string[]): number {
  const normalized = headers.map(normalizedHeader);
  const normalizedAliases = aliases.map(normalizedHeader);
  return normalized.findIndex((header) => normalizedAliases.includes(header));
}

function directCells(row: Element): Element[] {
  return Array.from(row.children).filter((child) => /^(?:TH|TD)$/i.test(child.tagName));
}

export function parseDirectory(html: string): Employee[] {
  if (typeof html !== 'string') {
    throw new AdapterError('Directory response was not HTML.');
  }

  const document = new DOMParser().parseFromString(html, 'text/html');
  if (looksLikeLogin(document)) {
    throw new AdapterError('Log into HBHR, then refresh.');
  }

  const root = document.querySelector('#user-profile');
  if (!root) {
    throw new AdapterError('HBHR directory table was not found.');
  }

  const table = root.matches('table') ? root : root.closest('table') ?? root.querySelector('table');
  if (!table) {
    throw new AdapterError('HBHR directory table was not found.');
  }

  const rows = Array.from(table.querySelectorAll('tr'));
  const headerRow = rows.find((row) =>
    directCells(row).some(
      (cell) =>
        cell.tagName.toLowerCase() === 'th' ||
        cell.getAttribute('role')?.toLowerCase() === 'columnheader',
    ) || row.parentElement?.tagName.toLowerCase() === 'thead',
  );
  if (!headerRow) {
    throw new AdapterError('HBHR directory headers were not found.');
  }

  const headerCells = directCells(headerRow);
  const headers = headerCells.map(
    (cell) =>
      cell.getAttribute('data-field') ??
      cell.getAttribute('data-column') ??
      cell.getAttribute('data-key') ??
      cell.getAttribute('aria-label') ??
      cell.textContent ??
      '',
  );
  const nameIndex = findHeaderIndex(headers, [
    'name',
    'fullname',
    'employeename',
    'displayname',
    'user',
    'username',
  ]);
  if (nameIndex < 0) {
    throw new AdapterError('HBHR directory headers were unexpected.');
  }

  const departmentIndex = findHeaderIndex(headers, ['department', 'team', 'division']);
  const managerIndex = findHeaderIndex(headers, ['manager', 'Line Manager', 'reportsTo', 'supervisor', 'lead']);
  const regionIndex = findHeaderIndex(headers, ['region', 'location', 'office']);
  const dataRows = rows.filter((row) => row !== headerRow);
  if (tableIsIncomplete(root, document, dataRows.length)) {
    throw new AdapterError('HBHR directory is paginated or incomplete.');
  }

  const people = new Map<string, Employee>();
  for (const row of dataRows) {
    const cells = directCells(row);
    if (cells.length === 0) {
      continue;
    }

    const profileLink = row.querySelector('a[href]');
    const id = profileIdFromHref(profileLink?.getAttribute('href') ?? null);
    if (!id) {
      continue;
    }

    const valueAt = (index: number): string => cleanText(index >= 0 ? cells[index]?.textContent : '');
    const name = valueAt(nameIndex) || cleanText(profileLink?.textContent);
    if (!name) {
      continue;
    }

    const employee: Employee = {
      id,
      name,
      department: valueAt(departmentIndex),
      manager: valueAt(managerIndex),
      region: valueAt(regionIndex),
    };
    const existing = people.get(id);
    if (!existing) {
      people.set(id, employee);
    } else {
      people.set(id, {
        id,
        name: existing.name || employee.name,
        department: existing.department || employee.department,
        manager: existing.manager || employee.manager,
        region: existing.region || employee.region,
      });
    }
  }

  return Array.from(people.values());
}

function eventType(value: unknown): 'leave' | 'holiday' | 'unknown' | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.toLowerCase().replace(/[\s_-]+/g, '');
  if (
    ['leave', 'absence', 'vacation', 'timeoff'].includes(normalized) ||
    normalized.includes('leave') ||
    normalized.includes('absence')
  ) {
    return 'leave';
  }
  if (['holiday', 'publicholiday', 'bankholiday'].includes(normalized) || normalized.includes('holiday')) {
    return 'holiday';
  }
  return 'unknown';
}

function readCalendarEvents(input: Record<string, unknown>): Array<{ value: unknown; hint?: 'leave' | 'holiday' }> {
  const payload = isRecord(input.data) ? input.data : input.data;
  const sources: unknown[] = [input, payload];
  const events: Array<{ value: unknown; hint?: 'leave' | 'holiday' }> = [];

  for (const source of sources) {
    if (Array.isArray(source)) {
      events.push(...source.map((value) => ({ value })));
      continue;
    }
    if (!isRecord(source)) {
      continue;
    }

    if (Array.isArray(source.calendar_data)) {
      events.push(...source.calendar_data.map((value) => ({ value })));
    }

    if (Array.isArray(source.events)) {
      events.push(...source.events.map((value) => ({ value })));
    }
    if (Array.isArray(source.leaves)) {
      events.push(...source.leaves.map((value) => ({ value, hint: 'leave' as const })));
    }
    if (Array.isArray(source.holidays)) {
      events.push(...source.holidays.map((value) => ({ value, hint: 'holiday' as const })));
    }

    if (Array.isArray(source.calendar)) {
      events.push(...source.calendar.map((value) => ({ value })));
    } else if (isRecord(source.calendar)) {
      const nested = readCalendarEvents({ success: true, data: source.calendar });
      events.push(...nested);
    }
  }

  return events;
}

function hasCalendarEventContainer(input: Record<string, unknown>): boolean {
  if (Array.isArray(input.calendar_data)) return true;
  if ('events' in input || 'leaves' in input || 'holidays' in input) {
    return true;
  }

  if (Array.isArray(input.data)) {
    return true;
  }
  if (Array.isArray(input.calendar)) {
    return true;
  }
  if (isRecord(input.calendar)) {
    return hasCalendarEventContainer(input.calendar);
  }
  if (!isRecord(input.data)) {
    return false;
  }

  return (
    'events' in input.data ||
    'leaves' in input.data ||
    'holidays' in input.data ||
    (Array.isArray(input.data.calendar) ||
      (isRecord(input.data.calendar) && hasCalendarEventContainer(input.data.calendar)))
  );
}

function validateCalendarEventContainers(input: Record<string, unknown>): void {
  for (const key of ['calendar_data', 'events', 'leaves', 'holidays']) {
    if (key in input && !Array.isArray(input[key])) {
      throw new AdapterError(`HBHR calendar ${key} were malformed.`);
    }
  }

  if (isRecord(input.data)) {
    validateCalendarEventContainers(input.data);
  }
  if (isRecord(input.calendar)) {
    validateCalendarEventContainers(input.calendar);
  }
  if (isRecord(input.data) && isRecord(input.data.calendar)) {
    validateCalendarEventContainers(input.data.calendar);
  }
}

function stringValue(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return String(value);
  }
  return null;
}

function idValue(value: unknown): string | null {
  const result = stringValue(value);
  return result && SAFE_ID_PATTERN.test(result) ? result : null;
}

function warningFor(kind: string): string {
  return `Ignored malformed ${kind} event.`;
}

export function parseCalendar(input: unknown, memberIds: string[] | null): CalendarResult {
  if (!isRecord(input) || input.success !== true) {
    throw new AdapterError(
      isRecord(input) && input.success === false
        ? 'HBHR calendar request was not successful.'
        : 'HBHR calendar response was malformed.',
    );
  }

  validateCalendarEventContainers(input);
  const rawEvents = readCalendarEvents(input);
  if (rawEvents.length === 0 && !hasCalendarEventContainer(input)) {
    throw new AdapterError('HBHR calendar events were missing.');
  }

  const selected = memberIds === null ? null : new Set(
    memberIds.filter((memberId): memberId is string => typeof memberId === 'string'),
  );
  const leaves: Leave[] = [];
  const holidays: Holiday[] = [];
  const warnings: string[] = [];

  rawEvents.forEach(({ value, hint }) => {
    if (!isRecord(value)) {
      warnings.push(warningFor('calendar'));
      return;
    }

    const type = hint ?? eventType(value.type ?? value.event_type ?? value.category);
    const hasUser = value.user_id !== undefined || value.userId !== undefined;
    const resolvedType = type ?? (hasUser ? 'leave' : 'holiday');
    if (resolvedType === 'unknown') {
      warnings.push('Ignored unsupported calendar event type.');
      return;
    }

    const start = dateOnly(value.start ?? value.start_date ?? value.date);
    const end = dateOnly(value.end ?? value.end_date ?? value.date ?? value.start);
    if (!start || !end || start > end) {
      warnings.push(warningFor(resolvedType));
      return;
    }

    if (resolvedType === 'holiday') {
      const label = stringValue(value.only_text ?? value.label ?? value.name ?? value.title);
      if (!label) {
        warnings.push(warningFor('holiday'));
        return;
      }
      holidays.push({ start, end, label });
      return;
    }

    const userId = idValue(value.user_id ?? value.userId);
    const id = idValue(value.id ?? value.event_id);
    const status = typeof value.status === 'string' ? value.status.toLowerCase() : '';
    const label = stringValue(value.only_text ?? value.label ?? value.name ?? value.title);
    if (
      !userId ||
      !id ||
      !label ||
      (selected !== null && !selected.has(userId)) ||
      (status !== 'approved' && status !== 'pending')
    ) {
      if (!userId || !id || !label || (status !== 'approved' && status !== 'pending')) {
        warnings.push(warningFor('leave'));
      }
      return;
    }

    leaves.push({ id, userId, start, end, status, label });
  });

  return { leaves, holidays, warnings };
}

function profileId(value: unknown, label: string): string {
  const candidate =
    typeof value === 'string'
      ? value.trim()
      : typeof value === 'number' && Number.isSafeInteger(value)
        ? String(value)
        : '';
  if (!PROFILE_ID_PATTERN.test(candidate)) {
    throw new AdapterError(`HBHR profile ${label} was invalid.`, 'profile-unsupported');
  }
  return candidate;
}

function profileFormPath(form: HTMLFormElement): string | null {
  const action = form.getAttribute('action');
  if (!action || /^\s*(?:javascript:|data:|mailto:)/i.test(action)) {
    return null;
  }

  try {
    const url = new URL(action, `${PROFILE_ORIGIN}${PROFILE_PATH}`);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== PROFILE_ORIGIN) {
      return null;
    }
    return url.pathname;
  } catch {
    return null;
  }
}

function profileComponentMarker(element: Element): boolean {
  const values = [
    element.id,
    element.getAttribute('class'),
    element.getAttribute('wire:component'),
    element.getAttribute('wire:name'),
    element.getAttribute('data-component'),
  ];
  return values.some((value) => value?.split(/\s+/).includes('user-dbs-edit-form'));
}

function snapshotComponentName(value: unknown): string | null {
  if (!isRecord(value) || !isRecord(value.memo) || typeof value.memo.name !== 'string') {
    return null;
  }
  return value.memo.name;
}

function snapshotIdentityValue(value: unknown, label: string): string {
  if (Array.isArray(value)) {
    if (value.length !== 2 || !isRecord(value[1])) {
      throw new AdapterError(`HBHR profile ${label} field was malformed.`, 'profile-unsupported');
    }
    return profileId(value[0], label);
  }
  return profileId(value, label);
}

function profileConflict(): never {
  throw new AdapterError('HBHR profile identity conflicted.', 'profile-conflict');
}

function requireMatchingId(current: string | null, next: string): string {
  if (current && current !== next) {
    profileConflict();
  }
  return current ?? next;
}

function profileLoginHtml(html: string): boolean {
  const document = new DOMParser().parseFromString(html, 'text/html');
  if (Array.from(document.forms).some((form) => /(?:^|\/)login(?:[/?#]|$)/i.test(form.action))) {
    return true;
  }
  const title = cleanText(document.querySelector('title')?.textContent).toLowerCase();
  const body = cleanText(document.body?.textContent).toLowerCase();
  return /\blog\s*in\b|\bsign\s*in\b/.test(title) && body.length < 20_000;
}

export function parseAccountProfile(html: string): AccountIdentity {
  if (typeof html !== 'string') {
    throw new AdapterError('HBHR profile response was not HTML.', 'profile-unsupported');
  }

  const document = new DOMParser().parseFromString(html, 'text/html');
  const recognizedForms = Array.from(document.forms).filter((form) => {
    const path = profileFormPath(form);
    return path === '/user/settings/profile/work-details/update' || path === '/user/settings/profile/personal-details/update';
  });
  if (recognizedForms.length === 0) {
    throw new AdapterError('HBHR profile forms were not found.', 'profile-unsupported');
  }

  let formUserId: string | null = null;
  for (const form of recognizedForms) {
    const inputs = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="id"]'));
    if (inputs.length === 0) {
      throw new AdapterError('HBHR profile user ID was missing.', 'profile-unsupported');
    }
    for (const input of inputs) {
      formUserId = requireMatchingId(formUserId, profileId(input.value, 'user ID'));
    }
  }

  const snapshots: Record<string, unknown>[] = [];
  for (const element of Array.from(document.querySelectorAll('[wire\\:snapshot]'))) {
    const raw = element.getAttribute('wire:snapshot');
    if (!raw) {
      if (profileComponentMarker(element)) {
        throw new AdapterError('HBHR profile identity snapshot was missing.', 'profile-unsupported');
      }
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      if (profileComponentMarker(element)) {
        throw new AdapterError('HBHR profile identity snapshot was malformed.', 'profile-unsupported');
      }
      continue;
    }

    if (profileComponentMarker(element) || snapshotComponentName(parsed) === 'user-dbs-edit-form') {
      if (!isRecord(parsed)) {
        throw new AdapterError('HBHR profile identity snapshot was malformed.', 'profile-unsupported');
      }
      snapshots.push(parsed);
    }
  }

  if (snapshots.length === 0) {
    throw new AdapterError('HBHR profile company identity was unavailable.', 'profile-missing-company');
  }

  let snapshotUserId: string | null = null;
  let companyId: string | null = null;
  for (const snapshot of snapshots) {
    if (!isRecord(snapshot.data)) {
      throw new AdapterError('HBHR profile identity data was malformed.', 'profile-unsupported');
    }
    if (!('user_id' in snapshot.data) || !('company_id' in snapshot.data)) {
      throw new AdapterError('HBHR profile company identity was unavailable.', 'profile-missing-company');
    }
    snapshotUserId = requireMatchingId(snapshotUserId, snapshotIdentityValue(snapshot.data.user_id, 'user ID'));
    companyId = requireMatchingId(companyId, snapshotIdentityValue(snapshot.data.company_id, 'company ID'));
  }

  if (!formUserId || !snapshotUserId || formUserId !== snapshotUserId) {
    profileConflict();
  }
  if (!companyId) {
    throw new AdapterError('HBHR profile company identity was unavailable.', 'profile-missing-company');
  }

  return {
    userId: formUserId,
    companyId,
    scope: `hbhr:company:${companyId}:user:${formUserId}`,
    source: 'authenticated-profile',
  };
}

interface RequestSignal {
  signal: AbortSignal;
  dispose: () => void;
}

function boundedSignal(parent?: AbortSignal): RequestSignal {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const abort = (): void => controller.abort();
  if (parent) {
    if (parent.aborted) {
      controller.abort();
    } else {
      parent.addEventListener('abort', abort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      parent?.removeEventListener('abort', abort);
    },
  };
}

function responseIsAuthFailure(response: Response): boolean {
  return response.status === 401 || response.status === 403 || response.status === 419 || response.redirected && /\/login(?:[/?#]|$)/i.test(response.url);
}

function throwForResponse(response: Response): void {
  if (responseIsAuthFailure(response)) {
    throw new AdapterError('Log into HBHR, then refresh.', 'authentication');
  }
  throw new AdapterError(`HBHR request failed (${response.status}).`, 'server');
}

function isLoginHtml(html: string): boolean {
  const lower = html.toLowerCase();
  return /<input[^>]+type\s*=\s*["']?password\b/.test(lower) || /<form[^>]+action\s*=\s*["'][^"']*login/.test(lower);
}

export async function fetchDirectory(signal?: AbortSignal): Promise<Employee[]> {
  const request = boundedSignal(signal);
  try {
    const response = await fetch(DIRECTORY_PATH, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'text/html' },
      signal: request.signal,
    });
    if (!response.ok) {
      throwForResponse(response);
    }

    const html = await response.text();
    if (isLoginHtml(html) || /\/login(?:[/?#]|$)/i.test(response.url)) {
      throw new AdapterError('Log into HBHR, then refresh.');
    }
    return parseDirectory(html);
  } finally {
    request.dispose();
  }
}

export async function fetchAccountIdentity(signal?: AbortSignal): Promise<AccountIdentity> {
  const request = boundedSignal(signal);
  try {
    let response: Response;
    try {
      response = await fetch(PROFILE_PATH, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'text/html' },
        cache: 'no-store',
        signal: request.signal,
      });
    } catch (error) {
      if (request.signal.aborted && !signal?.aborted) {
        throw new AdapterError('HBHR account verification timed out.', 'timeout');
      }
      throw new AdapterError('Could not verify the HBHR account.', 'network');
    }

    if (!response.ok) {
      throwForResponse(response);
    }
    const finalUrl = response.url ? new URL(response.url, PROFILE_ORIGIN) : null;
    if (!finalUrl || finalUrl.origin !== PROFILE_ORIGIN || finalUrl.pathname !== PROFILE_PATH) {
      if (finalUrl && /\/login(?:[/?#]|$)/i.test(finalUrl.pathname)) {
        throw new AdapterError('Log into HBHR, then refresh.', 'authentication');
      }
      throw new AdapterError('HBHR profile response URL was unexpected.', 'profile-unsupported');
    }

    const contentType = (response.headers?.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('text/html')) {
      throw new AdapterError('HBHR profile response was not HTML.', 'profile-unsupported');
    }
    const html = await response.text();
    if (profileLoginHtml(html)) {
      throw new AdapterError('Log into HBHR, then refresh.', 'authentication');
    }
    return parseAccountProfile(html);
  } catch (error) {
    if (error instanceof AdapterError) {
      throw error;
    }
    if (request.signal.aborted && !signal?.aborted) {
      throw new AdapterError('HBHR account verification timed out.', 'timeout');
    }
    throw new AdapterError('Could not verify the HBHR account.', 'network');
  } finally {
    request.dispose();
  }
}

export async function fetchCalendar(
  month: string,
  memberIds: string[],
  signal?: AbortSignal,
  admin = false,
): Promise<CalendarResult> {
  const ids = Array.from(
    new Set(memberIds.filter((memberId): memberId is string => typeof memberId === 'string' && memberId.length > 0)),
  );
  if (ids.length === 0) {
    return { leaves: [], holidays: [], warnings: [] };
  }
  return fetchCalendarRequest(month, ids, signal, admin);
}

export async function fetchEveryoneCalendar(month: string, signal?: AbortSignal, admin = false): Promise<CalendarResult> {
  return fetchCalendarRequest(month, null, signal, admin);
}

export async function fetchAdminCalendar(window: PublishWindow, signal?: AbortSignal): Promise<AdminCalendarExport> {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const start = new Date(Date.UTC(year, month - window.monthsBefore, 1)).toISOString().slice(0, 10);
  const end = new Date(Date.UTC(year, month + window.monthsAfter + 1, 0)).toISOString().slice(0, 10);
  const data = await requestAdminCalendarData(start, end, signal);
  if (data.length === 0) {
    throw new AdapterError('The admin calendar is empty or could not be loaded.');
  }
  const exported: AdminCalendarExport = {
    success: true,
    calendar_data: data,
    coverage: { start, end },
    extracted_on: new Date().toISOString(),
  };
  const parsed = parseCalendar(exported, null);
  if (parsed.leaves.length === 0 && parsed.holidays.length === 0 && parsed.warnings.length > 0) {
    throw new AdapterError('The admin calendar has no usable events.');
  }
  return exported;
}

async function requestAdminCalendarData(start: string, end: string, signal?: AbortSignal): Promise<unknown[]> {
  const params = new URLSearchParams({ first_day: calendarDate(start), last_day: calendarDate(end) });
  const request = boundedSignal(signal);
  try {
    const response = await fetch(`${ADMIN_CALENDAR_PATH}?${params}`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: request.signal,
    });
    if (!response.ok) throwForResponse(response);
    const finalUrl = response.url ? new URL(response.url, PROFILE_ORIGIN) : null;
    if (!finalUrl || finalUrl.origin !== PROFILE_ORIGIN || finalUrl.pathname !== ADMIN_CALENDAR_PATH ||
        (response.headers.get('content-type') ?? '').toLowerCase().includes('text/html')) {
      throw new AdapterError('Could not verify the admin calendar response.', 'authentication');
    }
    let value: unknown;
    try {
      value = await response.json();
    } catch {
      throw new AdapterError('The admin calendar response was malformed.');
    }
    if (!isRecord(value) || !Array.isArray(value.data) || value.success === false || value.error) {
      throw new AdapterError('The admin calendar is empty or could not be loaded.');
    }
    return value.data;
  } finally {
    request.dispose();
  }
}

export async function fetchCalendarRange(
  start: string,
  end: string,
  memberIds: string[] | null,
  signal?: AbortSignal,
  admin = false,
): Promise<CalendarResult> {
  const months = periodMonths(start, end);
  if (memberIds !== null && memberIds.length === 0) {
    return { leaves: [], holidays: [], warnings: [] };
  }
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', abort, { once: true });

  const results: CalendarResult[] = new Array(months.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < months.length) {
      if (controller.signal.aborted) throw new DOMException('Calendar request aborted.', 'AbortError');
      const index = next++;
      results[index] = memberIds === null
        ? await fetchEveryoneCalendar(months[index], controller.signal, admin)
        : await fetchCalendar(months[index], memberIds, controller.signal, admin);
    }
    if (controller.signal.aborted) throw new DOMException('Calendar request aborted.', 'AbortError');
  }

  try {
    await Promise.all(Array.from({ length: Math.min(3, months.length) }, () => worker()));
    const leaves = new Map<string, Leave>();
    const holidays = new Map<string, Holiday>();
    const warnings = new Set<string>();
    for (const result of results) {
      for (const leave of result.leaves) {
        leaves.set(JSON.stringify([leave.id, leave.userId, leave.start, leave.end, leave.status, leave.label]), leave);
      }
      for (const holiday of result.holidays) {
        holidays.set(JSON.stringify([holiday.start, holiday.end, holiday.label]), holiday);
      }
      for (const warning of result.warnings) warnings.add(warning);
    }
    return { leaves: [...leaves.values()], holidays: [...holidays.values()], warnings: [...warnings] };
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

async function fetchCalendarRequest(
  month: string,
  ids: string[] | null,
  signal?: AbortSignal,
  admin = false,
): Promise<CalendarResult> {
  const days = monthDays(month);

  if (admin) {
    const data = await requestAdminCalendarData(days[0], days[days.length - 1], signal);
    return parseCalendar({ success: true, calendar_data: data }, ids);
  }

  const params = new URLSearchParams({
    first_day: calendarDate(days[0]),
    last_day: calendarDate(days[days.length - 1]),
  });
  for (const id of ids ?? []) {
    params.append('user_id[]', id);
  }

  const request = boundedSignal(signal);
  try {
    const response = await fetch(`${CALENDAR_PATH}?${params.toString()}`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: request.signal,
    });
    if (!response.ok) {
      throwForResponse(response);
    }

    const contentType = (response.headers?.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('text/html')) {
      throw new AdapterError('Log into HBHR, then refresh.');
    }

    const body = await response.text();
    if (isLoginHtml(body)) {
      throw new AdapterError('Log into HBHR, then refresh.');
    }

    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      throw new AdapterError('HBHR calendar response was malformed.');
    }
    return parseCalendar(payload, ids);
  } finally {
    request.dispose();
  }
}

function calendarDate(date: string): string {
  const value = new Date(`${date}T12:00:00Z`);
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${weekdays[value.getUTCDay()]} ${months[value.getUTCMonth()]} ${String(value.getUTCDate()).padStart(2, '0')} ${value.getUTCFullYear()}`;
}