---
type: reference
title: Implementation reference
description: Current UI behavior, HBHR contracts, storage limits and validation evidence.
status: stable
last_reviewed: 2026-12-11
generated: { by: github-copilot, at: "2026-12-11T18:38:22Z" }
---

# Facts

## Navigation and lifecycle

- Chrome Manifest V3; `storage`, `declarativeNetRequest` and `scripting` permissions, `optional_host_permissions` for `https://*.sharepoint.com/*`, and background service worker `remote-worker.js`. Two bundled content scripts match `https://app.hbhr.io/*`.
- Team Leave header link is added after My Docs, or My Info if My Docs is absent. It uses native active-state markup in user and admin modes. It is shown in both modes. On admin paths the **Publish Calendar** and **Publish Calendar settings** buttons are shown only when the admin toggle is checked.
- In user mode, rendering requires `/`, `/home` or `/home/`, hash `#hbhr-team-leave` and the `.user-dashboard-grid` landmark. In admin mode, rendering requires an `/admin` path, the same hash, the checked admin toggle and the main content container. The timeline is the same in both modes. Other pages can have the header link without mounting the UI.
- The main-content section uses Shadow DOM and 24px top, 18px side and 60px bottom host padding. Native content is hidden, not removed; browser history restores visibility and title. No extra Back to dashboard link.
- Ordinary home makes no extension directory/calendar reads. Primary home clicks switch without a document reload; modified clicks retain normal link behavior.
- Document-start guard hides native main content during startup, retaining header/navigation. Mounting releases it; ten-second fail-open avoids permanently hiding a changed host layout.
- Team Leave mounts a verification shell first, then requests `GET /user/settings/profile` only while the section is active. Profile verification is cancellable, request-deduplicated during reconciliation and guarded against late responses. Authentication failures require sign-in; timeout/network/server failures offer Retry; missing/conflicting/unsupported company identity offers Retry plus explicit manual fallback. Directory/calendar requests begin only after verified or explicitly manual startup.
- DOM/theme/navigation reconciliation handles dashboard replacement and page lifecycle. It is not a background polling service. Section re-entry and restored-page lifecycle reverify; a silent server-side account switch without a page signal is not continuously monitored.

## Teams and display

- Team Leave opens in **Everyone** mode. A segmented control switches to **Teams**; the last selected team remains saved. The Teams settings button opens the selected team editor, or the create team dialog if no team is selected, without changing the current view. Mode and overview filters are not saved.
- Everyone shows a timeline and counts for the visible roster, without Teams summary counters, coverage watch or its threshold. Name search and department, manager, and region filters also filter the counts. Calendar members absent from the directory are shown as unknown and reported when their leave intersects the displayed period, including those with hidden pending leave; metadata filters exclude them.
- An empty cell does not confirm availability. Everyone assumes that the unfiltered calendar includes leave visible to the account; completeness is not verified for all accounts.
- Create, edit, rename and delete teams; deletion asks for confirmation. One employee can belong to multiple teams.
- Text search is trimmed, case-insensitive **name-only** substring matching. In Everyone, Department, Manager and Region use multi-select filters. A match needs any selected value within each filter and must meet all active filters and the search. No selections means all values. Selected values remain removable if a directory refresh removes them. Team editor filters remain single-select.
- Matching selected employees appear first under **Selected members**, followed by a divider and **Other employees**. Filters also apply to selected employees; no hidden member is automatically removed. Missing saved IDs remain preserved with a warning; directory-only picker rows cannot individually remove unresolved IDs.
- Defaults: Everyone mode, Month period, **HBHR Calendar** calendar source, no selected team, pending off and warning threshold 3. Threshold accepts integers 1–1000. Selected team, pending, threshold, and calendar source persist; period, anchor date, and mode do not. The view always stays expanded, including when a saved workspace has a legacy collapsed preference.
- Both modes offer Week, Month, 3 months and Year. Weeks run Monday–Sunday; three months start with the anchor month; years run January–December. Previous/next move by the selected period, and Today uses the current UTC date. Switching periods and modes keeps the anchor date; month or year navigation clamps the day when necessary. Year month headings open that month.
- The current UTC day's column has a stronger amber outline spanning its day header, member rows and daily summary, with a brighter border in dark theme. The header carries `aria-current="date"`. In Year, a narrower outline marks the exact day across the timeline. The outline stays behind the sticky employee names during horizontal scrolling. It updates on render and does not change leave/holiday shading or intercept cell tooltips.
- Leave indicators derive a color and short label from the recognized type name. Approved indicators have a solid fill; optional pending indicators have a striped fill in the same color. Approved leave has priority when both occur for a person/day. The centered legend above the timeline lists the leave types currently shown, sorted by name. Year bars use the same colors and fills, without short labels. Leave tooltips show the date, leave type and status on hover or keyboard focus.
- Type extraction recognizes admin descriptions ending in `on leave [type]` and descriptions beginning with `You are on`. It also recognizes possessive descriptions and descriptions with a matching directory name followed by `is on`. It keeps the rest of the type name unchanged, including `leave` at the end. Unrecognized descriptions (including malformed `You are on leave [...]` strings) keep their original tooltip, use the neutral `?` indicator (`Unknown leave type` in the legend), and are not hashed. Leave cells and summary cells use a help cursor.
- The [indicator algorithm][leave-indicator] applies Unicode NFKC, trims and collapses whitespace, and converts the type name to lowercase. It hashes the UTF-8 bytes with 32-bit FNV-1a, then derives hue, saturation and lightness from the hash. Text uses black or white for at least 4.5:1 contrast against the solid fill. Stripes blend the fill toward the opposite extreme to keep that contrast. The first letters of two words, or first two characters of one word, form the label. Color and label collisions are possible. Matching names use the same indicators across sources and users with the same algorithm version. Different wording or spelling can produce different indicators. See [ADR 0008][adr-0008].
- Daily summary always shows approved and additional pending counts, even when pending blocks are hidden. Each person counts once per date, and additional pending excludes people approved that same date. The hover and keyboard-focus tooltip explains counts and includes H when a holiday is present.
- **Show pending** changes pending-block visibility and includes additional pending in warning thresholds; it does not suppress pending summary counts.
- Year uses a horizontally scrollable daily timeline at 10 pixels per day. Each bar shows a contiguous visible part of a leave record; the full record dates, leave type and status appear on hover or keyboard focus. The accessible label also identifies the employee. Approved leave takes precedence on overlapping days, and pending bars follow **Show pending**. Bars are clipped to the selected year. Year has no daily summary row; open a month for daily counts.
- Teams **Confirmed away** and **Additional pending** count distinct people appearing in each daily category across the selected period, not person-days. Teams warning days use daily overlaps and list dates, counted members and names.
- Weekends and holiday columns use the same shading in Week, Month and 3 months. Holidays show H in the daily summary and have a hover and keyboard-focus tooltip on the day heading. They do not add absence counts and are listed chronologically with weekday/date; a multi-day holiday appears on each matching day of the selected period. Year month headings do not show holiday markers; the holiday list remains available below and states that public holidays are listed below rather than marked H. Calendar validation notes are a separate final section.
- Refresh reloads directory/calendar, with last successful calendar refresh time, loading/error and explicit stale-result indicators. The last successful refresh time remains visible when the period changes, including while a new live request is pending or fails. Stale calendar is only displayed for its matching mode, team and period range. When **Remote Calendar** is active and a URL is entered, Refresh reloads the directory and re-fetches the remote file.

## Remote calendar source

- Per [ADR 0005][adr-0005], the selected calendar source is saved in the current workspace and restored on entry. Workspaces without a saved selection default to **HBHR Calendar**. If the restored source is **Remote Calendar**, the extension automatically fetches its saved link; if there is no saved link, it sends no remote request. Opening the **Remote Calendar settings** dialog does not change the source or fetch a file.
- A segmented control between the leave view selector and Refresh switches between **HBHR Calendar** and **Remote Calendar**. Per [ADR 0005][adr-0005], switching from **HBHR Calendar** to **Remote Calendar** automatically fetches the saved remote link for the current workspace if one exists. If no saved link exists, switching sends no network request.
- Its **Remote Calendar settings** button opens the dialog without changing the source or fetching. In the dialog, **Connect and use Remote Calendar** connects and validates the entered link, sets **Remote Calendar** as active, and fetches the file.
- Per [ADR 0005][adr-0005], both verified company-and-user workspaces (`hbhr:company:<companyId>:user:<userId>`) and manual-labeled workspaces (`hbhr:manual:<label>`) save a successfully connected, validated remote link in Chrome local storage scoped to the current workspace. Manual workspace labels are user-managed and can be reused by another user in the same browser profile. Local extension storage is not encrypted, and a SharePoint sharing link may be sensitive. Saved links remain scoped, excluded from exports, and removable via an explicit remove action (or replaced when a connection succeeds with a different validated link).
- Switching away from **Remote Calendar** to **HBHR Calendar** aborts any active remote fetch and clears in-memory remote calendar data, error state and refresh state, while keeping the saved link in local storage.
- Fetched remote leave records stay only in memory while **Remote Calendar** is active and are not persisted or included in team exports; the saved remote link is also excluded from team exports.
- SharePoint applies its own sharing and authentication settings to each requested link; link access is governed by SharePoint rather than guaranteed to require authentication in every configuration.
- The employee directory remains HBHR `/people-directory` in both modes. The UI warns that remote file access is separate from HBHR access. Unknown calendar members in Everyone mode follow the existing unknown-member reporting and are excluded by metadata filters.
- Selecting **Allow SharePoint access** sends `open-sharepoint-access` to `remote-worker.js`, which opens `sharepoint-access.html`. That dedicated page requests `chrome.permissions.request` for `https://*.sharepoint.com/*` on user click; the user approves the Chrome prompt, returns to Team Leave and selects **Connect**. Per [ADR 0005][adr-0005], the permission is granted only after user action and remains active until the user revokes it in Chrome extension settings or uninstalls the extension; removing a saved link does not automatically remove the permission.
- **Remote Calendar** accepts valid HTTPS links on `sharepoint.com` and its subdomains on the default port (no userinfo; hash fragments are allowed because `fetch` does not send them) without the previous fixed `pentahocloud.sharepoint.com` origin or narrow `/:u:/s/` and `e` format restrictions. `remote-worker.js` rejects non-HTTPS URLs, non-default ports, non-SharePoint hosts, and malformed URLs, and always sets `download=1`.
- Selecting **Connect** fetches the entered link, and **Refresh** reloads the connected file (along with the directory), over a `remote-calendar` runtime port to `remote-worker.js`. The worker verifies `chrome.permissions.contains`, installs `chrome.declarativeNetRequest.updateSessionRules` session rules before `fetch` (scoped to `initiatorDomains: [chrome.runtime.id]` and `resourceTypes: ['xmlhttprequest']`, blocking all such requests at priority 1 and allowing only HTTPS `sharepoint.com` and its subdomains on the default port at priority 2), and fails closed if rule installation fails. It fetches with `credentials: 'include'`, `cache: 'no-store'`, a 20-second timeout and a 10 MiB size limit, and still checks that the final `response.url` uses HTTPS on `sharepoint.com` or a subdomain on the default port, rejecting HTTP errors, HTML responses and invalid JSON without restricting accepted successful responses to `application/json` or `application/octet-stream`; the payload still must pass JSON and calendar validation. If an expired session redirects cross-origin, the session rule blocks the redirect and `fetch` fails with a generic connection/sign-in error.
- `parseRemoteCalendar` requires top-level `coverage.start` and `coverage.end` (`YYYY-MM-DD`, `start <= end`), a valid UTC ISO 8601 `extracted_on` timestamp and `calendar_data`.
- When loaded, the UI displays the calendar coverage dates without shifting them, and formats `extracted_on` and the last successful refresh time in the browser's time zone to the minute, without a time-zone label. Dates outside `coverage.start`..`coverage.end` are marked unavailable (never zero leave), excluded from overlap summaries, holiday markers and warning thresholds, and noted when coverage is partial.

## Admin calendar publishing

- On `/admin` and its subpaths, when the admin toggle is checked, **Team Leave** shows the same timeline as user mode, a **Publish Calendar** button left of **Refresh**, and a **Publish Calendar settings** button next to it. In admin mode, **HBHR Calendar** reads from `GET /admin/leave/dashboard-calendar`. Select **Publish Calendar settings** to set the export window (0 to 24 whole months before and after the current date; default 3 before and 11 after), validate and save the SharePoint link and export window with **Save** (`Settings saved.`), or remove the saved link. The settings dialog warns that publishing replaces all previous contents of the file with the export window. Select **Publish Calendar** to open the status dialog and update the file. The dialog does not publish automatically. The same profile verification and manual workspace fallback apply as in user mode. HBHR authorizes the admin endpoint.
- The publishing link and export window are separate from the remote reader link and source selection. A link is saved only after the extension confirms that the existing SharePoint JSON file is accessible. This does not confirm write access. The publishing link (`hbhr:publish-link:<scope>`) and export window (`hbhr:publish-window:<scope>`) are stored in local extension storage for the current workspace and are excluded from team exports.
- Before publishing from a verified workspace, the extension checks the HBHR identity again. It requests the configured export window (from the first day of the month `monthsBefore` months before the current UTC month to the last day of the month `monthsAfter` months after it) from `GET /admin/leave/dashboard-calendar`. It copies the non-empty response `data` array without changing the events into `calendar_data`, and adds `success`, requested `coverage`, and UTC `extracted_on` metadata. A response with no usable events is rejected. Coverage describes the request, not proof of completeness.
- The extension replaces the entire file. It opens a temporary background SharePoint tab, checks the file and obtains a write token in that page, then writes and reads back the result. Page-origin requests reject redirects. The resolved page must be on the original SharePoint origin, and the file path must be a JSON file within its `/sites/` or `/teams/` site. When a sharing page navigates to a file, the extension uses SharePoint's sharing API to check that the link resolves to that same file before accessing it. Other link layouts can fail.
- When sign-in is required, open the sign-in tab from the error message, sign in, close the tab, and retry. A local marker records an update in progress without storing calendar data. If the update is interrupted or cannot be verified, the next dialog warns the user to check the file before acknowledging and retrying. An empty or failed HBHR response is not published.

## Verified HBHR contracts

| Read | Contract |
| --- | --- |
| Authenticated profile | GET `/user/settings/profile` with same-origin credentials, `Accept: text/html`, `cache: no-store`; final response must remain on the profile path and be HTML |
| Profile identity | Hidden `id` inputs from `/user/settings/profile/work-details/update` or `/user/settings/profile/personal-details/update` must agree; recognized `user-dbs-edit-form` Livewire `wire:snapshot` must provide matching positive numeric `user_id` and `company_id` |
| Directory | GET `/people-directory`; parse `#user-profile` using headers and profile IDs from `/people-directory/view/<id>` |
| Retained directory fields | ID, name, department, Line Manager and region; no retained email, phone, photo or notes |
| Calendar | GET `/home/get-calendar`; `first_day`, `last_day`, and repeated `user_id[]` in Teams; no `user_id[]` in Everyone; query dates such as `Thu Oct 01 2026` |
| Calendar response | `{success:true, calendar_data:[...]}`; leave `user_id`, ID, start/end, approved/pending status, `only_text`; public-holiday records separate |
| Date handling | Inclusive date-only ranges; each overlapping month is requested separately; Teams filters selected members locally as well as in the request; an empty team skips the calendar request |
| Request safety | At most three concurrent monthly requests, each with a ten-second timeout; duplicate results are merged; a failed month fails the range; cancellation/latest-response guards apply to the whole range; authentication/malformed responses are errors, not no-leave results |

Automatic scope is `hbhr:company:<companyId>:user:<userId>` from the authenticated profile contract. Both IDs are required; the company marker is not assumed to be universal. Missing/ambiguous/unsupported profile identity blocks automatic loading and offers explicit manual scope `hbhr:manual:<label>`. Manual scope is cleared on full reload or leaving the eligible section. Profile HTML and unrelated fields are not persisted or logged.

## Storage and sharing

- Key prefix `hbhr:workspace:`; workspace schema version 1. Team fields: ID, name and member IDs. Preferences: selected team, pending, threshold, calendar source and the retained legacy collapsed field.
- Automatic keys use `hbhr:workspace:hbhr:company:<companyId>:user:<userId>`. Existing `hbhr:workspace:hbhr:user:<userId>` entries remain readable as ambiguous legacy workspaces. When the verified destination is missing, the UI explains the ambiguity before showing any legacy team details; explicit acceptance validates and copies the workspace, preserves the original key, rechecks the destination and never overwrites an existing destination. Refusal leaves the legacy key untouched. Invalid entries are distinguished from missing entries and reported without replacement.
- Limits: 100 teams, 1000 member IDs per team, 200-character team name, 256 KiB import text. Imports validate schemas/IDs and reject unsupported sensitive payload keys.
- Export JSON contains `version`, source `scope` and `groups`; it excludes preferences, directory details, leave records and credentials. Source user ID and employee member IDs are identifiers, not access tokens.
- Cross-account imports require explicit scope confirmation and are stored under the recipient's current scope. Existing user-only and manual export scopes remain readable; preview reports unresolved IDs and preserves them. Matching employee IDs do not prove cross-company compatibility. Share only with authorized colleagues in the same organization.
- Merge adds new team IDs; matching IDs use the incoming name and union member IDs. Replace requires confirmation and replaces all current teams. Imports do not continuously synchronize copies or grant HR access.
- Storage subscriptions synchronize tabs; simultaneous edits are last-write-wins, not distributed merging. Calendar/directory data are not persisted by the extension.

# Constraints

- Chrome only, subject to browser/organization installation policies.
- Partial-day hours, staffing capacity, work schedules and regional holiday eligibility are not inferred. Weekend hiding is not implemented.
- Live multi-account/permission configurations have not all been validated. The current company marker comes from the observed `user-dbs-edit-form` component; if another account does not expose it, automatic loading falls back safely rather than guessing. A server-side account switch that does not change the page is undetectable; re-enter the section or reload after changing accounts. Use different manual labels for different accounts only when explicit fallback is required.
- Known pagination markers are checked; undocumented directory/layout changes may require maintenance.
- Unfiltered calendar completeness is not verified across accounts and permissions. Large rosters and responses have not been performance-tested.
- Remote calendar fetching requires HTTPS `sharepoint.com` or subdomain links on the default port and explicit optional host permission; non-SharePoint and OneDrive personal hosts are rejected.
- Only one signed-in SharePoint account and one `pentahocloud.sharepoint.com` `download=1` link format were manually verified. Do not assume every SharePoint link will work: downloads, redirects (including cross-origin sign-in redirects blocked by the `declarativeNetRequest` session rule with a generic connection/sign-in error), sign-in flows, denied users, conditional access, enterprise browser policies and link-format changes can differ and remain unverified in live environments.
- The build workflow does not publish releases or change versions. The manually triggered release workflow tags the current three-part version, publishes a versioned GitHub Release ZIP and then commits the next patch version to `main`. No Web Store API publishing; version checks do not compare against previous store uploads. Repository policy must permit release tags and the bot's direct version commit.
- Public privacy-policy hosting, listing approval and safe reviewer account access are external owner/admin tasks; repository assets do not establish publication status.

# Validation

Current review uses strict TypeScript, production build, Vitest component/unit/asset tests and actual unmodified unpacked-extension Playwright tests in isolated Chromium profiles. Fixtures contain no real HR records. Coverage includes parsers, dates, overlap/storage/import handling, name search, selected-first ordering, holiday dates, concise tooltips/cursors/shading, account signals, navigation/history/startup masking, persistence, stale authentication, dark/narrow layout, hostile strings and Axe checks. In synthetic Chrome tests for remote redirect hardening, allowed same-origin redirects worked and a cross-origin redirect never reached the local destination. A live signed-in test with the same `declarativeNetRequest` session rule successfully read the tested SharePoint link.

Synthetic tests cover strict profile parsing/request failures, asynchronous startup cancellation/deduplication/retry, company/account isolation, explicit legacy recovery, imports and UI regression behavior. These fixtures contain no real profile captures, identifiers or HR records. Automated results are dated in the implementation change and do not certify current live HBHR behavior, company-marker availability across account configurations or Chrome Web Store approval. Authenticated installation/acceptance remains an authorized-user task; follow [installation and verification][installation].

Automated fixtures do not certify current live HBHR behavior or imply Chrome Web Store approval. Authenticated installation/acceptance remains an authorized-user task; follow [installation and verification][installation].

# Source of Truth

- [Runtime architecture][architecture] links the implementing files.
- [Tests][widget-tests], [leave-indicator tests][leave-indicator-tests], [adapter tests][adapter-tests], [remote tests][remote-tests], [storage tests][storage-tests], [domain tests][domain-tests], [asset tests][asset-tests] and [browser tests][browser-tests] provide executable evidence.
- [Build workflow][build-workflow] and [version check][version-check] define delivered build automation.
- [Release workflow][release-workflow], [patch updater][patch-updater] and [release-script tests][release-tests] define manual GitHub publishing and next-version preparation.
- HBHR itself remains authoritative for employee records and leave approvals.

[installation]: ../runbooks/installation.md
[adr-0005]: ../decisions/0005-remote-calendar-file-source.md
[adr-0008]: ../decisions/0008-deterministic-leave-type-indicators.md
[leave-indicator]: ../../src/leave-indicator.ts
[architecture]: ../architecture/extension.md
[widget-tests]: ../../tests/Widget.test.tsx
[leave-indicator-tests]: ../../tests/leave-indicator.test.ts
[adapter-tests]: ../../tests/adapter.test.ts
[remote-tests]: ../../tests/remote.test.ts
[storage-tests]: ../../tests/storage.test.ts
[domain-tests]: ../../tests/domain.test.ts
[asset-tests]: ../../tests/store-assets.test.ts
[browser-tests]: ../../tests/e2e/extension.spec.ts
[build-workflow]: ../../.github/workflows/build.yml
[version-check]: ../../scripts/check-version.mjs
[release-workflow]: ../../.github/workflows/release.yml
[patch-updater]: ../../scripts/bump-patch.mjs
[release-tests]: ../../tests/release.test.mjs