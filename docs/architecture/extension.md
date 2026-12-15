---
type: architecture
title: Extension runtime
description: Runtime components, account boundaries and local data ownership.
status: stable
generated: { by: github-copilot, at: "2026-12-15T18:27:00Z" }
---

# Context

HBHR Team Leave is an independent Chrome Manifest V3 extension adding a team timeline to the existing HBHR session. Admin users can also publish the admin calendar to a chosen SharePoint file. It has no backend, automatic shared-team synchronization, telemetry or remote executable code.

The [extension-choice decision][extension-choice] explains why this approach was selected over native/vendor changes, external applications, userscripts and manual reporting. The [remote calendar source decision][remote-source] explains the remote file boundaries, per-workspace storage, automatic fetching, and SharePoint host permissions.

# Responsibilities

| Component | Responsibility |
| --- | --- |
| [Manifest][manifest] | Chrome 120 minimum, `storage`, `declarativeNetRequest` and `scripting` permissions, `optional_host_permissions` for `https://*.sharepoint.com/*`, background service worker, narrow `app.hbhr.io` content-script match, bundled icons |
| [Startup guard][startup] | Document-start masking during deep-link startup; fail open after ten seconds |
| [Content entry][content] | Header link, hash route, asynchronous account verification, native-content restoration and theme/lifecycle reconciliation |
| [React UI][widget] and [styles][styles] | Source switch (**HBHR Calendar** / **Remote Calendar**), team editing, timeline, summaries, coverage display, dialogs and native-style presentation |
| [Adapter][adapter] | Bounded same-origin profile, directory and calendar reads; strict identity and response validation |
| [Remote adapter][remote] | Validation of remote `coverage` and `extracted_on` metadata, `remote-calendar` port client and calendar parsing |
| [Admin publisher][publisher] | Admin publishing dialog, export window configuration and user-triggered update |
| [Service worker][remote-worker] | Opt-in SharePoint access, redirect protection, remote reads, and temporary-tab orchestration for admin publishing |
| [SharePoint access page][sharepoint-access] | Dedicated extension page requesting `optional_host_permissions` for `https://*.sharepoint.com/*` on user click |
| [Domain][domain] | Date-only ranges, unique-person daily approved/pending overlap |
| [Storage][storage] | Local company/user-scoped workspaces, explicit legacy recovery, import validation and cross-tab subscriptions |

# Boundaries

The section lives on the HBHR origin under the `#hbhr-team-leave` hash; it is not a backend route or separate extension tab. It opens on the home route in user mode and on the current admin route in admin mode. The timeline is the same in both modes. In admin mode, **Publish Calendar** left of **Refresh** opens the status dialog, and **Publish Calendar settings** opens the settings dialog. The extension uses the browser's existing session for GET reads on `app.hbhr.io` without extracting cookies or credentials. When **Remote Calendar** is active and optional host permission is granted, the service worker uses `credentials: 'include'` for validated HTTPS `sharepoint.com` and subdomain hosts without extracting cookies or credentials; SharePoint applies its own sharing and authentication settings to each requested link. The optional permission is granted only after user action and remains active until revoked in Chrome extension settings or by uninstalling the extension; removing a saved link does not automatically remove the permission. HBHR permissions remain authoritative; the employee directory stays on HBHR `/people-directory` in both calendar source modes, and remote file access is independent of HBHR access.

The service worker validates `chrome.runtime` senders (`sender.id`, `frameId === 0`, `https://app.hbhr.io` origin), enforces HTTPS `sharepoint.com` and subdomain host validation on the default port (without userinfo; hash fragments are allowed because `fetch` does not send them), always sets `download=1`, installs `declarativeNetRequest` session rules before `fetch` (failing closed if rule installation fails, blocking extension-initiated `xmlhttprequest` redirects outside HTTPS `sharepoint.com` and its subdomains on the default port), still verifies the final `response.url` HTTPS SharePoint host, rejects HTTP errors and HTML responses, and returns only parsed JSON or error messages.

The automatic account boundary is a verified signed-in user ID plus company ID from the authenticated profile response. The profile request runs after the Team Leave page opens in either mode. Its shell states are `resolving`, authentication failure, retryable failure and verification fallback; directory and calendar data do not load before verification. If the company marker is unavailable or the response is unsupported/conflicting, the extension does not guess a company and offers Retry plus an explicit user-managed manual label. Scope changes remount the UI and discard in-memory data; silent server-side switches without page changes remain undetectable and require section re-entry or reload.

The admin publisher uses a separate link in the same workspace. After explicit user action it obtains the admin calendar from HBHR and writes the unmodified events and export metadata to the configured SharePoint file. The worker opens a temporary background SharePoint tab and injects a packaged function into that page. It checks the origin and file path, prevents page-request redirects, and reads back the file before reporting success. HBHR and SharePoint enforce their own permissions.

Shadow DOM isolates styling, not information from the host page. Native main-content children are hidden with prior visibility preserved; header/navigation remain available. Ordinary home does not fetch directory/calendar data for the extension.

Everyone mode requests the calendar without employee IDs after workspace verification and recovery. Teams mode requests only selected IDs and filters the response locally. The Everyone view assumes that HBHR returns the leave visible to the signed-in account; completeness across accounts is not verified.

# Dependencies

React/ReactDOM, TypeScript and Vite produce a bundled IIFE. Vitest/Testing Library and Playwright test with synthetic data. The build workflow produces tested ZIP artifacts. A separate manually triggered release workflow publishes a tagged GitHub Release with a versioned store-ready ZIP, then commits the next patch version. Chrome Web Store publication remains manual. See [build runbook][builds].

# Trade-offs

Local storage avoids a new HR-data backend but does not centrally manage or automatically share teams. Import/export is a user-controlled copy. HBHR DOM and response contracts can change and require adapter updates; the company marker is currently tied to an account-specific Livewire component and has not been validated across every permission/account configuration. Date-only overlap cannot infer partial-day hours, schedules, capacity or holiday eligibility.

Multi-month views (`3 months` and `Year`) reuse the existing monthly `/home/get-calendar` request shape (capped at three concurrent requests) rather than unverified multi-month query ranges, trading extra requests for predictable contract behavior. The `Year` view uses `10 px/day` bars instead of monthly summary markers so leave dates and durations stay visible without an excessively wide grid. Leave-type indicators are derived deterministically on the client from normalized recognized type names (falling back to `?` for unrecognized descriptions) so colors match across users and sources without a shared palette backend or hashing potential personal text in unrecognized descriptions.

# Data Ownership

HBHR owns employee/leave records. The extension parses the profile response off-page, retains only the required user/company IDs for the current scope and discards the HTML and parsed document. It retains directory and calendar data in memory while in use. It stores team definitions, preferences, and the separately configured remote reader and publisher links in unencrypted Chrome local storage under the current verified or manual workspace. Manual labels are user-managed and can be reused by another user in the same browser profile. The links are removable and excluded from team exports. Publishing writes the admin snapshot to the selected SharePoint file; SharePoint controls its sharing, retention and recovery. Browser/network caching is separate. Existing user-only entries are preserved as ambiguous legacy data and copied only after explicit recovery confirmation. Team exports contain employee IDs and source scope, not leave records or file links; they are not anonymous. The [public privacy page][privacy] describes these practices for users.

[extension-choice]: ../decisions/0001-use-browser-extension-for-team-leave.md
[remote-source]: ../decisions/0004-remote-calendar-file-source.md
[manifest]: ../../public/manifest.json
[startup]: ../../public/transition.js
[content]: ../../src/content.tsx
[widget]: ../../src/Widget.tsx
[styles]: ../../src/widget.css
[adapter]: ../../src/adapter.ts
[remote]: ../../src/remote.ts
[publisher]: ../../src/AdminPublisher.tsx
[remote-worker]: ../../public/remote-worker.js
[sharepoint-access]: ../../public/sharepoint-access.html
[domain]: ../../src/domain.ts
[storage]: ../../src/storage.ts
[builds]: ../runbooks/builds.md
[privacy]: ../../store-assets/privacy.html