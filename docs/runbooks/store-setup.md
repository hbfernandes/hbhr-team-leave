---
type: runbook
title: Chrome Web Store setup
description: Prepare an unlisted store listing, privacy disclosures, assets and safe reviewer access.
status: stable
last_reviewed: 2026-12-04
generated: { by: github-copilot, at: "2026-12-04T18:05:00Z" }
---

# Preconditions

- Registered and verified publisher account, plus company permission to distribute an independent HBHR companion extension. Do not imply official endorsement or use vendor logos without permission.
- Public HTTPS privacy policy and monitored publisher support contact.
- Company-approved reviewer account with synthetic data on `https://app.hbhr.io/`. Unrelated staging origins do not match the extension.
- Tested extension ZIP from a GitHub Release or local packaging; see [builds and versioning][builds].

This runbook provides setup guidance, not confirmation that hosting, reviewer access, or store approval is complete.

# Steps

1. Generate visuals with `npm run store:assets`, or review existing verified assets. The [asset generator][store-assets-script] uses original artwork, an isolated temporary Chromium profile, and intercepted local HTTP fixtures, not real HR logins or payloads. Review the [128px icon][icon-128], [440x280 promo][promo-440], [1280x800 calendar][screenshot-calendar], and [1280x800 editor][screenshot-editor]. Keep PNGs in source control; never substitute real employee screenshots. See [Chrome Web Store image requirements][store-images].
2. Review the [privacy policy source][privacy-html] and verify anonymous access to the [published privacy policy][privacy-url]. For branch-based GitHub Pages hosting, use **Settings -> Pages -> Deploy from a branch**, select `main`, and select root `/`. See [GitHub Pages publishing configuration][pages]. A GitHub source-file view is not the rendered policy. A separate policy-only repository is also valid; the build workflow does not configure Pages. Confirm an operational support contact.
3. Download **hbhr-team-leave-<version>.zip** directly from a tested GitHub Release. This asset is ready to upload: manifest, scripts, and icons are at ZIP root. Do not upload GitHub's source-code archives. For build artifacts, extract the Actions wrapper ZIP once and upload the inner extension ZIP. Upload neither source trees nor employee exports. Later store uploads require a higher version and the same store item.
4. Create or update the item in the [Chrome Web Store developer dashboard][devconsole], upload the ZIP and visuals, and complete listing and support details using the copy below after confirming accuracy. See [Chrome Web Store publishing workflow][store-publish]. GitHub release creation does not submit to the store.
5. Complete the Privacy tab using the field answers below. Check current category definitions and ensure disclosures match the actual package and privacy policy. See [Chrome Web Store Privacy tab guidance][store-privacy].
6. Set **Distribution -> Visibility -> Unlisted** and verify before submission. Anyone with its URL can install; this is not company-only access control. Existing HBHR authentication and account permissions still govern HR access. See [store visibility settings][store-distribution].
7. Provide dedicated synthetic-account access and MFA instructions in the private **Test instructions** field, with the reviewer workflow below. See [private reviewer instructions][store-review]. Never put credentials in the repository, chat, or public listing. Do not use personal credentials or production employee data. Resolve missing safe access with the company administrator before submitting.
8. Submit manually for review, optionally defer publication, then share the approved listing URL. Verify installation without Developer mode; follow [installation and verification][installation] and disable unpacked duplicates.

## Listing fields

**Name:** HBHR Team Leave

**Category:** Productivity. If the dashboard offers a subcategory, choose **Workflow & Planning**.

**Short description:**

> Local, read-only team leave timelines and overlap summaries inside your HBHR dashboard.

**Full description:**

> HBHR Team Leave adds an everyone leave overview and custom team leave timelines to your existing HBHR dashboard, helping you spot overlapping absences for employees you select.
>
> • View an everyone leave overview or create and manage locally saved teams from the employee directory.
> • Search employees by name and filter by department, manager or region.
> • Switch between Week, Month, 3 months and Year timeline views.
> • View approved leave and optionally pending requests in a daily timeline.
> • Highlight days when overlapping leave reaches your chosen threshold.
> • See dated public holidays separately from employee absences.
> • Optionally connect a remote SharePoint JSON calendar file using opt-in SharePoint access.
> • Export and import team definitions for authorized sharing with colleagues.
>
> Requires an existing account at app.hbhr.io. Uses your current signed-in session and permissions.
>
> Read-only: does not create or modify HR records. Shows daily leave overlap, not partial-day hours or staffing capacity.
>
> Team definitions, preferences (including selected calendar source) and any saved SharePoint link remain in Chrome’s local extension storage. Directory and leave data are processed locally in memory. No advertising, analytics or developer-operated data collection service.
>
> Independent companion extension; not affiliated with or endorsed by HealthBoxHR. Screenshots show fictional employees and leave records.

## Privacy fields

### Single purpose description

> Display an everyone leave overview and custom team leave overlap timelines across week, month, three-month, and year views within the user's signed-in HBHR dashboard, with optional viewing of a user-configured SharePoint JSON calendar file. The extension is read-only and uses the user's existing session permissions.

### Storage justification

> The storage permission saves user-created team names, employee member IDs, account-scoping identifiers, display preferences (including the selected calendar source), and any successfully connected SharePoint sharing link in Chrome's local extension storage. This preserves teams, source selection, and settings across page reloads and browser restarts. Directory and leave records are not persisted by the extension. No Chrome sync storage is used.

### Host permission justification

> Content script access is restricted to https://app.hbhr.io/* so the extension can add Team Leave navigation and render its timeline within HBHR. It reads the authenticated profile, employee directory, and calendar through same-origin GET requests using the user's existing signed-in session. Optional host permission for https://*.sharepoint.com/* is requested only after explicit user action on the extension's SharePoint access page if the user chooses to connect a remote SharePoint JSON calendar file, and remains active until revoked in Chrome extension settings or by uninstalling the extension. When fetching a validated SharePoint link, the background service worker uses declarativeNetRequest session rules to block extension-initiated xmlhttprequest redirects outside https://*.sharepoint.com/*. The extension does not inspect or log general browsing, modify HR records, extract credentials, or access unrelated websites.

### Remote code

Select **No, I am not using remote code**. All extension JavaScript is bundled. Fetching HBHR HTML/JSON or SharePoint JSON data is not remote-code execution. Leave remote-code justification empty.

### Data usage

Recommended selections for the current implementation:

| Category | Select? | Reason |
| --- | --- | --- |
| Personally identifiable information | Yes | Employee names, employee IDs and account identifier |
| Health information | Yes | Leave types/descriptions can reveal sickness or other health-related absences |
| Financial and payment information | No | Not used |
| Authentication information | No | Existing session used without extracting passwords, cookies or tokens |
| Personal communications | No | Not used |
| Location | Yes | Employee region read for filtering |
| Web history | No | No browsing-history collection |
| User activity | No | No activity tracking or interaction logging |
| Website content | Yes | HBHR directory and calendar content, plus optional SharePoint calendar JSON, read and processed |

These selections disclose local processing, not transmission to the publisher. No backend does not mean no personal-data processing. Reassess when behavior changes; consult the [storage and sharing reference][impl-storage] and current dashboard definitions.

### Certifications

Check all three only if the publisher can truthfully attest:

- Data is not sold or transferred to third parties outside approved uses.
- Data is not used or transferred for purposes unrelated to the extension's single purpose.
- Data is not used or transferred to determine creditworthiness or for lending purposes.

### Privacy policy URL

`https://hbfernandes.github.io/hbhr-team-leave/store-assets/privacy.html`

Verify anonymous access and consistency with these disclosures before submission.

## Private reviewer workflow

1. Sign in to the authorized synthetic-data account on `app.hbhr.io`. Supply access and MFA steps privately; avoid inaccessible production SSO dependencies.
2. Select **Team Leave** beside My Docs or My Info, inspect the **Everyone** overview, then switch to **Teams** and create a team with specified test employees.
3. Navigate to the seeded month specified privately, test period views (**Week**, **Month**, **3 months**, **Year**), enable **Show pending**, and adjust **Warn at**.
4. Check approved and pending cells, summary tooltips, warning days, and dated holidays.
5. Use **Manage teams** to verify selected-first ordering, name search, metadata filters, and optional export and import preview.
6. Optionally open **Remote file settings** to verify the opt-in SharePoint access flow without fetching unconfigured links.
7. Confirm no HR records changed. The offline asset generator is not reviewer access; reviewers need an authorized account on the matched origin.

# Verification

- Build, test, and documentation checks pass; asset dimensions and manifest icons are valid, and the ZIP contains all icons and a root manifest.
- No real HR data appears in images; the privacy policy works anonymously, and the support contact is operational.
- Listing copy and Privacy tab match actual behavior, including sensitive leave descriptions, local storage of source selection and validated SharePoint links, optional SharePoint permission, and `declarativeNetRequest` redirect protection.
- Reviewer access is authorized and restricted to synthetic data; Unlisted visibility is selected before submission.
- After approval, test direct-link installation without Developer mode and disable unpacked duplicates.

# Rollback

Keep the listing draft or cancel pending review when needed. Unpublishing does not remove installed copies. Repair published issues with a higher-version update through the same item; changing GitHub Releases does not undo store publication. See [installation rollback][installation-rollback] for installed copies.

# Escalation

The publisher resolves hosting, support contact, and store review; the company administrator authorizes synthetic reviewer access, distribution, and branding. Do not widen permissions or disclose real HR credentials to bypass review problems. Repository administrators handle release-workflow policy failures through [builds and versioning][builds].

[builds]: builds.md
[installation]: installation.md
[installation-rollback]: installation.md#rollback
[impl-storage]: ../reference/implementation.md#storage-and-sharing
[store-assets-script]: ../../scripts/store-assets.mjs
[icon-128]: ../../public/icon-128.png
[promo-440]: ../../store-assets/promo-440x280.png
[screenshot-calendar]: ../../store-assets/screenshot-calendar-1280x800.png
[screenshot-editor]: ../../store-assets/screenshot-team-editor-1280x800.png
[privacy-html]: ../../store-assets/privacy.html
[privacy-url]: https://hbfernandes.github.io/hbhr-team-leave/store-assets/privacy.html
[devconsole]: https://chrome.google.com/webstore/devconsole
[store-publish]: https://developer.chrome.com/docs/webstore/publish
[store-images]: https://developer.chrome.com/docs/webstore/images
[store-distribution]: https://developer.chrome.com/docs/webstore/cws-dashboard-distribution
[store-review]: https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions
[store-privacy]: https://developer.chrome.com/docs/webstore/cws-dashboard-privacy
[pages]: https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site