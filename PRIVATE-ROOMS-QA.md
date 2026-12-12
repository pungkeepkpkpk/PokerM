# Poker rooms private QA

The multi-table build is based on v42. It adds `/rooms` and `/rooms/developer` while the existing site and single-table routes remain independently usable. The game uses simulated chips and host-selected showdown winners.

## Access

| Role | Verified by the worker | Scope |
| --- | --- | --- |
| Host | Verified Sites account ID matches the stored account-owner hash | Settings, play administration, reports and reset for that room |
| Player | Hash of the room session matches a seat claimed using the room's separate invite | The joined room and actions on that seat |
| Developer | Existing unexpired site-owner admin session and exact server-configured owner username | Aggregate health, build ID, counts and redacted system events |

Set `ROOMS_ENABLED=1` only for the isolated QA environment. Set `ROOMS_ACCOUNT_IDENTITY=sites` only behind trusted Sites ingress, where the platform sets or strips identity headers. Never enable it on a direct Worker origin that accepts caller-supplied identity headers. Configure `DEVELOPER_OWNER_USERNAME` and `SITE_BUILD_VERSION` in the worker environment.

Hosts create tables after signing in with ChatGPT. The same verified Sites account lists its tables at `/rooms` and can control them from a new browser without a room cookie. Account IDs are site-scoped and only an account key hash is stored in room rows. A pre-existing cookie-owned QA table can be linked once while that original browser session and a verified account are both present. Linking atomically retires the old Host cookie authority and records a separate audit event. Anyone who already lost the sole unlinked legacy session must create a new table. Player seats remain cookie-scoped; the invitation grants only a Player seat and is shared as a code separate from the link. The Host can issue a private recovery code that expires after 10 minutes and transfers the seat once. The Developer panel grants no table permissions.

Integration tests simulate identity assertions at the trusted Worker boundary. Local browser QA can use the Sites mock sign-in in a disposable checkout. A real ChatGPT account sign-in and the production ingress were not tested against this QA build.

## Data and cutover

1. Apply SQL files `0000` through `0007` in order on a fresh QA database. On an existing database, apply only pending migrations. Migration `0005` adds Passkey storage, `0006` adds room join limits, and `0007` adds account profiles. It creates `game_rooms`, `game_role_audit` and `game_system_errors`, then adds the nullable account owner and index without rewriting legacy rows. Each game snapshot and all statistics/history/receipts are keyed by room ID. Role changes use the separate role-audit table. The first verified session of a configured Developer is audited once. The system error table retains only the operation class and timestamp. Record changes to Developer provisioning in the hosting change log.
2. For a future authorized release, take a backup, apply the additive schema, and retain the legacy routes and tables. Enable the new routes separately after checking the app and restoring a backup in QA. No legacy site data is automatically copied into rooms or made visible to newly created seats. Any later import requires an explicit room-owner mapping and a reviewed import job.
3. To roll back room access, disable `ROOMS_ENABLED` and restore application routing to the legacy build. Preserve new rooms and role audit for diagnosis and possible re-enablement. Use the account-aware build to reopen account-owned rooms. An older room build cannot recover an account owner. The legacy tables need no rollback migration. Archive or remove the new tables only after retention and backup have been reviewed.

## Checks

Build, then run `node --test tests/poker-session.test.mjs` and `node tests/rooms-integration.mjs`. The integration suite dispatches requests to the built Worker with a disposable D1 database. The QA compile check is `./node_modules/.bin/tsc --noEmit --incremental false`.

Set `POKERM_PUBLIC_ORIGIN` in the build environment when publishing under a different canonical domain. Open Graph image paths are resolved against this origin.
