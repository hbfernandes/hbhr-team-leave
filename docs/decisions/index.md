# Decisions

## Current

- [0001 — Use a browser extension for team leave overlap][adr-0001] — Choose a local Chrome extension over external applications, scripts and manual reporting for custom-team leave visibility.
- [0002 — Scope workspaces by authenticated company and user identity][adr-0002] — Require strict profile evidence, company-and-user storage scopes and explicit legacy recovery.
- [0003 — Make Everyone overview the entry point with a switch to Teams][adr-0003] — Make the Everyone overview the default Team Leave entry point alongside a mode switch to local Teams, without monthly summary counters, coverage watch, or a collapse control.
- [0004 — Add timeline period views][adr-0004] — Add week, month, three-month and year views for the Everyone and Teams timelines.
- [0005 — Add an alternate remote calendar file source][adr-0005] — Add an optional remote SharePoint calendar JSON file source alongside the live HBHR calendar, with per-workspace link and source persistence, automatic fetch on entry or switch, cross-tenant optional host permission, metadata validation, and coverage display.
- [0006 — Publish the admin calendar to SharePoint][adr-0006] — Publish the admin leave calendar from the Team Leave page in admin mode, using a Publish Calendar settings dialog for the SharePoint link and a Publish Calendar status dialog for the update, with verified read-back.
- [0007 — Use one Team Leave entry in both HBHR modes][adr-0007] — Use the Team Leave header entry as the only entry point in both user and admin modes.
- [0008 — Use deterministic leave-type indicators][adr-0008] — Derive leave-type colors and labels from normalized recognized names and mark unrecognized descriptions.
- [0009 — Use multi-select filters in Everyone mode][adr-0009] — Use temporary checkbox dropdowns with OR-within-filter and AND-across-filter matching for Everyone-mode Department, Manager, and Region filters.

[adr-0001]: 0001-use-browser-extension-for-team-leave.md
[adr-0002]: 0002-authenticated-company-user-scope.md
[adr-0003]: 0003-everyone-overview-entry-point.md
[adr-0004]: 0004-add-timeline-period-views.md
[adr-0005]: 0005-remote-calendar-file-source.md
[adr-0006]: 0006-publish-admin-calendar-to-sharepoint.md
[adr-0007]: 0007-unify-team-leave-navigation.md
[adr-0008]: 0008-deterministic-leave-type-indicators.md
[adr-0009]: 0009-use-multi-select-filters-in-everyone-mode.md
