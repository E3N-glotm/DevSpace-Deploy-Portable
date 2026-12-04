# DevSpace Portable 1.1.70 dev8

## Network
- Per-server local adapter selection underneath Agent connection mode. Automatic route first, then bounded source-address TCP probes across active IPv4 adapters. Manual mode resolves the chosen adapter's current IP and fails closed if unavailable.
- OpenSSH authentication and reverse SSH forwarding bind the verified source address; Linux Agent identity, private gateway and remote loopback forwarding constraints remain unchanged. H200 was verified with the live existing profile using the new source code: default path failed, WLAN 2 succeeded with authenticated SSH.
- No Windows route, firewall, VPN, global proxy or production profile changes. Existing Linux Agent 1.1.50 remains unchanged. QUIC remains off by default.

## Local MCP concurrency
- Asynchronous Git metadata and doctor subprocesses; same-root concurrent Git inspection coalesces and subprocess concurrency is bounded.
- SQLite write-lock readiness is checked using a separate worker connection, with coalescing, bounded wait, and worker failure recovery. Live synchronous database connections use a 100 ms residual busy timeout instead of 5 s. The existing synchronous transaction interfaces remain in place; this is not a complete database-worker migration.
- Async process log files and bounded pipe/PTY backpressure, retaining dev7 paging and quotas. Coalesced authenticated remote heartbeat writes; SQLite busy during heartbeat persistence no longer disconnects an otherwise valid response.
- Adaptive bounded admission: 32 normal / 8 heavy active requests, 128 pending maximum; heavy pressure reduces heavy admission, control queries are reserved, overload is explicitly reported before execution. No limit added to long-running remote jobs. Batch tool execution is rejected in favor of individual concurrent calls.
- Event loop utilization and delay, admission counts, memory and DB readiness in heartbeat telemetry; independent tunnel supervisor flags stale heartbeat but never force-restarts a running service solely on that evidence.

## Acceptance
- Actual local OAuth/MCP HTTP tests at 4, 12, 24 and 48 concurrent workspace opens, eight parallel asynchronous commands, eight parallel 2 MiB log outputs and external SQLite writer-lock injection. Compared with dev7, 24 concurrent opens: max HTTP 2975 -> 139 ms; max event loop delay 2292 -> 139 ms. 2.2 s external SQLite lock: max HTTP 2213 -> 46 ms; max event loop delay 2259 -> 39 ms. Measurements depend on concurrent host load.
- Remaining limitations: some synchronous SQLite queries, plugin scanning, JSON serialization and other legacy code remain; no guarantee against all possible hangs, and no uncontrolled auto-restart. Native host-key candidate scan retains its original transport path. Production reverse tunnel recovery after install must be verified; no Live files were overwritten.
