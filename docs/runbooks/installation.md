---
type: runbook
title: Installation and verification
description: Install or update the Chrome extension and verify it safely.
status: stable
last_reviewed: 2026-12-15
generated: { by: github-copilot, at: "2026-12-15T19:28:50Z" }
---

# Preconditions

- Google Chrome 120 or newer, with organizational permission to install the extension.
- An authorized HBHR account; the extension never asks for your password.
- For unpacked installation, a built `dist` directory or extracted extension ZIP. Development requires Node 20.19+ or an appropriate supported newer Node; CI uses Node 22. Run `npm ci`, `npm run check`, `npx playwright install chromium`, `npm run test:e2e` and `npm run package` as needed. See [builds and versioning][builds].
- Store installation requires an approved, available listing URL supplied by the publisher; this repository does not establish that a listing is live.

# Steps

## Install and use

1. Choose an installation method:
   - **Unpacked:** Open `chrome://extensions`, enable Developer mode, select **Load unpacked**, and select `dist` or the extracted directory that contains the manifest, scripts, and icons. Chrome cannot load the ZIP directly.
   - **Unlisted Chrome Web Store:** Obtain the approved listing URL from the publisher, open it, and select **Add to Chrome**. Developer mode is unnecessary; the listing is not discoverable through store search, so keep the direct URL. Anyone with the URL can install: unlisted visibility is not company-only access control. HBHR authentication and existing account permissions still govern HR access. See [store visibility settings][store-distribution]. Follow organization policy if installation is blocked.
2. Sign in to HBHR normally and reload its home dashboard. Select **Team Leave** beside My Docs (My Info fallback). The extension first shows an account-verification shell and requests the authenticated profile; it does not load saved teams or HR data before verification.
3. After verification and any legacy recovery choice, the **Everyone** view opens. Use name search and the metadata filters to narrow its timeline and counts. Select **Teams** to create or choose a saved team. Use **Manage teams** to edit it; matching selected members appear first in the picker.
4. If a previous user-only workspace is found, review the ambiguity before selecting **Recover saved workspace** or **Start empty workspace**. Recovery copies validated teams to the verified company-and-user scope, preserves the original key, and never overwrites an existing destination. Refusal leaves the old entry untouched. Invalid legacy data is reported, not replaced with an assumed empty migration.
5. Switch timeline periods (**Week**, **Month**, **3 months**, **Year**), navigate dates, and optionally enable **Show pending**. In Teams, set **Warn at** to see coverage warnings. Read daily counts as approved and additional pending, not a combined multi-digit number. A blank cell does not confirm availability. See [implementation reference][behavior-reference].
6. Optionally use **Remote Calendar** to view a shared SharePoint JSON calendar file instead of **HBHR Calendar**:
   - Open **Remote Calendar settings** without changing the active source or fetching a file.
   - Select **Allow SharePoint access** to open the extension's SharePoint access page, then approve the optional `https://*.sharepoint.com/*` permission prompt.
   - Return to Team Leave, enter a valid HTTPS SharePoint sharing link, and select **Connect** (or **Connect and use Remote Calendar**).
   - A successfully connected link and the selected source (**HBHR Calendar** or **Remote Calendar**) are saved in Chrome local storage for the current workspace (verified or manual). Opening a workspace with **Remote Calendar** selected, or switching to **Remote Calendar**, automatically fetches its saved link if one exists.
   - If a sign-in, permission, or network error shows **Open SharePoint**, select it in **Remote Calendar settings** or left of **Refresh**. Sign in to SharePoint if necessary. Confirm that you can access the file in that tab. Return to Team Leave. Select **Connect** in settings, or **Refresh** in the main view. The UI removes **Open SharePoint** after the extension reads the file or reports another error. File access in that tab does not make sure that the extension can read the file.
   - Switching back to **HBHR Calendar** stops any active remote fetch and clears remote calendar data from memory, while keeping the saved link in local storage. Removing a saved link does not automatically revoke optional SharePoint permission.
7. Use **Refresh** to reload the directory and active calendar source. Import and export team definitions through **Manage teams**; exports include identifying member IDs and source scope, never leave records or saved remote links. Share only with authorized colleagues in the same company.
8. For unpacked updates, rebuild or replace the installed files, select **Reload** on the extension card, and reload HBHR. Store-installed copies update through Chrome after approved publication; reload an already-open HBHR page to load updated content scripts.
9. When migrating from unpacked to store, export teams first, disable the old copy, install the new copy, and import definitions. Installation IDs and storage normally differ; do not run both copies simultaneously.
10. Use browser Back or HBHR Home navigation to return to native content. Bookmark `https://app.hbhr.io/#hbhr-team-leave` for direct access.

## Publish an admin calendar

1. In HBHR admin mode, select **Team Leave**. Complete account verification or use the same manual workspace label as in user mode. Select **Publish Calendar settings** left of **Refresh**. The settings dialog opens.
2. Select **Allow SharePoint access** if needed. Grant access on the extension page and return to HBHR.
3. Set the export window in months before and after the current date (whole numbers from 0 to 24; default 3 before and 11 after), enter a link to an existing SharePoint JSON file, and select **Save**. **Save** validates the link, stores both the link and the export window, and shows `Settings saved.`. Saving confirms read access, not write access. Choose a file whose sharing settings are suitable for the admin calendar. Close the settings dialog.
4. Select **Publish Calendar**. The status dialog opens. Select **Update calendar file**. The update replaces all previous file contents with the returned events for the saved export window and export metadata. It does not merge or check for concurrent edits.
5. If sign-in is required, select **Open SharePoint sign-in**, sign in, close that tab, and retry. If the result is unknown or unverified, check the file, select **I checked the file**, and retry.

Publisher setup, listing copy, privacy disclosures, and reviewer instructions are in [Chrome Web Store setup][store-setup].

# Verification

- Compare selected employees and single-day, multi-day, and cross-month leave against native HBHR.
- Verify **Show pending** affects blocks and warnings while pending summary counts remain visible; holidays do not add absence counts.
- Check native navigation, Back and Forward restoration, deep links, light and dark appearance, and keyboard dialogs.
- Confirm teams and source selection survive reload. Automatic workspaces are isolated by verified company and user IDs; after an account or company switch, re-enter the section and confirm the new scope before using saved teams. Silent server-side switches are not detected automatically.
- If **Remote Calendar** is used, verify coverage dates and extraction timestamp display, confirm dates outside file coverage are marked unavailable and excluded from summaries and warnings, and confirm switching to **HBHR Calendar** clears in-memory remote calendar data. Only one signed-in SharePoint account and one `pentahocloud.sharepoint.com` `download=1` link format have live verification evidence.
- Inspect extension-originated HBHR data requests: directory and calendar requests use `GET`; the extension does not write HBHR records. Publishing replaces the selected SharePoint file.
- Synthetic profile fixtures do not replace authenticated acceptance across live account configurations. In particular, verify a fresh account, reload, timeout and retry, and existing-team recovery with an authorized account without recording profile HTML or identifiers.
- For store installations, confirm the direct listing URL installs without Developer mode and disable unpacked duplicates.

# Rollback

Disable or remove HBHR Team Leave at `chrome://extensions`, then reload HBHR. HBHR records are unchanged. Restore an overwritten SharePoint file from its version history if available; the extension cannot undo a publish. Remove saved links in their respective settings or revoke optional SharePoint access in `chrome://extensions`. Export team definitions before uninstalling if needed; uninstall removes extension-local settings and saved links, but not exports saved elsewhere.

# Escalation

If missing, check extension and site access, eligible home route and hash, and dashboard layout. For missing or unsupported company identity, use Retry first; manual selection is an explicit user-managed fallback. If authentication expires, sign in again and retry verification. For **Remote Calendar** failures, verify SharePoint sign-in, optional host permission, and that the URL is a valid HTTPS `sharepoint.com` or subdomain link without non-default ports or redirects outside `sharepoint.com`. For host changes, stop treating stale data as current and report only non-sensitive errors, browser version, and route. Never include passwords, cookies, profile HTML, HR payloads, or employee screenshots. Browser-policy restrictions require the administrator; do not bypass them.

[behavior-reference]: ../reference/implementation.md
[builds]: builds.md
[store-setup]: store-setup.md
[store-distribution]: https://developer.chrome.com/docs/webstore/cws-dashboard-distribution