# DevSpace Portable 1.1.70 dev5 — SSH Agent recovery

- Manual and background recovery use the same identity-fenced manager transaction, rather than dropping a newly negotiated reverse endpoint in the renderer.
- Prefer the saved reverse port, restart only the owned SSH supervisor, and retry with bounded alternative loopback ports if required. SSH transport/authentication failures and unsafe bindings are not treated as port conflicts.
- Read the enrolled Agent's real network config over SSH, update only its verified identity, and require fresh controller heartbeat after migration. Retain the verified alternative and journal if the old route was broken and migration is incomplete; retry the existing journal rather than creating an enrollment.
- Existing direct-route recovery can fall back to an already authorized Agent-only gateway via SSH reverse forwarding. No automatic opening of additional interfaces, controller restart, credential regeneration or broad process kill.
- Single-flight recovery fence for each SSH profile, with dead-owner reclamation.
- Existing healthy Agent is not restarted if its verified config and route agree. Non-loopback binds, host-key changes and revoked identities continue to fail closed.
- Bounded probe reads on early TCP EOF; distinguish no-listener from unsafe binding.
- Version identity corrected to dev5; dev4 continuation/status behavior and Linux Agent 1.1.50 preserved byte-for-byte in the release base.

Validation: `setup/test-dev5-ssh-recovery.mjs` injects the H200 19390->19389 migration, port occupation, failure/retry journal, unchanged port, unsafe binding, direct route fallback, SSH auth rejection, revoked identity and duplicate recovery. The companion test `setup/test-dev5-ssh-migration.mjs` exercises the actual SSH admin migration, fresh-heartbeat success, verified config rollback, and no-stop preflight gate with a mocked SSH transport. Existing SSH tests and Next UI typecheck/build are also required. Actual H200 deployment/reconnection is a separate live acceptance step; this package does not replace D-drive live installation.
