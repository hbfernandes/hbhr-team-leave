---
type: decision
title: Publish the admin calendar to SharePoint
description: Publish the admin calendar snapshot to a workspace-configured SharePoint JSON file from a Publish Calendar button on the Team Leave page.
status: accepted
created: 2026-12-07
generated: { by: github-copilot, at: "2026-12-15T18:27:00Z" }
sources:
  - id: chrome-network
    resource: https://developer.chrome.com/docs/extensions/develop/concepts/network-requests
    title: Chrome extension network requests
  - id: chrome-scripting
    resource: https://developer.chrome.com/docs/extensions/reference/api/scripting
    title: Chrome scripting API
  - id: chrome-offscreen
    resource: https://developer.chrome.com/docs/extensions/reference/api/offscreen
    title: Chrome offscreen documents
  - id: graph-upload
    resource: https://learn.microsoft.com/en-us/graph/api/driveitem-put-content?view=graph-rest-1.0
    title: Microsoft Graph file update API
  - id: sharepoint-rest
    resource: https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/working-with-folders-and-files-with-rest
    title: SharePoint file REST API
---

# Context

The extension reads a remote calendar file as described in [ADR 0004][adr-0004]. That decision does not include writing a file. An admin user needs to update a SharePoint file with the broader calendar data available from the HBHR admin dashboard.

The tested admin calendar endpoint returns a `data` array. The remote reader requires `success`, `calendar_data`, `coverage`, and `extracted_on`. A tested admin export was accepted by the existing remote parser. The tests do not establish that the endpoint returns all relevant events for every account or range.

On 2026-12-07, a temporary extension content script on a signed-in SharePoint page wrote synthetic JSON to a disposable file, read it back, and restored the original bytes. The test used the existing redirect-rule pattern. A request for a SharePoint write token from the extension service worker returned HTTP 403; the cause was not established. The successful test covered one account, site, and link format, not the complete publishing workflow.

# Decision

Publish the admin calendar from the unified **Team Leave** page. Both user and admin modes share the same **Team Leave** navigation entry and page layout so publishing controls sit directly next to **Refresh** instead of splitting admin tasks into a separate page; in admin mode, live reads use `/admin/leave/dashboard-calendar` and publishing controls appear only when the admin toggle is checked on an `/admin` route.

## Publishing controls

- Show a **Publish Calendar** button and a cogwheel button (**Publish Calendar settings**) left of **Refresh**. Show them only when the admin toggle is checked on an `/admin` route. A visible control is not proof of authorization. HBHR authorizes each calendar request.
- **Publish Calendar settings** opens a dialog. The dialog sets the export window, saves the SharePoint file link and export window, removes the saved link, and opens the SharePoint access and sign-in controls.
- **Publish Calendar** opens a status dialog. It shows whether a link is saved, the **Update calendar file** action, the result, and **Done**. The dialog stays open after an update and shows the result inside the dialog.
- Close both dialogs when the mode or route changes.

## Calendar snapshot

- Request the export window. It starts on the first day of the month that is `monthsBefore` months before the current UTC month, and ends on the last day of the month that is `monthsAfter` months after it. Each value is a whole number from 0 to 24. The default is 3 before and 11 after. Store the values per workspace, and write the link and the window in one storage update. If the saved window cannot be read, show an error instead of silently using the default. Use `YYYY-MM-DD` for the coverage dates.
- Export the returned `data` array as `calendar_data` without filtering, clipping, or changing events. Add `success: true`, the coverage dates, and a UTC `extracted_on` timestamp.
- Block the update and show an error when the calendar request fails or returns no events. Do not write an empty snapshot.
- Warn that publishing replaces all previous contents of the file with the export window.

## Workspace and storage

- Use the same workspace as user mode, including manual-labeled workspaces. Manual labels do not establish account or company identity. HBHR and SharePoint still enforce their own access controls.
- Store the publishing link in local extension storage under the `hbhr:publish-link:<scope>` key for the current workspace. Store the export window under `hbhr:publish-window:<scope>`. Store the pending-update marker under the `hbhr:publish-pending:` prefix. Keep these separate from the remote reader's link and settings.

## Link rules

- Accept only HTTPS links on SharePoint hosts. Require the optional SharePoint host permission from the remote reader.
- Save a link only after SharePoint returns an accessible JSON file. Unlike the reader, do not require the file to contain a valid calendar. The file can be empty.
- Do not claim that a link is writable before a successful update.

## Update flow

1. Request the admin calendar and reject an invalid or empty response.
2. Store the pending-update marker.
3. Open the saved link in a temporary, inactive tab. For a sharing link, confirm that it resolves to the same file before writing.
4. Run the write in that tab with `chrome.scripting.executeScript`. The write gets a SharePoint request digest, sends the exact payload with `PUT`, reads the file back, and compares the bytes.
5. Close the temporary tab. Clear the pending-update marker when the outcome is known.

The worker accepts a payload only when it has exactly the four keys above, `success` is `true`, `calendar_data` is a non-empty array, the coverage dates are valid, `extracted_on` is a UTC timestamp, and the payload is at most 10 MiB.

If SharePoint requires sign-in, the user selects **Open SharePoint sign-in**, signs in, closes that tab, and retries.

If the outcome is unknown, because the write was interrupted, SharePoint returned a server error, or the read-back failed, the extension stores the pending-update marker. **Update calendar file**, **Save**, and **Remove saved link** stay disabled until the user checks the file and selects **I checked the file**.

## Safeguards

- Keep supported hosts and link handling at least as restrictive as the remote reader. Do not assume every readable link is writable.
- Use session rules that block extension requests redirected to hosts other than SharePoint.
- Accept publish requests only from `/admin` routes. Validate the HBHR response and the file envelope before writing. Do not infer or add events that HBHR did not return.
- Do not save calendar records, credentials, or write tokens in extension storage or logs.
- Bind each operation to the current workspace, the saved link, and the temporary tab. Stop the operation when the page disconnects. Close only the temporary tab that the publisher created, and never close a user's existing tab.
- Report a write as successful only after the read-back matches. If the outcome is uncertain, report that uncertainty. Do not retry silently or claim success.

## Sign-in and evidence gaps

When sign-in is required, the user opens the sign-in tab with the button in the error message. The user closes that tab after sign-in and retries the operation. An interrupted or unverified write has an unknown outcome. The user must check the file before retrying. Interactive sign-in and the complete workflow still need live verification with an admin account and a SharePoint tenant.

# Alternatives Considered

| Alternative | Benefit | Limitation |
| --- | --- | --- |
| Temporary background SharePoint tab with `chrome.scripting` (chosen) | Uses the signed-in page session without taking focus. | The tab is briefly open. Sign-in may need user action. Other tenants remain unverified. |
| Microsoft Graph | Provides a documented file update API without requiring a SharePoint tab for each update. | Requires an authenticated application and delegated permissions. Tenant consent or policy may block it. |
| Hidden offscreen document with an embedded SharePoint page | Could avoid a visible tab. | SharePoint embedding and session behavior are unverified, and this adds complexity. |
| Manual download and upload | Avoids an extension write integration. | Requires users to perform extra steps for every update. |
| Extension service worker using the existing SharePoint session | Avoids a SharePoint tab. | The tested token request returned HTTP 403. The cause is unknown. |
| Separate admin workspace | Separates admin and user settings by mode. | Adds a second workspace without a need. The publishing link is already stored separately from the remote reader's settings. |
| Publish Calendar settings on the Team Leave page in place of the timeline (earlier design) | No dialog. Settings are always visible. | Admin users cannot see the timeline on the same page. The page differs between modes. |
| Publish Calendar button in the admin header (earlier design) | Keeps the admin header as the only admin control area. | Adds a second control area next to Team Leave and does not match the Refresh button row. |

# Consequences

- Publishing adds a SharePoint file write operation. HBHR records remain unchanged.
- The file is a snapshot, not a live feed. Readers use the updated data when they next load or refresh the remote file.
- The file contains the returned events as received, including any HTML or other fields that the reader does not use. The admin calendar may expose more people or leave records than the reader's HBHR account can access. The user must choose an appropriately restricted destination.
- The coverage dates describe the requested export window, not proof that HBHR returned every event in that range. Verify the endpoint's date parameters and boundary behavior. The export preserves what HBHR returns.
- Saving a link in local extension storage has the same unencrypted-storage and shared-profile risks described in [ADR 0004][adr-0004].
- An update can overwrite changes made by another editor. A valid export window with no returned events is not published.
- Replacing a file can change its modification metadata or version history. File access, retention, recovery, and sharing are governed by SharePoint.
- The `scripting` permission lets the extension run a function in a SharePoint tab. The privacy policy and store listing describe this permission.
- Only one SharePoint account, site, and sharing-link format have been tested for writing. Other tenants, link formats, and access policies remain unverified. Unsupported or inaccessible links must produce an explicit error.
- Verification must use synthetic events and disposable files. Cover admin-only gating, workspace identity and manual fallback, workspace isolation, export window boundaries, response validation, payload shape, tab lifecycle, file replacement, denied access, sign-in, interrupted writes, the pending-update marker, and read-back verification. A successful test in one tenant does not prove support for all SharePoint tenants.

# Related Documents

- [ADR 0002 — Scope workspaces by authenticated company and user identity][adr-0002]
- [ADR 0004 — Add an alternate remote calendar file source][adr-0004]
- [Extension runtime][architecture]
- [Implementation reference][reference]
- [Privacy policy][privacy]

[adr-0002]: 0002-authenticated-company-user-scope.md
[adr-0004]: 0004-remote-calendar-file-source.md
[architecture]: ../architecture/extension.md
[reference]: ../reference/implementation.md
[privacy]: ../../store-assets/privacy.html

