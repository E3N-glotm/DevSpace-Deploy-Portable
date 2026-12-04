"""Authenticated MCP reconnect before dispatch; never blindly replay effects."""
import asyncio
import datetime
import json
import logging
import time
import httpx2
from mcp.shared.exceptions import MCPError
from open_webui.utils.mcp.devspace_public_compat import PUBLIC_RESOURCES

LOG = logging.getLogger(__name__)
LOCAL_RESOURCES = frozenset(("http://127.0.0.1:7676/mcp", "http://localhost:7676/mcp"))
# Preserve the previous public-server compatibility boundary, extending only
# to the owner's existing local DevSpace connection. Never change personal
# MCP server egress policy or grant access to a different origin.
SAFE_RETRY = frozenset(("tool_result_list", "tool_result_status", "tool_result_read",
                       "process_log_read", "read_file", "list_files", "grep", "glob"))

def is_supported(url):
    return str(url).rstrip("/") in LOCAL_RESOURCES or str(url).rstrip("/") in PUBLIC_RESOURCES

def remember_public_session(client, url, headers, auth):
    client._reconnect_enabled = is_supported(url)
    client._reconnect_params = dict(url=url, headers=headers, auth=auth) if client._reconnect_enabled else None
    client._reconnect_epoch = getattr(client, "_reconnect_epoch", 0) + 1
    client._reconnect_next_at = 0.0

def error_kind(error):
    if isinstance(error, BaseExceptionGroup):
        kinds = [error_kind(x) for x in error.exceptions]
        if "oauth_reauthorize" in kinds:
            return "oauth_reauthorize"
        if "oauth_unavailable" in kinds:
            return "oauth_unavailable"
        return "transport" if kinds and all(k == "transport" for k in kinds) else None
    code = getattr(error, "devspace_oauth_code", None)
    if code in ("client_secret_expired", "invalid_client", "invalid_grant", "reauthorization_required"):
        return "oauth_reauthorize"
    if code or "No OAuth access token available" in str(error):
        return "oauth_unavailable"
    if isinstance(error, httpx2.RequestError):
        return "transport"
    if isinstance(error, MCPError):
        message = str(getattr(error, "message", error)).lower()
        if message in ("connection closed", "session terminated", "session closed") or "timed out" in message:
            return "transport"
    if type(error).__module__.startswith("anyio") and type(error).__name__ in ("ClosedResourceError", "BrokenResourceError", "EndOfStream"):
        return "transport"
    return None

def reconnect_message(kind):
    if kind == "oauth_reauthorize":
        return "DEVSPACE_MCP_AUTH_REAUTHORIZE: OAuth client credentials or grant are invalid. Reauthorize the DevSpace integration; reconnect cannot bypass authentication."
    if kind == "oauth_unavailable":
        return "DEVSPACE_MCP_AUTH_UNAVAILABLE: OAuth token refresh is temporarily unavailable. No tool was dispatched."
    return "DEVSPACE_MCP_RECONNECT_FAILED: authenticated MCP session unavailable. No new tool was dispatched."

async def ensure_public_session(client, *, failed_client=None):
    if client.client is not None and (failed_client is None or client.client is not failed_client):
        return
    if not client._reconnect_enabled or not client._reconnect_params:
        raise RuntimeError("MCP client is not connected.")
    async with client._reconnect_lock:
        if client.client is not None and (failed_client is None or client.client is not failed_client):
            return
        if not client._reconnect_enabled:
            raise RuntimeError("MCP client is not connected.")
        epoch = client._reconnect_epoch
        params = client._reconnect_params
        delay = max(0.0, getattr(client, "_reconnect_next_at", 0.0) - time.monotonic())
        if delay:
            await asyncio.sleep(min(delay, 2.0))
        await client._close_session()
        failure = None
        for delay in (0.0, 0.25, 0.75):
            if delay:
                await asyncio.sleep(delay)
            if not client._reconnect_enabled or client._reconnect_epoch != epoch:
                raise RuntimeError("DEVSPACE_MCP_SESSION_CLOSED: task explicitly disconnected.")
            try:
                await client._open_session(**params)
                if not client._reconnect_enabled or client._reconnect_epoch != epoch:
                    await client._close_session()
                    raise RuntimeError("DEVSPACE_MCP_SESSION_CLOSED: task explicitly disconnected.")
                client._reconnect_next_at = 0.0
                LOG.info("DevSpace MCP authenticated session restored: %s", client.server_name)
                return
            except Exception as error:
                failure = error_kind(error)
                if failure not in ("transport", "oauth_unavailable"):
                    break
        client._reconnect_next_at = time.monotonic() + 2.0
        raise RuntimeError(reconnect_message(failure)) from None

async def _receipt_candidates(session, name, args, started):
    # Multiple concurrent tasks can invoke the same tool and workspace.
    # Never treat a fuzzy receipt match as proof of the original outcome.
    try:
        params = {"tool": name, "limit": 8}
        if isinstance(args.get("workspaceId"), str):
            params["workspaceId"] = args["workspaceId"]
        result = await session.call_tool("tool_result_list", params, read_timeout_seconds=15)
        if result.is_error:
            return []
        data = result.model_dump(mode="json", by_alias=True).get("structuredContent") or {}
        candidates = []
        for row in data.get("records", []):
            stamp = row.get("startedAt")
            try:
                when = datetime.datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp()
            except (TypeError, ValueError, AttributeError):
                continue
            if when >= started - 2:
                candidates.append({k: row.get(k) for k in ("receiptId", "status", "delivery", "startedAt", "completedAt")})
        return candidates
    except Exception:
        return []

async def call_with_recovery(client, name, args, timeout):
    await ensure_public_session(client)
    session = client.client
    started = time.time()
    try:
        return await session.call_tool(name, args, read_timeout_seconds=timeout)
    except Exception as error:
        kind = error_kind(error)
        if not kind or not client._reconnect_enabled:
            raise
        # Reconnect to the same authenticated integration; never rerun an
        # operation whose effect might have committed before disconnect.
        try:
            await ensure_public_session(client, failed_client=session)
        except Exception as recovery_error:
            raise RuntimeError("DEVSPACE_MCP_OUTCOME_UNKNOWN: connection lost after dispatch. "
                               "Do not replay the operation; verify its receipt and effects. "
                               + str(recovery_error)) from None
        if name in SAFE_RETRY:
            return await client.client.call_tool(name, args, read_timeout_seconds=timeout)
        receipts = await _receipt_candidates(client.client, name, args, started)
        raise RuntimeError("DEVSPACE_MCP_OUTCOME_UNKNOWN: authenticated connection restored. "
                           "Original operation was NOT replayed. Check tool_result_status/read and actual effects before retrying. "
                           "Candidate receipts (not proof of identity): " + json.dumps(receipts, ensure_ascii=False)) from None
