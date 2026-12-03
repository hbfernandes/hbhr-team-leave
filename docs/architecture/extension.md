---
type: architecture
title: Extension runtime
description: Runtime components, account boundaries and local data ownership.
status: stable
generated: { by: github-copilot, at: "2026-12-03T16:37:00Z" }
---

# Context

HBHR Team Leave is an independent Chrome Manifest V3 extension adding a read-only team timeline to the existing HBHR session. It has no service worker, backend, automatic shared-team synchronization, telemetry or remote executable code.

The [extension-choice decision][extension-choice] explains why this approach was selected over native/vendor changes, external applications, userscripts and manual reporting.

# Responsibilities

| Component | Responsibility |
| --- | --- |
| [Manifest][manifest] | Chrome 120 minimum, storage permission, narrow app.hbhr.io content-script match, bundled icons |
| [Startup guard][startup] | Document-start masking during deep-link startup; fail open after ten seconds |
| [Content entry][content] | Header link, hash route, asynchronous account verification, native-content restoration and theme/lifecycle reconciliation |
| [React UI][widget] and [styles][styles] | Team editing, timeline, summaries, dialogs and native-style presentation |
| [Adapter][adapter] | Bounded same-origin profile, directory and calendar reads; strict identity and response validation |
| [Domain][domain] | Date-only ranges, unique-person daily approved/pending overlap |
| [Storage][storage] | Local company/user-scoped workspaces, explicit legacy recovery, import validation and cross-tab subscriptions |

# Boundaries

The section lives on the HBHR origin at `/#hbhr-team-leave`; it is not a backend route or separate extension tab. The extension uses the browser's existing session for GET reads without extracting cookies or credentials. HBHR permissions remain authoritative.

The automatic account boundary is a verified signed-in user ID plus company ID from the authenticated profile response. The profile request runs only after the Team Leave section becomes active. Its shell states are `resolving`, authentication failure, retryable failure and verification fallback; directory and calendar data do not load before verification. If the company marker is unavailable or the response is unsupported/conflicting, the extension does not guess a company and offers Retry plus an explicit user-managed manual label. Scope changes remount the UI and discard in-memory data; silent server-side switches without page changes remain undetectable and require section re-entry or reload.

Shadow DOM isolates styling, not information from the host page. Native main-content children are hidden with prior visibility preserved; header/navigation remain available. Ordinary home does not fetch directory/calendar data for the extension.

Everyone mode requests the calendar without employee IDs after workspace verification and recovery. Teams mode requests only selected IDs and filters the response locally. The Everyone view assumes that HBHR returns the leave visible to the signed-in account; completeness across accounts is not verified.

# Dependencies

React/ReactDOM, TypeScript and Vite produce a bundled IIFE. Vitest/Testing Library and Playwright test with synthetic data. The build workflow produces tested ZIP artifacts. A separate manually triggered release workflow publishes a tagged GitHub Release with a versioned store-ready ZIP, then commits the next patch version. Chrome Web Store publication remains manual. See [build runbook][builds].

# Trade-offs

Local storage avoids a new HR-data backend but does not centrally manage or automatically share teams. Import/export is a user-controlled copy. HBHR DOM and response contracts can change and require adapter updates; the company marker is currently tied to an account-specific Livewire component and has not been validated across every permission/account configuration. Date-only overlap cannot infer partial-day hours, schedules, capacity or holiday eligibility.

# Data Ownership

HBHR owns employee/leave records. The extension parses the profile response off-page, retains only the required user/company IDs for the current scope and discards the HTML and parsed document. It retains normalized directory/calendar data in memory and persists only team definitions/preferences under `hbhr:workspace:hbhr:company:<companyId>:user:<userId>` for automatic accounts, or an explicit manual scope. Browser/network caching is separate. Existing user-only entries are preserved as ambiguous legacy data and copied only after explicit recovery confirmation; invalid entries are never replaced by defaults. Exported definitions contain employee IDs and source scope, not leave records; exports are not anonymous. The [public privacy page][privacy] describes these practices for users.

[extension-choice]: ../decisions/0001-use-browser-extension-for-team-leave.md
[manifest]: ../../public/manifest.json
[startup]: ../../public/transition.js
[content]: ../../src/content.tsx
[widget]: ../../src/Widget.tsx
[styles]: ../../src/widget.css
[adapter]: ../../src/adapter.ts
[domain]: ../../src/domain.ts
[storage]: ../../src/storage.ts
[builds]: ../runbooks/builds.md
[privacy]: ../../store-assets/privacy.html