# DevSpace Portable 1.2.1

This is a compatibility and update-reliability maintenance release based on 1.2.0.

## Updater and previous clients
- Correct the standalone installer handoff: a historical parent-ui PID is advisory only. The transaction backend identifies the native and Electron executables using their exact installation paths; unrelated processes are not terminated. The source updater wait also checks creation time.
- Preserve the existing block-pack-v2 protocol and original persistent-path boundary. Older updaters can still fetch the normal differential asset. If their old UI handoff fails, use the standalone Update.exe directly or the dedicated repair ZIP. A normal Release cannot silently replace code that failed before installation.
- Repair ZIP changes just the four updater components, supports older 1.1.68 builds missing blockmap-plan.cjs, backs up original files, verifies payload hashes, refuses active update windows, and leaves application version and user configuration unchanged. Use official release SHA-256 to verify the ZIP. Extract it outside the installation, run Repair-Updater.cmd and specify the original Portable root; then authorize the normal update.
- Probe smaller Range samples (64 KiB, retry 16 KiB) with more tolerant timeouts, preserve mirror priority and HTTP 206/exact length requirements, and adapt range timeout/grouping to measured throughput. Low bandwidth is not by itself a failure.
- Cache only content-hash-verified downloaded chunks, recheck digest before reuse; bounded cache (512 MiB, 7 days). Reuse valid staged changed-file updates after checking the official target metadata and revalidating the plan. Serialize stage/apply with a per-root mutex.
- Require explicit user approval before a full ZIP fallback. Keep existing blockmap, incremental chain, file integrity verification and transactional rollback mechanisms.

## Compatibility boundary
This release does not add new persistent plugin paths to the package. The separate RDP plugin distribution changes are deferred so historical blockmap engines do not reject the update. Existing RDP installations and all persistent user data are retained. New release assets include complete ZIP, blockmap, stable update manifest, checksum file and a small independent repair ZIP. Existing versions without remote updater bootstrap require a one-time manual repair if their installer cannot start.

## Verification
See release acceptance records for the actual historical packages and tested paths. The repair does not bypass authentication or expand service privileges. No claim is made that every possible network or process fault can be prevented.
