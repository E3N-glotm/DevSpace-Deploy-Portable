// Preserve MCP auth, replay, and tool execution rules. These helpers only
// clean up the HTTP peer and the wait before an operation may be started.
const PRE_EXECUTION_CANCELLED = "MCP_REQUEST_CANCELLED_BEFORE_EXECUTION";
const EXPECTED_PEER_CODES = new Set([
    "ECONNRESET", "ECONNABORTED", "EPIPE", "ABORT_ERR",
    "ERR_STREAM_PREMATURE_CLOSE", "ERR_STREAM_DESTROYED", "ERR_HTTP2_STREAM_CANCEL",
]);

export class McpPeerClosed extends Error {
    constructor() {
        super(PRE_EXECUTION_CANCELLED);
        this.code = PRE_EXECUTION_CANCELLED;
    }
}

export function maySendMcpResponse(response) {
    return !response.destroyed && !response.headersSent && !response.writableEnded;
}

export function watchMcpPeer(request, response) {
    const controller = new AbortController();
    const peerClosed = () => {
        if (!response.writableFinished && !controller.signal.aborted)
            controller.abort(new McpPeerClosed());
    };
    response.once("close", peerClosed);
    request.once("aborted", peerClosed);
    if (request.aborted || response.destroyed)
        peerClosed();
    return {
        signal: controller.signal,
        dispose() {
            request.off("aborted", peerClosed);
            response.off("close", peerClosed);
        },
    };
}

export function isExpectedMcpPeerClose(error, request, response, signal) {
    const abandoned = !response.writableFinished &&
        (signal?.aborted || request.aborted || response.destroyed);
    return Boolean(abandoned &&
        (error instanceof McpPeerClosed || EXPECTED_PEER_CODES.has(error?.code)));
}

function cancellation(signal) {
    return signal?.reason instanceof McpPeerClosed ? signal.reason : new McpPeerClosed();
}

function requirePeer(signal) {
    if (signal?.aborted)
        throw cancellation(signal);
}

// The SDK calls next() after success, but sends its own 401/403/other OAuth
// response on denial. Observe response settlement; don't alter its decision,
// challenge header, status or reply body, and don't continue a denied request.
export function awaitMcpAuthorization(authorize, request, response, signal) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
            response.off("finish", onEnded);
            response.off("close", onEnded);
            signal?.removeEventListener("abort", onEnded);
        };
        const settle = (allowed, error) => {
            if (settled)
                return;
            settled = true;
            cleanup();
            if (error)
                reject(error);
            else
                resolve(allowed);
        };
        const onEnded = () => settle(false);
        response.once("finish", onEnded);
        response.once("close", onEnded);
        signal?.addEventListener("abort", onEnded, {once: true});
        if (signal?.aborted || !maySendMcpResponse(response)) {
            onEnded();
            return;
        }
        try {
            const handled = authorize(request, response, error =>
                settle(!signal?.aborted && maySendMcpResponse(response), error));
            // One async middleware may still reject after writing its denial.
            // Observe that completion without changing its HTTP response.
            Promise.resolve(handled).catch(error => settle(false, error));
        }
        catch (error) {
            settle(false, error);
        }
    });
}

// DbReadiness.ready() shares a single worker request across callers. Stop only
// this request's wait, not that worker or its other callers. Always observe
// the pending promise even if this peer leaves first.
function waitForReadiness(ready, signal) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const settle = (callback, value) => {
            if (settled)
                return;
            settled = true;
            signal?.removeEventListener("abort", onAbort);
            callback(value);
        };
        const onAbort = () => settle(reject, cancellation(signal));
        signal?.addEventListener("abort", onAbort, {once: true});
        if (signal?.aborted) {
            onAbort();
            return;
        }
        try {
            Promise.resolve(ready()).then(
                result => settle(resolve, result),
                error => settle(reject, error),
            );
        }
        catch (error) {
            settle(reject, error);
        }
    });
}

// Before-effects only. After a successful admission, release ownership passes
// to the calling route; later peer loss must not cancel accepted mutations or
// discard their durable receipt/replay.
export async function acquireMcpAdmission(governor, dbReadiness, name, signal) {
    requirePeer(signal);
    let release;
    try {
        release = await governor.acquire(name, signal);
        requirePeer(signal);
        await waitForReadiness(() => dbReadiness.ready(), signal);
        requirePeer(signal);
        return release;
    }
    catch (error) {
        release?.();
        if (signal?.aborted && error?.message === PRE_EXECUTION_CANCELLED)
            throw cancellation(signal);
        throw error;
    }
}

// Close only a newly constructed transport with no registered session ID.
// A registered session may validly reconnect/replay after its HTTP peer drops.
export async function closeUnregisteredMcpTransport(transport) {
    if (!transport || transport.sessionId)
        return false;
    await transport.close();
    return true;
}
