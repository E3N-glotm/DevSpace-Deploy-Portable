# Open WebUI companion recovery patch (dev9)

For the existing Windows Open WebUI installation which already has the DevSpace per-request OAuth and public compatibility patches:

1. Copy patch_devspace_oauth_recovery_v2.py and devspace_session_recovery_v2.py into its existing run/ directory. Copy test_devspace_oauth_recovery_v2.py into tests/.
2. Run the patch script without arguments to stage and hash the four modules. This does not modify site-packages or start/stop services.
3. Run the test using the installed environment Python: env/Scripts/python.exe tests/test_devspace_oauth_recovery_v2.py.
4. Stop only Open WebUI using the owner's normal service controls. After confirming it is stopped, use python run/patch_devspace_oauth_recovery_v2.py --apply --confirm-closed. The installer refuses active WebUI processes, checks source hashes, backs up previous files, and rolls back a partial installation. Then start WebUI normally.
5. Install the matching DevSpace dev9 release via the existing updater. Existing owner-local registrations with an unexpired refresh grant and the old default 30-day secret policy migrate automatically. If the grant has actually expired or been revoked, reauthorization is required.

No access token, refresh token, client secret or production configuration is shipped. The patch does not automatically replay an uncertain mutating operation. Receipt candidates are advisory; the original effect must be independently checked. The existing public endpoint allowlist is not expanded except for the exact local DevSpace loopback endpoint.
