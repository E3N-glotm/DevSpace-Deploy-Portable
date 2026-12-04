# DevSpace Portable 1.1.70 dev7

## Transport reliability
- Cloudflare QUIC switch in Settings; disabled by default (HTTP/2). Explicit QUIC mode falls back to HTTP/2 after sustained, corroborated edge failures.
- Cloudflared 2026.12.0, official SHA-256 verified. No automatic binary updates.
- 960 KiB serialized JSON-RPC response ceiling. Oversized results are archived and fetched in pages by receipt; no silent loss of the original payload within archive quotas.
- SSE Last-Event-ID replay for compatible clients, bounded 30-minute event retention, and exact retry deduplication within the original session/request/arguments identity.
- Authenticated tool_result_list/status/read support recovery after reconnect. Receipt retention: 48 hours, up to 1 GiB, 12,000 receipts and 64 MiB per result.
- Session cache adapts to reconnect bursts; minimum retention 10 minutes, idle timeout 2 hours, capacity 96 soft / 256 hard. OAuth client binding and explicit eviction logging.
- Local process output archived before buffer clipping, with process_log_read paging. Per-process quota 2 GiB; completed cache 4 GiB / 7 days. Remote agent remains 1.1.50 and its existing cursor semantics are unchanged.
- Actual interrupted SSE/response counters and tunnel DNS/edge diagnostic counters. Periodic public probe interval 30 seconds. Normal cancellation or DNS failure alone does not cause tunnel restart.
- MCP request parser explicitly permits 4 MiB instead of the implicit 100 KiB Express default. Larger requests fail with a structured 413 response.
- Shutdown race guard for late process-exit callbacks after registry closure.

## Verification and limitations
- Isolated real HTTP/SSE interruption/replay and exact retry write-once tests, 16 transport assertions; 62 UI tests and production UI build; seven existing network, protocol, workflow, registry and SSH regression suites.
- Full payload recovery is bounded by archive quotas. Large binary attachments can be fetched in chunks; this is not a native PDF page-rendering interface.
- Clients that do not implement SSE resume must query receipts before retrying mutations. New request IDs are not treated as exact retries.
- Existing production installation is not changed by building this release. Public edge stability and DNS behavior must be verified after installation.
