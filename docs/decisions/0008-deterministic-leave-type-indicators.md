---
type: decision
title: Use deterministic leave-type indicators
description: Derive leave-type colors and labels from normalized recognized names and mark unrecognized descriptions.
status: accepted
created: 2026-12-11
generated: { by: github-copilot, at: "2026-12-11T18:29:08Z" }
---

# Context

Before this decision, [Widget][src-widget] and [styles][src-styles] showed leave status on the timeline without visual leave-type differences:

- In Week, Month, and 3 months views, approved leave blocks show `A` with a solid fill, and pending leave blocks show `P` with a striped fill.
- In Year view, approved leave bars use a solid fill, and pending leave bars use a striped fill.
- The former `leaveTypeLabel` helper extracted a leave type name from recognized HBHR description patterns. It returned an unrecognized description unchanged.

Users needed to hover or focus each cell or bar to see the leave type in its tooltip. Different HBHR organizations can also define custom leave types. Team Leave reads calendar data from both live HBHR endpoints and admin-derived remote files ([ADR 0005][adr-0005]). Because Team Leave has no backend ([ADR 0001][adr-0001]), it cannot synchronize custom color palettes across users.

# Decision

Derive leave-type colors and indicator labels algorithmically from the normalized recognized leave type name. Use an explicit unknown marker for unrecognized event descriptions.

## Normalization and unrecognized descriptions

- Extract the leave type name only when the event description matches a recognized HBHR description pattern.
- Normalize the extracted leave type name with Unicode NFKC, trimmed and collapsed whitespace, and locale-independent lowercase before calculating a color or label.
- Do not hash or derive a leave type from an unrecognized event description, because unrecognized descriptions can contain employee names or other personal text.
- Show an explicit unknown marker (such as a neutral fallback style and `?`) when the description is unrecognized or the extracted type is empty.

## Algorithmic color and label derivation

- Derive the indicator color algorithmically from the normalized recognized leave type name with a deterministic hash function, without a fixed palette or a shared per-user mapping.
- New leave types work automatically without code changes, and existing leave type mappings do not change when new leave types appear.
- Derive the indicator label from the same normalized recognized leave type name so the label and color share one source of truth.
- Use the first letter of each of the first two words, or the first two characters of a single word, as the label.
- Derivation depends only on the normalized recognized leave type name. Matching leave type names produce the same color and label across users and across live HBHR and admin-derived remote calendar sources.

## Status distinction, accessibility, and Year view

- Keep the existing status distinction: approved leave uses a solid fill, and pending leave uses a striped fill.
- Show a legend for the leave types in the displayed calendar, with each type's full name, color, and label.
- Keep meaningful tooltips on hover and keyboard focus that show the date range, leave type, and status.
- Keep accessible labels (`aria-label`), keyboard focusability, and readable contrast between indicator text and cell backgrounds in both light and dark themes.
- Apply the same deterministic leave-type color and solid or striped status pattern to Year view bars ([ADR 0004][adr-0004]), and keep Year view tooltips and accessible labels.

# Alternatives Considered

| Alternative | Benefit | Limitation |
| --- | --- | --- |
| Fixed leave-type palette | Lets authors pick high-contrast colors for known leave types. | Fails or falls back to one color for custom or new HBHR leave types. Slot assignment by encounter order also changes existing mappings when new types appear. |
| Per-user or shared custom color mapping | Lets each user or team choose preferred colors. | Requires extra UI and storage, and breaks consistency across users and sources without a backend. |
| Hash the raw event description | Produces a color for every event without pattern matching. | Hashes employee names when descriptions are unrecognized, and changes colors when formatting differs. |
| Color-only difference with `A` and `P` labels | Keeps existing cell text unchanged. | Relies on color alone to distinguish leave types, which reduces accessibility. |

# Consequences

## Benefits

- Users can identify leave types across Week, Month, 3 months, and Year views without opening every tooltip.
- New or organization-specific leave types work automatically without changing existing type-to-color mappings.
- Matching leave type names look consistent across different users and across live HBHR and admin-derived remote calendar sources.
- Unrecognized event descriptions avoid hashing employee names and show an explicit unknown marker.

## Limitations and risks

- **Color and label collisions**: Different normalized leave type names can produce the same or visually similar colors or the same short label. This design does not guarantee unique indicators; the legend and tooltips show the full names.
- **Normalization and version sensitivity**: Changes to normalization rules or hash parameters in future extension versions can change derived colors and labels. Differences in leave type wording or spelling across HBHR configurations can produce different indicators.
- **Contrast and visual clutter**: Algorithmic colors must keep readable contrast for indicator labels and striped pending fills in both light and dark themes. They must not conflict with the current-day outline or unavailable-coverage markers.
- **Fallback for unrecognized formats**: Unrecognized HBHR description formats show the explicit unknown marker instead of a type-specific color until the parser recognizes the pattern.

## Verification

Verification must cover:

- Unit tests confirm deterministic normalization, stable color and label derivation, and independence from the order in which leave types appear.
- Unit tests confirm that unrecognized event descriptions do not hash employee names and instead produce the explicit unknown marker.
- UI tests confirm consistent indicators across live and remote sources, solid approved fills, striped pending fills, and the legend. They also confirm Year view bar styling, tooltips, keyboard focus, `aria-label` output, and contrast in light and dark themes.

# Related Documents

- [ADR 0001 — Use a browser extension for team leave overlap][adr-0001]
- [ADR 0004 — Add timeline period views][adr-0004]
- [ADR 0005 — Add an alternate remote calendar file source][adr-0005]
- [Implementation reference][ref-impl]
- [Widget][src-widget]
- [Styles][src-styles]
- [Indicator algorithm][src-indicator]

[adr-0001]: 0001-use-browser-extension-for-team-leave.md
[adr-0004]: 0004-add-timeline-period-views.md
[adr-0005]: 0005-remote-calendar-file-source.md
[ref-impl]: ../reference/implementation.md
[src-widget]: ../../src/Widget.tsx
[src-styles]: ../../src/widget.css
[src-indicator]: ../../src/leave-indicator.ts
