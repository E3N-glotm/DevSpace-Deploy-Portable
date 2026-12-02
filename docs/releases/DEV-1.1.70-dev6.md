# DevSpace Portable 1.1.70 dev6 — adaptive Agent network recovery

- Agent-only gateway reloads its desired configuration every five seconds. Reconcile specific private NIC bindings without restarting MCP; keep the independent loopback listener available, remove vanished interface listeners, and retain healthy sockets on unchanged listeners.
- Recovery uses the kernel-selected private IPv4 source route of an existing saved SSH profile with automatic recovery enabled. Stale addresses are not probed as controller endpoints. Migrate only after a verified remote WebSocket probe and fresh Agent heartbeat, retaining Agent ID, permissions and enrollment.
- Prefer the original connection mode on recovery; try verified new LAN address, SSH reverse via loopback, and an existing configured HTTPS controller when available. Failed speculative LAN bindings roll back. Do not force healthy Agents to restart just to return to a preferred connection mode.
- Move offline-Agent reconciliation from Electron to the running MCP gateway. Poll every 30 seconds, one recovery transaction at a time with a two-minute per-Agent retry cooldown; NIC and selected source-route changes reset the cooldown. Existing SSH profile opt-out and revoked identity remain respected.
- Existing SSH reverse port transaction and config rollback remain in place. No automatic wildcard binding, firewall changes, credential regeneration, enrollment, or broad process kill.
- dev6 changes the gateway and management code; the MCP server status/continuation code and Linux Agent 1.1.50 are unchanged.

Validation: new network fault injection and real Windows listener hot-rebind tests use isolated E-drive paths and ephemeral ports. The tests also launch an isolated headless manager child and verify loopback continuity. Real DHCP/VPN changes on production and actual dev6 installation remain separate live acceptance steps.
