# DevSpace Portable 1.2.2 dev1

This is a manual-install preview based on the verified 1.2.1 release. It does not replace the stable update channel. Extract to a separate directory; do not overwrite a running Portable installation.

## MCP reliability

- Small images and embedded resources still use native MCP delivery. Larger media is archived before transmission using a conservative media-only envelope budget. The successful response contains a scoped receipt for paged retrieval instead of repeating the native media payload. The general result budget and attachment file-size ceiling are unchanged.
- Peer disconnects during initialization release pre-execution admission and database-readiness waits. OAuth denials settle the request lifecycle without modifying the SDK's denial response or loosening authorization. Registered sessions and already-admitted work retain their existing ownership, replay and receipt protections.
- Windows source CI now prepares the repo-local Git Bash fixture and verifies explicit consent before the updater can fall back to a full download.

## Verification and boundaries

Windows unit and isolated loopback MCP checks cover small media, large archived media, byte-exact paged recovery, same-session calls after receipt delivery, exact-request deduplication and peer cancellation. The preview ZIP is verified against its per-file checksum list.

The separate Open WebUI client must manage its own session reconnection; this package does not modify an existing WebUI installation. A historical oversized result followed by a disconnected client is not enough to prove that the server process crashed. Check the receipt and actual operation outcome before retrying an uncertain write or command.
