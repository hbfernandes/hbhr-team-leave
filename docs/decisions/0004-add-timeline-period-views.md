---
type: decision
title: Add timeline period views
description: Add week, month, three-month and year views for the Everyone and Teams timelines.
status: accepted
created: 2026-12-03
generated: { by: github-copilot, at: "2026-12-04T10:30:20Z" }
---

# Context

Before this feature, Team Leave provided one-month Everyone and Teams timelines. The calendar adapter requested the first and last day of the month, and the timeline rendered one column per day. See the [implementation reference][reference], [widget][widget], and [calendar adapter][adapter].

Users need to inspect shorter and longer periods without changing between different workflows for Everyone and Teams. The first Year prototype combined each person's leave into one marker per month. That hid dates and duration. A full-size year of daily columns would be difficult to navigate and could create many cells for a large roster. The unfiltered Everyone calendar remains subject to the completeness limitation in [ADR 0003][adr-0003].

# Decision

Add a shared **Week / Month / 3 months / Year** period selector and compact daily **Year** view to both the **Everyone** and **Teams** timelines.

## Shared period selector

Provide a **Week / Month / 3 months / Year** selector above the timeline in both Everyone and Teams. Keep the existing mode switch, roster filters, team selection, pending setting, and account boundaries. The period selector controls the same type of timeline in both modes.

| Period | Display |
| --- | --- |
| Week | Seven daily columns, starting on Monday. |
| Month | The existing daily timeline. |
| 3 months | Daily columns grouped under three month headings, with horizontal scrolling. Use a rolling range starting with the selected month rather than a fixed calendar quarter. |
| Year | A compact January–December daily timeline (10 pixels per day) with clickable month headings and contiguous daily bars for leave periods. Year month headings do not show `H` holiday markers; the holiday section below the timeline remains available and states that public holidays are listed below and not counted as leave. Hover or focus a bar to see the full leave record dates, leave type, and status. Select a month heading to open its detailed month view. |

Leave cells, Year leave bars, day-heading holiday markers, and daily summary cells use a shared positioned tooltip on hover and keyboard focus. Keep dates, leave status, holidays, and the current-day indicator clear at the displayed level of detail. Blank timeline space does not confirm availability.

## Navigation

- Previous and next move by one selected period: one week, one month, three months, or one year.
- **Today** moves to the period containing the current date.
- Switching periods retains the selected date as an anchor. Show the start and end of the displayed range where a month or year label alone would be ambiguous.
- Use the existing UTC date for Today. Keep the period and anchor when switching between Everyone and Teams, but do not save them across reloads.
- Clamp the anchor day when a month or year navigation step reaches a month with fewer days.

## Summaries and coverage

Keep daily counts based on actual dates in Week, Month, and 3 months. Year omits the daily summary row because its columns are too narrow for readable counts; open a month for those counts. Keep coverage watch in Teams only, as defined in [ADR 0003][adr-0003]. Calculate warnings from actual daily overlaps.

The Teams summary counts distinct people in each daily category across the selected period (`Confirmed away` and `Additional pending` in Week, Month, and 3 months; `People with approved leave` and `People with additional pending leave` in Year). A person can appear in both totals when the categories occur on different days. These totals do not represent days or working-day availability.

## Calendar loading

Use the existing monthly request shape for each month that overlaps the displayed period because longer HBHR request ranges have not been verified. Request no more than three months concurrently, with the existing ten-second timeout per request, and skip the calendar request when a selected team has no members. Merge duplicate events, holidays, and validation notes. If any request fails, report the failure for the whole range; do not show a partial result as complete. Cancel obsolete requests and retain the existing scope and stale-result guards.

# Alternatives Considered

| Alternative | Advantages | Why not preferred |
| --- | --- | --- |
| Keep month-only navigation | Preserves the current implementation and request shape | Requires repeated navigation for weekly and longer-term planning. |
| Use full-size daily columns for the entire year | Preserves the Month layout | Produces a very wide, potentially expensive timeline and makes the year difficult to scan. |
| Summarize each month with one marker per person | Keeps the whole year compact | Hides the dates and duration of leave and can suggest simultaneous leave where none exists. |
| Use separate designs for Everyone and Teams | Allows each mode to optimize independently | Makes period navigation and interpretation less consistent between modes. |
| Use fixed calendar quarters for three months | Aligns ranges with reporting quarters | Does not support a rolling three-month view starting with the selected month. |

# Consequences

## Benefits

- Users can move between short-term detail and a longer-term overview without changing the Everyone or Teams workflow.
- Compact daily positioning in Year preserves leave dates and duration while month-level drill-down provides daily counts.
- Shared tooltips keep leave, holiday, and summary details consistent across Week, Month, 3 months, and Year without cluttering Year month headings.
- Teams coverage warnings remain tied to daily overlaps rather than misleading aggregates.

## Limitations and risks

- **Unverified live-account and large-roster behavior**: Longer ranges increase request volume, response size, memory use, and rendering cost. HBHR support for longer request ranges, live multi-account or permission behavior, and large-roster rendering and response times remain unverified in an authorized live account.
- **Unverified Everyone completeness**: As noted in [ADR 0003][adr-0003], unfiltered `/home/get-calendar` completeness across accounts and permission roles remains unverified.
- **Synthetic verification scope**: Automated unit, component, and Playwright browser tests cover date boundaries, leap years, period navigation, Year drill-down, shared tooltips, filtered counts, pending and approved overlap, holidays, partial request failures, mode switching, and larger synthetic rosters using synthetic fixtures without real HR data.
- **UTC date behavior**: The existing UTC date behavior is documented in the [implementation reference][reference]; a change to local-date behavior requires a separate explicit choice.

# Related Documents

- [ADR 0003 — Make Everyone overview the entry point with a switch to Teams][adr-0003]
- [Implementation reference][reference]
- [Extension runtime][architecture]

[adr-0003]: 0003-everyone-overview-entry-point.md
[reference]: ../reference/implementation.md
[architecture]: ../architecture/extension.md
[widget]: ../../src/Widget.tsx
[adapter]: ../../src/adapter.ts
