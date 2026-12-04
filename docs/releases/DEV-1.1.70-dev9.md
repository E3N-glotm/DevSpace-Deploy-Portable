# DevSpace Portable 1.1.70 dev9

## OAuth lifecycle
- Set the server-controlled SDK dynamic registration client secret expiry policy to 0 (no scheduled secret expiry). Owner authorization, exact redirect/resource checks, access/refresh TTL, rotating refresh tokens and client/token revocation remain unchanged.
- Startup migration is transactionally restricted to legacy 30-day registrations for the exact owner-local Open WebUI callback, with a currently valid refresh grant. Client identity and secret are unchanged; no new grants are issued. Expired/revoked grants, custom expiration policies and other existing clients are not migrated.

## Open WebUI companion
- Optional staged patch in setup/open-webui. Adds authenticated reconnect for the exact local loopback endpoint and preserves the existing public compatibility allowlist. Concurrent reconnects share one lock; explicit task disconnect remains final.
- Serializes concurrent OAuth refresh per session, with a shared Redis lock if configured, re-reads the encrypted session before rotation, bounds network wait, and classifies authentication failures without printing secrets.
- On a confirmed 401 from the known DevSpace OAuth integration, refreshes once with a new access token; transport interruption never blindly replays a mutation. Receipt queries identify candidate outcomes, not guaranteed exact matching after a new session.
- Installation is staged and hash checked, refuses while WebUI is active, backs up previous modules and rolls back partial writes. No production services are stopped by the release builder.

## Acceptance
- 14 real HTTP OAuth assertions, including legacy migration, wrong secret, revoked/expired grants, custom expiration, registration, scope and rotation fencing.
- 9 WebUI tests against staged source and the installed Python SDK: concurrent refresh/reconnect, transient failure, terminal authentication, receipt handling, and real httpx2 401 handling with a mock transport.
- Dev8 networking and Linux Agent remain unchanged. Both sides must be installed before the integrated live behavior is verified; an expired/revoked refresh grant requires user reauthorization.
