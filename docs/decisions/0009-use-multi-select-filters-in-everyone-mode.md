---
type: decision
title: Use multi-select filters in Everyone mode
description: Use temporary checkbox dropdowns with OR-within-filter and AND-across-filter matching for Everyone-mode Department, Manager, and Region filters.
status: accepted
created: 2026-12-11
generated: { by: github-copilot, at: "2026-12-11T18:38:34Z" }
---

# Context

In **Everyone** mode, [ADR 0003][adr-0003] introduced name search and single-select filters for **Department**, **Manager**, and **Region**. With single-select dropdowns, users can view only one department, one manager, or one region at a time. Users who coordinate across several departments, managers, or regions cannot see those groups together in one timeline or **Daily summary** view.

Current **Everyone** mode behavior is documented in [the implementation reference][ref-impl], and the controls are rendered in [`Widget`][src-widget]. Team Leave keeps all data in the browser extension without a backend ([ADR 0001][adr-0001], [ADR 0002][adr-0002]).

# Decision

Replace the single-select **Department**, **Manager**, and **Region** controls in **Everyone** mode with multi-select checkbox dropdowns.

## Filter controls and scope

- Use checkbox dropdown controls for **Department**, **Manager**, and **Region** in **Everyone** mode.
- Keep the **Everyone**-mode employee name search unchanged.
- Keep the **Teams** editor filters unchanged.

## Matching and combination rules

- Use **OR** matching within each filter: an employee matches a filter when their directory value matches any selected option in that filter.
- Use **AND** matching across filters: an employee must match all active filters (selected **Department**, **Manager**, and **Region** filters, plus name search) to appear in the **Everyone** timeline and **Daily summary** counts.
- Treat an empty selection in a filter as **all** (no restriction for that dimension).

## State and unknown directory members

- Keep **Everyone**-mode multi-select filter selections in local temporary UI state only. Do not persist them in workspace storage, consistent with [ADR 0003][adr-0003].
- Exclude unknown calendar members absent from `/people-directory` whenever any metadata filter (**Department**, **Manager**, or **Region**) is active, consistent with [ADR 0003][adr-0003].

# Alternatives Considered

| Alternative | Benefit | Limitation |
| --- | --- | --- |
| Keep single-select dropdowns | Simple native `<select>` controls with minimal UI state. | Prevents users from viewing multiple departments, managers, or regions at the same time. |
| Inline checkbox lists or filter chips | Shows all filter options without opening a menu. | Uses too much toolbar space when the directory has many departments, managers, or regions. |
| Persist **Everyone**-mode filter selections in workspace storage | Restores the previous filter set across reloads. | Adds storage state and risks hiding employees unexpectedly when users reopen Team Leave. |
| Change **Teams** editor filters to multi-select as well | Keeps both filter bars identical. | Unnecessary for one-off team member selection and increases scope without user need. |

# Consequences

## Benefits

- Users can select multiple departments, managers, or regions together in **Everyone** mode to inspect cross-team leave and **Daily summary** counts.
- Empty-means-all semantics and temporary local state keep the initial **Everyone** view predictable on each entry.
- Leaving employee search and **Teams** editor filters unchanged limits the change to **Everyone**-mode metadata filtering.

## Limitations and risks

- **Temporary state**: Filter selections clear when the user reloads or closes Team Leave.
- **Unknown member exclusion**: Calendar members absent from `/people-directory` remain excluded whenever any **Department**, **Manager**, or **Region** filter is active.
- **Accessibility and usability**: Custom checkbox dropdowns require keyboard navigation, clear active-count or selection indicators, and readable contrast in both light and dark themes.

# Related Documents

- [ADR 0001 — Use a browser extension for team leave overlap][adr-0001]
- [ADR 0002 — Scope workspaces by authenticated company and user identity][adr-0002]
- [ADR 0003 — Make Everyone overview the entry point with a switch to Teams][adr-0003]
- [Implementation reference][ref-impl]
- [Widget][src-widget]

[adr-0001]: 0001-use-browser-extension-for-team-leave.md
[adr-0002]: 0002-authenticated-company-user-scope.md
[adr-0003]: 0003-everyone-overview-entry-point.md
[ref-impl]: ../reference/implementation.md
[src-widget]: ../../src/Widget.tsx
