---
type: decision
title: Add an alternate remote calendar file source
description: Add an optional remote SharePoint calendar JSON file source alongside the live HBHR calendar, with per-workspace link and source persistence, automatic fetch on entry or switch, cross-tenant optional host permission, metadata validation, and coverage display.
status: accepted
created: 2026-12-04
generated: { by: github-copilot, at: "2026-12-15T18:27:00Z" }
---

# Context

Team Leave previously read leave records only from the same-origin HBHR `/home/get-calendar` endpoint through [`adapter.ts`][src-adapter], while employee records come from `/people-directory`. Users need a UI switch between the live HBHR calendar (**HBHR Calendar**), and an alternate remote shared calendar JSON file (**Remote Calendar**), such as a SharePoint sharing link, without losing their workspace settings across reloads or being blocked by a single SharePoint tenant or link format.

The employee directory must remain HBHR `/people-directory`. Account identity verification (`GET /user/settings/profile`), company-and-user workspace scoping (`hbhr:company:<companyId>:user:<userId>`), explicit manual fallback scoping (`hbhr:manual:<label>`), and local-only storage from [ADR 0002][adr-0002] stay unchanged. Export or write-back of the remote file is out of scope for this decision; admin-mode SharePoint publishing was later added in [ADR 0005][adr-0005].

The remote file uses the same structure as the HBHR calendar response (`success: true`, `calendar_data: [...]`), and adds top-level `coverage.start` (date-only string), `coverage.end` (date-only string), and `extracted_on` (UTC timestamp). The [`parseCalendar`][src-adapter] function ignores these added top-level fields.

Manual tests verified these facts for one signed-in SharePoint account and one SharePoint link on `pentahocloud.sharepoint.com`:

- From a signed-in SharePoint page, a share link with `download=1` returned JSON.
- From the HBHR page, `fetch` to that SharePoint link was blocked by CORS.
- A Manifest V3 extension service worker with Chrome `host_permissions` for the SharePoint tenant, `credentials: 'include'`, and the same signed-in browser session fetched the file with 306 entries.
- A live signed-in test with the `declarativeNetRequest` session rule also read that tested `download=1` link on `pentahocloud.sharepoint.com`.

These tests did not verify expired sessions, denied users, conditional access, enterprise browser policies, other SharePoint tenants, other SharePoint link formats, OneDrive links, or long-term link stability.

# Decision

Add a **Remote Calendar** calendar source option alongside **HBHR Calendar** in Team Leave, using an opt-in Manifest V3 service worker for cross-origin reads across SharePoint tenants, per-workspace persistence of the selected source and validated SharePoint link, automatic fetching when **Remote Calendar** is active, strict metadata validation, and explicit coverage display.

## UI source switch and scope boundaries

- Provide a UI control in Team Leave to switch the calendar source between **HBHR Calendar** and **Remote Calendar**.
- Keep the employee directory on HBHR `/people-directory` in both modes.
- Keep the verified HBHR scope (`hbhr:company:<companyId>:user:<userId>`) or explicit manual scope (`hbhr:manual:<label>`) as the workspace boundary. Do not treat access to a remote file as proof of HBHR access or company identity.
- Follow the **Everyone** handling for unknown employee IDs in the remote file, and show a warning that the remote file scope is independent of the HBHR directory.
- Do not implement remote file export or write-back.

## Per-workspace storage, source selection, and automatic fetching

- Store the selected calendar source (**HBHR Calendar** or **Remote Calendar**) in Chrome local extension storage (`chrome.storage.local`, not Chrome Sync) under the active workspace preferences for both verified company-and-user workspaces (`hbhr:company:<companyId>:user:<userId>`) and manual-labeled workspaces (`hbhr:manual:<label>`). Workspaces without a saved selection default to **HBHR Calendar**.
- Store a successfully connected and validated SharePoint link in `chrome.storage.local` under the active workspace for both verified and manual workspaces. Save the link only after a **Connect** (or **Refresh**) fetch succeeds and passes URL, host, content, and calendar metadata validation; do not save unvalidated or failed links.
- Restore the saved source and saved link when the workspace loads. When **Remote Calendar** is restored on entry, or when the user switches from **HBHR Calendar** to **Remote Calendar**, automatically fetch the saved link for that workspace if one exists. If no saved link exists, send no network request.
- Opening **Remote Calendar settings** does not change the active source or fetch a file.
- Selecting **Connect** (or **Connect and use Remote Calendar**) validates and fetches the entered link, saves it to the active workspace (replacing any previous saved link), and sets **Remote Calendar** as active. Selecting **Refresh** reloads the HBHR directory and re-fetches the connected remote file.
- Provide an explicit remove action so the user can delete the saved link from the active workspace.
- Switching away from **Remote Calendar** to **HBHR Calendar** aborts any active remote fetch and clears in-memory remote calendar data, error state, and refresh state, while keeping the saved link in `chrome.storage.local`.
- Keep fetched remote leave records and holiday data in memory only while **Remote Calendar** is active. Do not persist remote calendar data in local storage, and exclude both the selected source and the saved remote link from team workspace exports.

## Optional SharePoint permission across tenants and link validation

- Declare `https://*.sharepoint.com/*` in `optional_host_permissions` in [`manifest.json`][manifest]. Users who stay on **HBHR Calendar** see no added host permission prompt.
- Use the **Allow SharePoint access** button and the separate [`sharepoint-access.html`][sharepoint-access] page to request `chrome.permissions.request` for `https://*.sharepoint.com/*` only after explicit user action. Once granted, the permission remains active until the user revokes it in Chrome extension settings or uninstalls the extension; removing or replacing a saved link does not automatically revoke the permission.
- Accept valid HTTPS URLs on `sharepoint.com` and its subdomains on the default port (without userinfo; hash fragments are allowed because `fetch` does not send them), across SharePoint tenants and without fixed origin (`pentahocloud.sharepoint.com`) or narrow (`/:u:/s/` and `e`) link-format restrictions.
- Always set `download=1` on the request URL.
- Reject non-HTTPS URLs, non-default ports, non-SharePoint hosts (including OneDrive personal hosts), and malformed URLs.

## Metadata validation and coverage display

- Require valid top-level metadata when **Remote Calendar** is active: `coverage.start` and `coverage.end` as valid `YYYY-MM-DD` dates with `coverage.start <= coverage.end`, and `extracted_on` as a valid UTC ISO 8601 timestamp. Reject missing or malformed metadata as an error instead of ignoring it.
- Display `coverage.start`, `coverage.end`, and `extracted_on` in the UI whenever **Remote Calendar** is active.
- Compare the selected timeline range (Week, Month, 3 months, or Year) against `coverage.start` and `coverage.end`. Mark uncovered dates as unavailable (outside file coverage), never as zero leave or complete coverage, and exclude them from summaries, holiday markers, and warning thresholds.
- Include the active calendar source in request keys, cancellation guards, and stale-result checks so responses never render across source switches.

## Transport and message security

- Use a minimal Manifest V3 background service worker ([`remote-worker.js`][remote-worker]) over a `remote-calendar` runtime port to run cross-origin `GET` requests with `credentials: 'include'` and `cache: 'no-store'` only when **Remote Calendar** is requested.
- Treat authentication sessions and Chrome host permissions as primary design risks:
  - Do not request broad host permissions such as `<all_urls>` or `*://*/*`, and do not fetch arbitrary user-supplied URLs.
  - Declare `declarativeNetRequest` in [`manifest.json`][manifest]. Before running `fetch`, verify `chrome.permissions.contains` and install `chrome.declarativeNetRequest.updateSessionRules` session rules scoped to extension-initiated `xmlhttprequest` requests (`initiatorDomains: [chrome.runtime.id]`, `resourceTypes: ['xmlhttprequest']`): a priority-1 rule blocks all such requests, and a priority-2 rule allows only HTTPS `sharepoint.com` and its subdomains on the default port. Fail closed: if rule installation fails, return an error without fetching.
  - Enforce a 20-second timeout and a 10 MiB size limit. Verify that the final `response.url` uses HTTPS on `sharepoint.com` or a subdomain on the default port, and reject HTTP errors, HTML responses, and invalid JSON without restricting accepted successful responses to `application/json` or `application/octet-stream`; the payload still must pass JSON and calendar metadata validation.
  - Validate `chrome.runtime` message senders in [`remote-worker.js`][remote-worker] (`sender.id`, `frameId === 0`, `https://app.hbhr.io` origin) so only extension content scripts on `https://app.hbhr.io/*` can trigger a fetch or open the access page.
  - Return only parsed calendar JSON or structured error messages. Never return cookies, request headers, tokens, or raw HTML error pages.
  - Treat login redirects, HTML responses, HTTP 401/403 status codes, and network or timeout errors as explicit authentication or access failures. Never fall back to live or empty calendar data on error.

# Alternatives Considered

| Alternative | Advantages | Why not selected |
| --- | --- | --- |
| Fetch directly from the `app.hbhr.io` content script | No service worker or host permissions needed | Blocked by browser CORS policy on cross-origin SharePoint links |
| Request `<all_urls>` or `*://*/*` optional permissions | Supports any HTTPS hosting location | Creates excessive permission scope, store-review risk, and cross-origin data-exposure risk |
| Restrict to `pentahocloud.sharepoint.com` and `/:u:/s/` + `e` links | Limits host permission to one tenant and link shape | Blocks users on other SharePoint tenants and other SharePoint link formats |
| Local file upload only (`<input type="file">`) | No network permissions or session coupling | Requires manual download and file selection on every update instead of reading a shared remote file |
| Reuse `parseCalendar` without metadata checks | Minimal parser changes | Silently drops `coverage` and `extracted_on`, risking presentation of stale or partial snapshots as complete |
| Add a backend proxy service | Centralizes authentication and caching | Violates [ADR 0001][adr-0001] and [ADR 0002][adr-0002] no-backend and local-session boundaries |
| Keep the remote URL in memory only, or persist only in verified workspaces | Avoids storing SharePoint links on disk or under manual labels | Forces users to re-enter the SharePoint link after reloads or source switches |
| Always start with **HBHR Calendar**, or restore **Remote Calendar** without auto-fetching | Avoids an automatic remote request on entry or switch | Fails to retain the user's source choice or requires extra clicks before the calendar is usable |
| Include saved links in workspace exports | Lets users share the remote link alongside teams | Increases accidental sharing of sensitive SharePoint links outside authorized recipients |
| Automatically revoke optional host permission when a link is removed | Removes unused host access automatically | Triggers repeated permission prompts and does not match Chrome optional permission behavior |

# Consequences

## Benefits

- Users across SharePoint tenants can view a shared remote calendar snapshot in the existing timeline UI without leaving HBHR or running a backend service.
- Using `optional_host_permissions` for `https://*.sharepoint.com/*` on opt-in avoids extra permission prompts for users who only use **HBHR Calendar**.
- Persisting the selected source and validated link per workspace enables seamless reloads and one-step switching from **HBHR Calendar** to **Remote Calendar**, while keeping **HBHR Calendar** as the default for workspaces without a saved selection.
- Keeping fetched remote leave records in memory only while active, and excluding both the selected source and saved link from exports, preserves existing HR-data and export boundaries.
- Visible `coverage.start`, `coverage.end`, and `extracted_on` values, together with unavailable markers for uncovered dates, prevent users from mistaking a partial or old snapshot for zero leave or live HBHR data.
- Restricting hosts to HTTPS `sharepoint.com` and its subdomains, installing `declarativeNetRequest` redirect rules, checking senders, and enforcing size and time limits reduce data-leakage and permission risks.

## Limitations and risks

- **Unencrypted local storage of sensitive links**: A SharePoint sharing link can be sensitive because it may grant or point to file access. Chrome local extension storage is not encrypted, so anyone with access to the local browser profile can read saved links until the user explicitly removes them or clears browser profile data.
- **Shared browser profile risk for manual labels**: A manual workspace label (`hbhr:manual:<label>`) is user-managed rather than verified against HBHR account identity. Another user in the same browser profile who enters the same manual label can reuse that workspace and access its saved SharePoint link.
- **Automatic cross-origin fetch when Remote Calendar is active**: Restoring a workspace with **Remote Calendar** saved, or switching from **HBHR Calendar** to **Remote Calendar**, immediately sends a `GET` request to the saved SharePoint link if one exists.
- **Persistent optional permission**: Once granted, `https://*.sharepoint.com/*` access applies to SharePoint subdomains until the user revokes it in Chrome extension settings or uninstalls the extension.
- **Permission and policy impact**: Adding a service worker, `declarativeNetRequest`, and `optional_host_permissions` increases the extension permission footprint beyond `storage`, which can affect Chrome Web Store review and enterprise browser policies.
- **Unverified session, tenant, and link behavior**: Only one signed-in SharePoint account and one `pentahocloud.sharepoint.com` `download=1` link format have live verification evidence. SharePoint applies its own sharing and authentication settings to each link, so access behavior depends on SharePoint configuration. In synthetic Chrome tests, allowed same-origin redirects worked and a cross-origin redirect never reached the local destination. However, if an expired session redirects cross-origin outside `*.sharepoint.com`, the `declarativeNetRequest` session rule blocks the redirect and `fetch` fails with a generic connection or sign-in error rather than a specific login-redirect message. Expired sessions, denied users, conditional access, other tenants, OneDrive links, and link-format changes remain unverified in live environments.
- **Permission independence**: Access to a shared file does not equal HBHR access. A snapshot can include leave for employees absent from the user's HBHR directory, or omit recent HBHR changes.

# Related Documents

- [ADR 0001 — Use a browser extension for team leave overlap][adr-0001]
- [ADR 0002 — Scope workspaces by authenticated company and user identity][adr-0002]
- [ADR 0005 — Publish the admin calendar to SharePoint][adr-0005]
- [Runtime architecture][arch-extension]
- [Implementation reference][ref-impl]
- [Privacy policy][privacy]
- [Manifest][manifest]
- [Adapter][src-adapter]
- [Remote adapter][src-remote]
- [Service worker][remote-worker]
- [SharePoint access page][sharepoint-access]
- [Widget][src-widget]

[adr-0001]: 0001-use-browser-extension-for-team-leave.md
[adr-0002]: 0002-authenticated-company-user-scope.md
[adr-0005]: 0005-publish-admin-calendar-to-sharepoint.md
[arch-extension]: ../architecture/extension.md
[ref-impl]: ../reference/implementation.md
[privacy]: ../../store-assets/privacy.html
[manifest]: ../../public/manifest.json
[src-adapter]: ../../src/adapter.ts
[src-remote]: ../../src/remote.ts
[remote-worker]: ../../public/remote-worker.js
[sharepoint-access]: ../../public/sharepoint-access.html
[src-widget]: ../../src/Widget.tsx
