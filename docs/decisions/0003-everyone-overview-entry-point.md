---
type: decision
title: Make Everyone overview the entry point with a switch to Teams
description: Make the Everyone overview the default Team Leave entry point alongside a mode switch to local Teams, without monthly summary counters, coverage watch, or a collapse control.
status: accepted
created: 2026-12-03
generated: { by: github-copilot, at: "2026-12-03T18:01:22Z" }
---

# Context

Previously, Team Leave opened to a team-based view. Users had to create or select an extension-local team before [`Widget`][src-widget] requested calendar data from `/home/get-calendar`. Current runtime behavior is documented in [the implementation reference][ref-impl].

Team Leave now opens in an **Everyone** overview by default, with a mode switch to the existing **Teams** view. Teams remain extension-local definitions stored in [browser storage][src-storage], not HBHR-managed groups. **Coverage watch** is not meaningful across an organization-wide roster and does not appear in **Everyone** mode.

**Everyone** mode relies on the working assumption that an unfiltered `/home/get-calendar` request (without `user_id[]` parameters) returns leave data visible to the signed-in account. Observed live read-only checks in one session for one signed-in account and one month showed:

- A request with no `user_id[]` parameter returned events for multiple people.
- A one-ID request returned events for only that person.
- A two-ID request returned events for only those two people.

These observations do not prove completeness, pagination behavior, or permission coverage across all accounts, roles, or months. In this document, **Everyone** means employees visible within the current account's HBHR permissions, not proven company-wide completeness.

This decision preserves all authentication, privacy, and workspace boundaries from [ADR 0001][adr-0001] and [ADR 0002][adr-0002].

# Decision

Make **Everyone** overview the default entry point for Team Leave, with a segmented mode switch to **Teams** and no collapse control.

## Entry point and mode switch

- Open Team Leave in **Everyone** mode on each entry.
- Place a segmented **Everyone** / **Teams** switch in the header action group directly before the **Refresh** button.
- Retain the saved `selectedGroupId` preference for **Teams** mode. Do not persist the active mode or overview filters in storage.

## Everyone overview display and controls

- Show a monthly timeline and **Daily summary** counts for the visible directory roster, including employees with no leave in the calendar response.
- Provide name search and department, manager, and region filters in **Everyone** mode. Apply these filters to both the timeline and the **Daily summary** counts.
- Show calendar members absent from `/people-directory` as unknown and report their count, including members with hidden pending leave. Exclude unknown members when metadata filters are active.
- Omit monthly summary counters (`Confirmed away`, `Additional pending`, `Warning days`), **Coverage watch**, and the warning threshold input in **Everyone** mode. Keep those features in **Teams** mode only.
- Share **Show pending** between **Everyone** and **Teams** modes.
- Remove the collapse/expand control so the Team Leave body always stays expanded. Retain the legacy `collapsed` field in [workspace storage][src-storage] (schema version 1) for compatibility with existing saved workspaces and exports.
- Do not infer availability from an empty cell. Keep directory and calendar data in memory only.

## Request, domain, and account boundaries

- **Adapter ([`adapter.ts`][src-adapter])**: Send unfiltered `/home/get-calendar` requests (without `user_id[]`) in **Everyone** mode and retain validated leave events. Keep `user_id[]` parameters and local member filtering in **Teams** mode.
- **Domain ([`domain.ts`][src-domain])**: Calculate daily overlaps from the visible roster for the selected mode.
- **Storage ([`storage.ts`][src-storage])**: Keep workspace schema version 1 unchanged, including the legacy `collapsed` field.
- **UI ([`Widget.tsx`][src-widget])**: Include mode and month in the calendar request key so stale responses do not render across mode switches. Load directory and calendar data only after profile verification or explicit manual fallback. Wait for any legacy recovery decision before loading the calendar.

# Alternatives Considered

| Alternative | Advantages | Why not selected |
| --- | --- | --- |
| Keep `Teams` as the only entry point | No new mode state or unfiltered request behavior | Forces users to create and select a team before seeing any leave overview |
| Auto-create an "Everyone" local team from `/people-directory` | Reuses existing `Teams` rendering and `user_id[]` requests | Causes stale membership when employees join or leave, creates large `user_id[]` query strings, and falsely implies coverage watch is meaningful |
| Show monthly summary counters and coverage watch in `Everyone` mode | Uniform summary layout across modes | Organization-wide warning thresholds are not meaningful for operational team coverage |
| Keep a collapse/expand toggle in the header | Matches older panel layout | Adds unnecessary UI state when Team Leave already owns the main content view |
| Require a backend cache or directory sync service | Faster aggregation for large organizations | Violates [ADR 0001][adr-0001] and [ADR 0002][adr-0002] no-backend and local-session boundaries |

# Consequences

## Benefits

- Users see visible organization leave activity immediately when opening Team Leave without creating a team first.
- Existing local teams, monthly summary counters, coverage watch, and account-scoped storage remain intact in **Teams** mode.
- Omitting coverage watch from **Everyone** mode avoids misleading staffing warnings across unrelated departments.
- Removing the collapse control simplifies the header while retaining `collapsed` preserves compatibility with existing stored workspaces.

## Limitations and risks

- **Unverified request completeness**: Unfiltered `/home/get-calendar` behavior is observed on only one signed-in account and one month. Other accounts, permission roles, or months could return partial data, paginate, or reject unfiltered queries.
- **Unverified large-roster performance**: Large organizations could produce slow `/home/get-calendar` responses or heavy timeline DOM rendering without filtering or virtualization.
- **Verification scope**: Automated unit, component, and Playwright browser tests use synthetic fixtures without real HR data. Authorized multi-account live read-only checks remain unverified.

# Related Documents

- [ADR 0001 — Use a browser extension for team leave overlap][adr-0001]
- [ADR 0002 — Scope workspaces by authenticated company and user identity][adr-0002]
- [Runtime architecture][arch-extension]
- [Implementation reference][ref-impl]

[adr-0001]: 0001-use-browser-extension-for-team-leave.md
[adr-0002]: 0002-authenticated-company-user-scope.md
[arch-extension]: ../architecture/extension.md
[ref-impl]: ../reference/implementation.md
[src-adapter]: ../../src/adapter.ts
[src-domain]: ../../src/domain.ts
[src-storage]: ../../src/storage.ts
[src-widget]: ../../src/Widget.tsx
