---
type: architecture
title: Extension runtime
description: Runtime components, account boundaries and local data ownership.
status: stable
generated: { by: github-copilot, at: "2026-12-04T17:54:31Z" }
---

# Context

HBHR Team Leave is an independent Chrome Manifest V3 extension adding a read-only team timeline to the existing HBHR session. It has no backend, automatic shared-team synchronization, telemetry or remote executable code. It includes a minimal background service worker used for opt-in SharePoint access and remote calendar file reads when **Remote file** is selected or restored.

The [extension-choice decision][extension-choice] explains why this approach was selected over native/vendor changes, external applications, userscripts and manual reporting. The [remote calendar source decision][remote-source] explains the remote file boundaries, per-workspace storage, automatic fetching, and SharePoint host permissions.

# Responsibilities

| Component | Responsibility |
| --- | --- |
| [Manifest][manifest] | Chrome 120 minimum, `storage` and `declarativeNetRequest` permissions, `optional_host_permissions` for `https://*.sharepoint.com/*`, background service worker, narrow `app.hbhr.io` content-script match, bundled icons |
| [Startup guard][startup] | Document-start masking during deep-link startup; fail open after ten seconds |
| [Content entry][content] | Header link, hash route, asynchronous account verification, native-content restoration and theme/lifecycle reconciliation |
| [React UI][widget] and [styles][styles] | Source switch (**Live HBHR** / **Remote file**), team editing, timeline, summaries, coverage display, dialogs and native-style presentation |
| [Adapter][adapter] | Bounded same-origin profile, directory and calendar reads; strict identity and response validation |
| [Remote adapter][remote] | Validation of remote `coverage` and `extracted_on` metadata, `remote-calendar` port client and calendar parsing |
| [Service worker][remote-worker] | Opt-in SharePoint access tab opening, extension-initiated `declarativeNetRequest` redirect protection (fail closed) and cross-origin `GET` reads (`credentials: 'include'`) for validated HTTPS links on `sharepoint.com` and its subdomains on the default port (with `download=1` always set) |
| [SharePoint access page][sharepoint-access] | Dedicated extension page requesting `optional_host_permissions` for `https://*.sharepoint.com/*` on user click |
| [Domain][domain] | Date-only ranges, unique-person daily approved/pending overlap |
| [Storage][storage] | Local company/user-scoped workspaces, explicit legacy recovery, import validation and cross-tab subscriptions |

# Boundaries

The section lives on the HBHR origin at `/#hbhr-team-leave`; it is not a backend route or separate extension tab. The extension uses the browser's existing session for GET reads on `app.hbhr.io` without extracting cookies or credentials. When **Remote file** is active and optional host permission is granted, the service worker uses `credentials: 'include'` for validated HTTPS `sharepoint.com` and subdomain hosts without extracting cookies or credentials; SharePoint applies its own sharing and authentication settings to each requested link. The optional permission is granted only after user action and remains active until revoked in Chrome extension settings or by uninstalling the extension; removing a saved link does not automatically remove the permission. HBHR permissions remain authoritative; the employee directory stays on HBHR `/people-directory` in both modes, and remote file access is independent of HBHR access.

The service worker validates `chrome.runtime` senders (`sender.id`, `frameId === 0`, `https://app.hbhr.io` origin), enforces HTTPS `sharepoint.com` and subdomain host validation on the default port (without userinfo; hash fragments are allowed because `fetch` does not send them), always sets `download=1`, installs `declarativeNetRequest` session rules before `fetch` (failing closed if rule installation fails, blocking extension-initiated `xmlhttprequest` redirects outside HTTPS `sharepoint.com` and its subdomains on the default port), still verifies the final `response.url` HTTPS SharePoint host, rejects HTTP errors and HTML responses, and returns only parsed JSON or error messages.

The automatic account boundary is a verified signed-in user ID plus company ID from the authenticated profile response. The profile request runs only after the Team Leave section becomes active. Its shell states are `resolving`, authentication failure, retryable failure and verification fallback; directory and calendar data do not load before verification. If the company marker is unavailable or the response is unsupported/conflicting, the extension does not guess a company and offers Retry plus an explicit user-managed manual label. Scope changes remount the UI and discard in-memory data; silent server-side switches without page changes remain undetectable and require section re-entry or reload.

Shadow DOM isolates styling, not information from the host page. Native main-content children are hidden with prior visibility preserved; header/navigation remain available. Ordinary home does not fetch directory/calendar data for the extension.

Everyone mode requests the calendar without employee IDs after workspace verification and recovery. Teams mode requests only selected IDs and filters the response locally. The Everyone view assumes that HBHR returns the leave visible to the signed-in account; completeness across accounts is not verified.

# Dependencies

React/ReactDOM, TypeScript and Vite produce a bundled IIFE. Vitest/Testing Library and Playwright test with synthetic data. The build workflow produces tested ZIP artifacts. A separate manually triggered release workflow publishes a tagged GitHub Release with a versioned store-ready ZIP, then commits the next patch version. Chrome Web Store publication remains manual. See [build runbook][builds].

# Trade-offs

Local storage avoids a new HR-data backend but does not centrally manage or automatically share teams. Import/export is a user-controlled copy. HBHR DOM and response contracts can change and require adapter updates; the company marker is currently tied to an account-specific Livewire component and has not been validated across every permission/account configuration. Date-only overlap cannot infer partial-day hours, schedules, capacity or holiday eligibility.

# Data Ownership

HBHR owns employee/leave records. The extension parses the profile response off-page, retains only the required user/company IDs for the current scope and discards the HTML and parsed document. It retains normalized directory/calendar data—and fetched remote calendar data while **Remote file** is active—in memory only, discarding them on source switch, scope change or reload. It persists team definitions/preferences and (per [ADR 0005][remote-source]) a successfully connected, validated remote SharePoint link in unencrypted Chrome local storage scoped under the current workspace—either verified company and user (`hbhr:company:<companyId>:user:<userId>`) or user-managed manual label (`hbhr:manual:<label>`). Manual labels are user-managed and can be reused by another user in the same browser profile. Saved links remain scoped, excluded from exports and removable via an explicit remove action. Per [ADR 0005][remote-source], the selected source is stored in the workspace; workspaces without a selection default to **Live HBHR**. Restoring or switching to **Remote file** automatically fetches the saved link if one exists, and sends no request if none exists. Opening settings does not change the source or fetch. Switching away aborts any active remote fetch and clears remote calendar data while keeping the saved link in local storage. No remote file export is implemented. Browser/network caching is separate. Existing user-only entries are preserved as ambiguous legacy data and copied only after explicit recovery confirmation; invalid entries are never replaced by defaults. Exported definitions contain employee IDs and source scope, not leave records or remote links; exports are not anonymous. The [public privacy page][privacy] describes these practices for users.

[extension-choice]: ../decisions/0001-use-browser-extension-for-team-leave.md
[remote-source]: ../decisions/0005-remote-calendar-file-source.md
[manifest]: ../../public/manifest.json
[startup]: ../../public/transition.js
[content]: ../../src/content.tsx
[widget]: ../../src/Widget.tsx
[styles]: ../../src/widget.css
[adapter]: ../../src/adapter.ts
[remote]: ../../src/remote.ts
[remote-worker]: ../../public/remote-worker.js
[sharepoint-access]: ../../public/sharepoint-access.html
[domain]: ../../src/domain.ts
[storage]: ../../src/storage.ts
[builds]: ../runbooks/builds.md
[privacy]: ../../store-assets/privacy.html