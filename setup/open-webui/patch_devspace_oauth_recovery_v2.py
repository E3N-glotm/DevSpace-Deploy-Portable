"""Stage and validate DevSpace OAuth/reconnect changes; apply only while WebUI is stopped."""
from __future__ import annotations
import argparse
import ast
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parent.parent
UTILS = ROOT / "env/Lib/site-packages/open_webui/utils"
STAGE = ROOT / "run/devspace-oauth-recovery-v2-stage"
HELPER = ROOT / "run/devspace_session_recovery_v2.py"
MARKER = "# DEVSPACE_OAUTH_RECOVERY_V2_20261204"

def replace_once(s, a, b):
    if s.count(a) != 1:
        raise RuntimeError("Unexpected source anchor: " + a[:100])
    return s.replace(a, b, 1)

def transform_client(s):
    if MARKER in s:
        return s
    s = replace_once(s,
        "from open_webui.utils.mcp.devspace_session_recovery import ensure_public_session, remember_public_session",
        "from open_webui.utils.mcp.devspace_session_recovery_v2 import ensure_public_session, remember_public_session, call_with_recovery")
    s = replace_once(s, "    def __init__(self, get_headers):\n        self.get_headers = get_headers",
        "    def __init__(self, get_headers, force_refresh=None):\n        self.get_headers = get_headers\n        self.force_refresh = force_refresh")
    s = replace_once(s,
        "        if response.status_code == 401:\n            headers = httpx2.Headers(await self.get_headers())\n            if headers.get('Authorization') and headers['Authorization'] != authorization:",
        "        if response.status_code == 401:\n            headers = httpx2.Headers(await self.get_headers())\n"
        "            if headers.get('Authorization') == authorization and self.force_refresh:\n"
        "                headers = httpx2.Headers(await self.force_refresh())\n"
        "            if headers.get('Authorization') and headers['Authorization'] != authorization:")
    s = replace_once(s, "        self._reconnect_lock = asyncio.Lock()",
        "        self._reconnect_lock = asyncio.Lock()\n        self._reconnect_epoch = 0\n        self._reconnect_next_at = 0.0")
    s = replace_once(s, "        remember_public_session(self, url, headers, auth)\n        connected = asyncio.get_running_loop().create_future()",
        "        remember_public_session(self, url, headers, auth)\n        await self._open_session(url, headers, auth)\n\n"
        "    async def _open_session(self, url, headers=None, auth=None):\n"
        "        "+MARKER+"\n        connected = asyncio.get_running_loop().create_future()")
    s = replace_once(s, "        except BaseException:\n            await self.disconnect()\n            raise\n\n    async def run_session(",
        "        except BaseException:\n            await self._close_session()\n            raise\n\n    async def run_session(")
    s = replace_once(s, "        result = await self.client.call_tool(function_name, function_args, read_timeout_seconds=tool_call_timeout)",
        "        result = await call_with_recovery(self, function_name, function_args, tool_call_timeout)")
    s = replace_once(s, "        self._reconnect_enabled = False\n        session_task = self.session_task",
        "        self._reconnect_enabled = False\n        self._reconnect_epoch += 1\n"
        "        await self._close_session()\n\n    async def _close_session(self):\n        session_task = self.session_task")
    for method in ("list_tool_specs", "list_resources", "read_resource"):
        start=s.index("    async def "+method+"(")
        end=s.find("\n    async def ",start+1)
        if end<0:end=len(s)
        part=replace_once(s[start:end], "        if not self.client:\n            raise RuntimeError('MCP client is not connected.')", "        await ensure_public_session(self)")
        s=s[:start]+part+s[end:]
    return s

def transform_oauth(s):
    if MARKER in s:
        return s
    a=s.index("class OAuthClientManager:")
    b=s.index("\nclass OAuthManager:",a)
    part=s[a:b]
    part=replace_once(part,"        self.clients = {}","        self.clients = {}\n        self._refresh_locks = {}\n        self._devspace_oauth_failures = {}\n        "+MARKER)
    part=replace_once(part,"    async def get_oauth_token(self, user_id: str, client_id: str, force_refresh: bool = False):",
        '''    def devspace_oauth_failure(self, user_id, client_id):
        return self._devspace_oauth_failures.get((user_id, client_id))

    def _set_devspace_oauth_failure(self, session, code):
        if session.provider not in ('mcp:devspace', 'mcp:android', 'mcp:mcp'):
            return
        key = (session.user_id, session.provider)
        if code:
            self._devspace_oauth_failures[key] = code
        else:
            self._devspace_oauth_failures.pop(key, None)

    async def get_oauth_token(self, user_id: str, client_id: str, force_refresh: bool = False):''')
    part=replace_once(part,"                log.warning(f'No OAuth session found for user {user_id}, client_id {client_id}')\n                return None",
        "                log.warning(f'No OAuth session found for user {user_id}, client_id {client_id}')\n"
        "                if client_id in ('mcp:devspace', 'mcp:android', 'mcp:mcp'):\n"
        "                    self._devspace_oauth_failures[(user_id, client_id)] = 'reauthorization_required'\n"
        "                return None")
    part=replace_once(part,"                            'retaining session for retry'\n                        )",
        "                            'retaining session for retry'\n                        )\n"
        "                        if not force_refresh and session.expires_at and session.expires_at > datetime.now().timestamp():\n"
        "                            return session.token")
    start=part.index("    async def _refresh_token(self, session) -> dict:")
    end=part.index("    async def _perform_token_refresh(",start)
    part=part[:start]+'''    async def _refresh_token(self, session) -> dict:
        """Single-flight refresh, including re-read after taking the lock."""
        redis = getattr(self.app.state, 'redis', None)
        lock = (redis.lock(f'{REDIS_KEY_PREFIX}:mcp:oauth:refresh_lock:{session.id}', timeout=60, blocking_timeout=55)
                if redis else self._refresh_locks.setdefault(session.id, asyncio.Lock()))
        try:
            async with lock:
                current = await OAuthSessions.get_session_by_id(session.id)
                if not current:
                    self._set_devspace_oauth_failure(session, 'reauthorization_required')
                    return None
                if current.token != session.token and current.expires_at and current.expires_at > datetime.now().timestamp():
                    self._set_devspace_oauth_failure(current, None)
                    return current.token
                refreshed = await asyncio.wait_for(self._perform_token_refresh(current), timeout=40)
                if refreshed:
                    updated = await OAuthSessions.update_session_by_id(current.id, refreshed)
                    if updated:
                        self._set_devspace_oauth_failure(updated, None)
                        return updated.token
                return None
        except Exception as e:
            self._set_devspace_oauth_failure(session, 'refresh_unavailable')
            log.warning('MCP OAuth refresh unavailable for provider %s: %s', session.provider, type(e).__name__)
            return None

'''+part[end:]
    part=replace_once(part,"        if not token_data.get('refresh_token'):\n            log.warning(f'No refresh token available for session {session.id}')",
        "        if not token_data.get('refresh_token'):\n            self._set_devspace_oauth_failure(session, 'reauthorization_required')\n            log.warning(f'No refresh token available for session {session.id}')")
    part=replace_once(part,"                        error_text = await r.text()\n                        log.error(f'Token refresh failed for client_id {client_id}: {r.status} - {error_text}')\n                        return None",
        '''                        try:
                            error_data = JSONCodec.loads(await r.text())
                        except Exception:
                            error_data = {}
                        code = error_data.get('error') if isinstance(error_data, dict) else None
                        description = str(error_data.get('error_description', '')).lower() if isinstance(error_data, dict) else ''
                        if code == 'invalid_client' and 'expired' in description:
                            reason = 'client_secret_expired'
                        elif code in ('invalid_client', 'invalid_grant'):
                            reason = code
                        else:
                            reason = 'refresh_unavailable'
                        self._set_devspace_oauth_failure(session, reason)
                        log.error('MCP OAuth refresh failed for provider %s: HTTP %s (%s)', client_id, r.status, reason)
                        return None''')
    part=replace_once(part,"        except Exception as e:\n            log.error(f'Exception during token refresh for client_id {client_id}: {e}')\n            return None",
        "        except Exception as e:\n            self._set_devspace_oauth_failure(session, 'refresh_unavailable')\n"
        "            log.warning('MCP OAuth refresh transport error for provider %s: %s', client_id, type(e).__name__)\n            return None")
    return s[:a]+part+s[b:]

def transform_tools(s):
    if MARKER in s:
        return s
    a="        )\n        return headers\n\n    # DEVSPACE_LOCAL_MCP_OAUTH_PER_REQUEST_20261105"
    b='''        )
        # DEVSPACE_OAUTH_RECOVERY_V2_20261204
        from open_webui.utils.mcp.devspace_session_recovery_v2 import is_supported
        if (not headers.get('Authorization') and is_supported(mcp_server_connection.get('url', ''))
                and mcp_server_connection.get('auth_type') in ('oauth_2.1', 'system_oauth')):
            manager = request.app.state.oauth_client_manager
            reason = manager.devspace_oauth_failure(user.id, 'mcp:' + server_id)
            if reason:
                error = RuntimeError('DevSpace OAuth authentication unavailable: ' + reason)
                error.devspace_oauth_code = reason
                raise error
        return headers

    # DEVSPACE_LOCAL_MCP_OAUTH_PER_REQUEST_20261105'''
    s = replace_once(s,a,b)
    a="    # DEVSPACE_LOCAL_MCP_OAUTH_PER_REQUEST_20261105"
    b="""    async def force_oauth_headers():
        # A 401 on the known authenticated DevSpace endpoint is pre-dispatch.
        # Refresh once, never resend a write on a transport error.
        manager = request.app.state.oauth_client_manager
        token = await manager.get_oauth_token(user.id, 'mcp:' + server_id, force_refresh=True)
        if not token:
            reason = manager.devspace_oauth_failure(user.id, 'mcp:' + server_id) or 'refresh_unavailable'
            error = RuntimeError('DevSpace OAuth authentication unavailable: ' + reason)
            error.devspace_oauth_code = reason
            raise error
        return await get_headers()

"""+a
    s = replace_once(s,a,b)
    s = replace_once(s,"        OAuthTokenAuth(get_headers)\n        if (mcp_server_connection.get('auth_type') == 'system_oauth'",
        "        OAuthTokenAuth(get_headers, force_refresh=force_oauth_headers if is_local_devspace_dynamic_oauth else None)\n        if (mcp_server_connection.get('auth_type') == 'system_oauth'")
    s = replace_once(s,"        auth = OAuthTokenAuth(get_headers)\n        headers = {}",
        "        auth = OAuthTokenAuth(get_headers, force_refresh=force_oauth_headers)\n        headers = {}")
    return s

def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()

def stage():
    transforms={"oauth.py":transform_oauth,"tools.py":transform_tools,"mcp/client.py":transform_client}
    STAGE.mkdir(parents=True,exist_ok=True)
    manifest={}
    for rel,transform in transforms.items():
        src=UTILS/rel
        updated=transform(src.read_text("utf-8"))
        assert transform(updated)==updated
        ast.parse(updated,filename=rel)
        dst=STAGE/rel;dst.parent.mkdir(parents=True,exist_ok=True);dst.write_text(updated,"utf-8",newline="\n")
        manifest[rel]={"before":digest(src),"after":digest(dst)}
    rel="mcp/devspace_session_recovery_v2.py";dst=STAGE/rel
    ast.parse(HELPER.read_text("utf-8"));shutil.copy2(HELPER,dst)
    manifest[rel]={"before":digest(UTILS/rel) if (UTILS/rel).exists() else None,"after":digest(dst)}
    (STAGE/"manifest.json").write_text(json.dumps(manifest,indent=2),"utf-8")
    return manifest

def apply():
    # No service stop/restart here. Refuse writes while WebUI runs.
    query="Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'open-webui.exe' -or ($_.Name -match '^python' -and $_.CommandLine -match 'open_webui|open-webui.exe|uvicorn') } | Select-Object -ExpandProperty ProcessId"
    running=subprocess.run(["powershell.exe","-NoProfile","-Command",query],capture_output=True,text=True,timeout=15,check=True)
    pids=[int(x) for x in running.stdout.split() if x.isdigit() and int(x)!=os.getpid()]
    if pids:raise RuntimeError("Stop Open WebUI first; active process count: "+str(len(pids)))
    manifest=json.loads((STAGE/"manifest.json").read_text("utf-8"))
    for rel,h in manifest.items():
        src=UTILS/rel;before=digest(src) if src.exists() else None
        if before!=h["before"] or digest(STAGE/rel)!=h["after"]:
            raise RuntimeError("Source changed after staging: "+rel)
    backup=ROOT/"backups"/("devspace-oauth-recovery-v2-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f"))
    backup.mkdir(parents=True,exist_ok=False)
    for rel,h in manifest.items():
        if h["before"]:
            dst=backup/rel;dst.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(UTILS/rel,dst)
    (backup/"manifest.json").write_text(json.dumps(manifest,indent=2),"utf-8")
    done=[]
    try:
        for rel,h in manifest.items():
            target=UTILS/rel;tmp=target.with_suffix(".devspace-v2.tmp")
            shutil.copy2(STAGE/rel,tmp);tmp.replace(target);done.append(rel)
            assert digest(target)==h["after"]
    except BaseException:
        for rel in reversed(done):
            if (backup/rel).exists():shutil.copy2(backup/rel,UTILS/rel)
            else:(UTILS/rel).unlink(missing_ok=True)
        raise
    print("APPLIED",backup)

if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("--apply",action="store_true");parser.add_argument("--confirm-closed",action="store_true")
    args=parser.parse_args()
    if args.apply:
        if not args.confirm_closed:parser.error("--apply requires --confirm-closed")
        apply()
    else:
        print("STAGED",STAGE,len(stage()),"modules; no live files changed")
