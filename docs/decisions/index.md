# Decisions

## Current

- [0001 — Use a browser extension for team leave overlap][adr-0001] — Choose a local Chrome extension over external applications, scripts and manual reporting for custom-team leave visibility.
- [0002 — Scope workspaces by authenticated company and user identity][adr-0002] — Require strict profile evidence, company-and-user storage scopes and explicit legacy recovery.
- [0003 — Make Everyone overview the entry point with a switch to Teams][adr-0003] — Use unfiltered `/home/get-calendar` queries for an Everyone overview alongside local Teams, without org-wide coverage watch.
- [0004 — Add an alternate remote calendar file source][adr-0004] — Add an optional remote SharePoint calendar JSON file source alongside the live HBHR calendar using an MV3 service worker and optional host permissions.
- [0005 — Publish the admin calendar to SharePoint][adr-0005] — Publish the admin leave calendar from the unified Team Leave page to a SharePoint file via a temporary tab and verified read-back.

[adr-0001]: 0001-use-browser-extension-for-team-leave.md
[adr-0002]: 0002-authenticated-company-user-scope.md
[adr-0003]: 0003-everyone-overview-entry-point.md
[adr-0004]: 0004-remote-calendar-file-source.md
[adr-0005]: 0005-publish-admin-calendar-to-sharepoint.md
