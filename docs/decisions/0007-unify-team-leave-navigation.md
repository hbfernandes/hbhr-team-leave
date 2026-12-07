---
type: decision
title: Use one Team Leave entry in both HBHR modes
description: Open the Team Leave page from one navigation entry in user and admin modes.
status: accepted
created: 2026-12-07
generated: { by: github-copilot, at: "2026-12-07T19:43:14Z" }
---

# Context

Admin publishing needs a single navigation path. A separate admin entry point made the publishing controls harder to find from the Team Leave page.

# Decision

- Use the **Team Leave** header entry as the only entry point in both user and admin modes.
- Both modes render the same Team Leave page. Admin-only publishing controls are added to that page and appear only in admin mode, as described in [ADR 0006][adr-0006].
- In admin mode with live HBHR data, the Team Leave page reads calendar data from the admin endpoint `/admin/leave/dashboard-calendar` instead of the user endpoint `/home/get-calendar`. The page still filters the result by the selected team or the Everyone view.

# Alternatives Considered

| Alternative | Benefit | Limitation |
| --- | --- | --- |
| Separate admin entry point | Keeps admin tasks apart from the user view. | Adds a second entry point and splits the Team Leave page by mode. |

# Consequences

- Users and admins share one navigation path and one page layout.
- Admin mode reads calendar data from the admin endpoint, which the server authorizes per request.
- Publishing controls depend on the admin toggle and the `/admin` route rules in [ADR 0006][adr-0006].

# Related Documents

- [Publish the admin calendar to SharePoint][adr-0006]

[adr-0006]: 0006-publish-admin-calendar-to-sharepoint.md
