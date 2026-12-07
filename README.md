# HBHR Team Leave

Independent Chrome extension that adds an everyone leave overview, team timelines and overlap summaries to [HBHR][hbhr].

Uses your existing session and permissions. It does not change HBHR records or use a backend service. In admin mode, you can publish the admin calendar for a configurable window of months around the current date to a chosen SharePoint file. This replaces the file's contents. Teams, preferences and saved file links stay in local extension storage. Requires Chrome 120 or newer and an authorized HBHR account.

When Team Leave opens, it requests the authenticated `/user/settings/profile` page with the existing same-origin session. It extracts only the signed-in user ID from recognized profile forms and the company ID from the recognized account component, then scopes automatic storage as `hbhr:company:<companyId>:user:<userId>`. The profile HTML is parsed off-page, discarded after verification and never logged or stored. Ordinary dashboard views make no identity, directory or calendar request.

If HBHR does not provide a verifiable company marker, or returns an unsupported/conflicting profile, the extension blocks automatic workspace loading and offers Retry first. Manual labels are an explicit secondary fallback and are user-managed account separation. An expired session requires sign-in; it is never bypassed by manual naming. Existing user-only workspaces are preserved and shown for explicit recovery only; recovery copies them to the verified company scope without deleting or overwriting the original key.

## Documentation

- [Documentation index][docs] — Architecture, reference and decisions.
- [Installation and verification][installation] — Unpacked installation, unlisted store distribution and updates.
- [Builds and versioning][builds] — Development checks, packaging and CI.
- [Privacy notice][privacy] — Data handling, local storage and sharing.

Not affiliated with or endorsed by HealthBoxHR.

[hbhr]: https://app.hbhr.io/
[docs]: docs/index.md
[installation]: docs/runbooks/installation.md
[builds]: docs/runbooks/builds.md
[privacy]: https://hbfernandes.github.io/hbhr-team-leave/store-assets/privacy.html