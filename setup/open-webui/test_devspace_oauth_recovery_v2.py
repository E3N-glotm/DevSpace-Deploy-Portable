"""Regression tests against staged WebUI source, real httpx2/MCP SDK; no live writes."""
import ast
import asyncio
import datetime
import importlib.util
import logging
from pathlib import Path
import sys
import types
import unittest
import httpx2
from mcp.shared.exceptions import MCPError
from mcp.types import ErrorData

ROOT=Path(__file__).resolve().parent.parent
STAGE=ROOT/"run/devspace-oauth-recovery-v2-stage"
HELPER=ROOT/"run/devspace_session_recovery_v2.py"
# The compatibility module has no app dependency at import time. Load the
# existing source without importing the WebUI application or touching its DB.
compat=types.ModuleType("open_webui.utils.mcp.devspace_public_compat")
compat.PUBLIC_RESOURCES={"https://devspace.example.test/mcp":"https://devspace.example.test/mcp",
                         "https://android.example.test/mcp":"https://android.example.test/mcp"}
sys.modules[compat.__name__]=compat
spec=importlib.util.spec_from_file_location("devspace_recovery",HELPER)
recovery=importlib.util.module_from_spec(spec);spec.loader.exec_module(recovery)
LOCAL="http://127.0.0.1:7676/mcp"

class Result:
    is_error=False
    def __init__(self,records=None):self.records=records or []
    def model_dump(self,**kw):return {"structuredContent":{"records":self.records}}

class FakeSession:
    def __init__(self,fail=False,records=None):
        self.fail=fail;self.calls=[];self.records=records
    async def call_tool(self,name,args,**kw):
        self.calls.append(name)
        if self.fail:
            raise MCPError(-32000,"Connection closed")
        return Result(self.records if name=="tool_result_list" else None)

class FakeClient:
    def __init__(self,url=LOCAL,session=None):
        self.client=session;self._reconnect_lock=asyncio.Lock();self._reconnect_epoch=0
        self.opens=0;self.closes=0;self.server_name="devspace";self.next_error=None
        self.reopened=FakeSession()
        recovery.remember_public_session(self,url,None,None)
    async def _open_session(self,**kw):
        self.opens+=1;await asyncio.sleep(.01)
        if self.next_error:raise self.next_error
        self.client=self.reopened
    async def _close_session(self):
        self.closes+=1;self.client=None

class RecoveryTests(unittest.IsolatedAsyncioTestCase):
    async def test_local_concurrent_reconnect(self):
        c=FakeClient()
        await asyncio.gather(*(recovery.ensure_public_session(c) for _ in range(32)))
        self.assertEqual(c.opens,1)
        self.assertIs(c.client,c.reopened)
    async def test_public_still_supported_other_origin_unchanged(self):
        self.assertTrue(recovery.is_supported("https://devspace.example.test/mcp"))
        self.assertFalse(recovery.is_supported("http://127.0.0.1:7676/mcp?x=1"))
        c=FakeClient("https://other.test/mcp")
        with self.assertRaisesRegex(RuntimeError,"not connected"):
            await recovery.ensure_public_session(c)
        self.assertEqual(c.opens,0)
    async def test_lost_mutation_not_replayed_receipts(self):
        old=FakeSession(fail=True);c=FakeClient(session=old)
        c.reopened.records=[{"receiptId":"candidate-1","status":"completed",
                             "startedAt":datetime.datetime.now(datetime.timezone.utc).isoformat()}]
        with self.assertRaisesRegex(RuntimeError,"Original operation was NOT replayed") as cm:
            await recovery.call_with_recovery(c,"apply_patch",{"workspaceId":"test"},10)
        self.assertIn("candidate-1",str(cm.exception))
        self.assertEqual(old.calls,["apply_patch"])
        self.assertEqual(c.reopened.calls,["tool_result_list"])
        await recovery.call_with_recovery(c,"tool_result_status",{"receiptId":"candidate-1"},10)
        self.assertEqual(c.reopened.calls[-1],"tool_result_status")
    async def test_read_only_receipt_can_retry(self):
        old=FakeSession(fail=True);c=FakeClient(session=old)
        await recovery.call_with_recovery(c,"tool_result_list",{},10)
        self.assertEqual(old.calls,["tool_result_list"])
        self.assertEqual(c.reopened.calls,["tool_result_list"])
    async def test_terminal_auth_failure_no_retry(self):
        c=FakeClient();e=RuntimeError("expired");e.devspace_oauth_code="client_secret_expired";c.next_error=e
        with self.assertRaisesRegex(RuntimeError,"AUTH_REAUTHORIZE"):
            await recovery.ensure_public_session(c)
        self.assertEqual(c.opens,1)
    async def test_cancelled_task_not_reconnected(self):
        c=FakeClient()
        c._reconnect_enabled=False
        with self.assertRaises(RuntimeError):
            await recovery.ensure_public_session(c)
        self.assertEqual(c.opens,0)
    async def test_transient_reconnect(self):
        c=FakeClient()
        original=c._open_session
        n=0
        async def fail_once(**kw):
            nonlocal n
            n+=1
            if n==1:raise httpx2.ConnectError("temporary")
            await original(**kw)
        c._open_session=fail_once
        await recovery.ensure_public_session(c)
        self.assertEqual(n,2)
    async def test_real_httpx2_401_refresh(self):
        tree=ast.parse((STAGE/"mcp/client.py").read_text("utf-8"))
        cls=next(n for n in tree.body if isinstance(n,ast.ClassDef) and n.name=="OAuthTokenAuth")
        ns={"httpx2":httpx2};exec(compile(ast.fix_missing_locations(ast.Module(body=[cls],type_ignores=[])),"staged-auth","exec"),ns)
        count=0;seen=[];token="old"
        async def get_headers():return {"Authorization":"Bearer "+token}
        async def force():
            nonlocal count,token
            count+=1;token="new";return await get_headers()
        def recv(req):
            seen.append(req.headers.get("Authorization"))
            return httpx2.Response(401 if seen[-1]=="Bearer old" else 200,json={"ok":True})
        async with httpx2.AsyncClient(auth=ns["OAuthTokenAuth"](get_headers,force_refresh=force),
                                     transport=httpx2.MockTransport(recv)) as c:
            r=await c.post(LOCAL,json={"method":"tools/call"})
            self.assertEqual(r.status_code,200)
        self.assertEqual(count,1);self.assertEqual(seen,["Bearer old","Bearer new"])

class OAuthLockTests(unittest.IsolatedAsyncioTestCase):
    async def test_32_concurrent_refresh_single_rotation(self):
        tree=ast.parse((STAGE/"oauth.py").read_text("utf-8"))
        cls=next(n for n in tree.body if isinstance(n,ast.ClassDef) and n.name=="OAuthClientManager")
        methods=[n for n in cls.body if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)) and n.name in
                 ("_refresh_token","_set_devspace_oauth_failure","devspace_oauth_failure")]
        # Execute the actual staged methods against an in-memory OAuthSessions fixture.
        session=types.SimpleNamespace(id="session",user_id="u",provider="mcp:devspace",token={"refresh_token":"old"},expires_at=0)
        class Sessions:
            current=session
            @classmethod
            async def get_session_by_id(cls,id):return cls.current
            @classmethod
            async def update_session_by_id(cls,id,token):
                cls.current=types.SimpleNamespace(**{**vars(cls.current),"token":token,"expires_at":datetime.datetime.now().timestamp()+3600})
                return cls.current
        generated=ast.ClassDef(name="Manager",bases=[],keywords=[],body=methods,decorator_list=[],type_params=[])
        ns={"asyncio":asyncio,"datetime":datetime.datetime,"OAuthSessions":Sessions,
            "log":logging.getLogger("test"),"REDIS_KEY_PREFIX":"test"}
        exec(compile(ast.fix_missing_locations(ast.Module(body=[generated],type_ignores=[])),"staged-refresh","exec"),ns)
        m=ns["Manager"]()
        m.app=types.SimpleNamespace(state=types.SimpleNamespace(redis=None))
        m._refresh_locks={};m._devspace_oauth_failures={}
        count=0
        async def refresh(s):
            nonlocal count
            count+=1;await asyncio.sleep(.02)
            self.assertEqual(s.token["refresh_token"],"old")
            return {"access_token":"new","refresh_token":"rotated"}
        m._perform_token_refresh=refresh
        results=await asyncio.gather(*(m._refresh_token(session) for _ in range(32)))
        self.assertEqual(count,1)
        self.assertTrue(all(x["refresh_token"]=="rotated" for x in results))
        self.assertEqual(m.devspace_oauth_failure("u","mcp:devspace"),None)
        # A missing (revoked/deleted) session must never be refreshed.
        Sessions.current=None
        self.assertIsNone(await m._refresh_token(session))
        self.assertEqual(count,1)
        self.assertEqual(m.devspace_oauth_failure("u","mcp:devspace"),"reauthorization_required")

if __name__=="__main__":
    unittest.main(verbosity=2)
