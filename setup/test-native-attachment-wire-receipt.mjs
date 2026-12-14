import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = await mkdtemp(join(tmpdir(), "devspace-media-policy-"));
let app, http, provider;
try {
    const cfg = join(scratch, "config"), state = join(scratch, "state"), run = join(scratch, "run");
    const workspace = join(scratch, "fixture-workspace"), configData = join(scratch, "data", "config");
    await Promise.all([cfg, state, run, workspace, configData].map(dir => mkdir(dir, { recursive: true })));
    // No user-profile database, credentials, user workspace, tunnel, or real service.
    Object.assign(process.env, {
        DEVSPACE_PORTABLE_ROOT: scratch, DEVSPACE_PORTABLE_RUN_DIR: run,
        DEVSPACE_PLUGIN_ROOT: join(scratch, "plugins"), DEVSPACE_CONFIG_DIR: cfg, DEVSPACE_STATE_DIR: state,
        DEVSPACE_TOOL_MODE: "codex", DEVSPACE_WIDGETS: "off", DEVSPACE_SUBAGENTS: "0",
        DEVSPACE_LOG_REQUESTS: "0", DEVSPACE_LOG_TOOL_CALLS: "0", DEVSPACE_CONTINUATION_GUARD: "0",
    });
    await writeFile(join(configData, "model-workflow.json"), JSON.stringify({ formatVersion: 1, enabled: false }));
    await writeFile(join(cfg, "config.json"), JSON.stringify({
        host: "127.0.0.1", port: 17746, publicBaseUrl: "http://127.0.0.1:17746",
        allowedRoots: [workspace], stateDir: state, subagents: false, features: { continuationGuard: false },
    }));
    await writeFile(join(cfg, "auth.json"), JSON.stringify({ ownerToken: "synthetic-isolated-default-unused" }));
    const root = "../app/node_modules/@waishnav/devspace/dist/";
    const { createServer } = await import(root + "server.js");
    const { loadConfig } = await import(root + "config.js");
    const { SingleUserOAuthProvider } = await import(root + "oauth-provider.js");
    const { NATIVE_ATTACHMENT_WIRE_BYTES, WIRE_BYTES } = await import(root + "transport-reliability.js");
    const config = loadConfig(process.env);
    app = createServer(config);
    http = app.app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => { http.once("listening", resolve); http.once("error", reject); });
    provider = new SingleUserOAuthProvider(config.oauth, new URL("/mcp", config.publicBaseUrl), state);
    const client = provider.oauthStore.registerClient({
        client_name: "isolated-native-media-test", redirect_uris: ["http://127.0.0.1/callback"],
    }, ["127.0.0.1"]);
    const token = provider.issueTokens(client.client_id, config.oauth.scopes, new URL("/mcp", config.publicBaseUrl)).access_token;
    const url = "http://127.0.0.1:" + http.address().port + "/mcp";
    let session;
    async function rpc(id, method, params = {}) {
        const res = await fetch(url, {
            method: "POST", signal: AbortSignal.timeout(15000),
            headers: {
                "Authorization": "Bearer " + token, "Accept": "application/json, text/event-stream",
                "Content-Type": "application/json",
                ...(session ? { "Mcp-Session-Id": session, "MCP-Protocol-Version": "2025-11-25" } : {}),
            },
            body: JSON.stringify({ jsonrpc: "2.0", ...(id !== undefined ? { id } : {}), method, params }),
        });
        const raw = await res.text();
        if (id === undefined) { assert.equal(res.status, 202, raw); return; }
        assert.equal(res.status, 200, raw.slice(0, 300));
        if (!session) { session = res.headers.get("mcp-session-id"); assert.ok(session); }
        const packets = raw.trim().startsWith("{") ? [JSON.parse(raw)] : [...raw.matchAll(/^data:\s*(\{.*\})\s*$/gm)]
            .map(m => JSON.parse(m[1]));
        const msg = packets.find(packet => packet.id === id);
        assert.ok(msg && !msg.error, JSON.stringify(msg?.error));
        return { result: msg.result, size: Buffer.byteLength(JSON.stringify(msg)) };
    }
    await rpc(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "isolated-fixture", version: "1" } });
    await rpc(undefined, "notifications/initialized");
    const call = (id, name, arguments_) => rpc(id, "tools/call", { name, arguments: arguments_ });
    const opened = await call(2, "open_workspace", { path: workspace });
    const workspaceId = opened.result.structuredContent.workspaceId;
    assert.ok(workspaceId);

    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAarVyFEAAAAASUVORK5CYII=", "base64");
    function pdf(extraLines) {
        let text = "%PDF-1.4\n" + "% Ordinary synthetic attachment fixture.\n".repeat(extraLines);
        const objects = [
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 32 32] >>",
        ];
        const offsets = [];
        for (const [i, item] of objects.entries()) {
            offsets.push(text.length);
            text += (i + 1) + " 0 obj\n" + item + "\nendobj\n";
        }
        const xref = text.length;
        return Buffer.from(text + "xref\n0 4\n0000000000 65535 f \n" + offsets.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("")
            + "trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n", "ascii");
    }
    const smallPdf = pdf(0), largePdf = pdf(10500);
    assert.ok(largePdf.toString("base64").length > NATIVE_ATTACHMENT_WIRE_BYTES);
    assert.ok(largePdf.toString("base64").length + 5000 < WIRE_BYTES,
        "fixture should distinguish media policy from the old generic wire policy");
    await Promise.all([
        writeFile(join(workspace, "small.png"), png),
        writeFile(join(workspace, "small.pdf"), smallPdf),
        writeFile(join(workspace, "large.pdf"), largePdf),
    ]);
    for (const [name, firstId] of [["read_attachment", 10], ["read", 20]]) {
        const img = await call(firstId, name, { workspaceId, path: "small.png" });
        assert.equal(img.result.content.find(b => b.type === "image")?.data, png.toString("base64"));
        const doc = await call(firstId + 1, name, { workspaceId, path: "small.pdf" });
        assert.equal(doc.result.content.find(b => b.type === "resource")?.resource.blob, smallPdf.toString("base64"));
    }
    const args = { workspaceId, path: "large.pdf" };
    const direct = await call(30, "read_attachment", args);
    const generic = await call(31, "read", args);
    for (const answer of [direct, generic]) {
        assert.ok(!answer.result.isError && answer.size < 4096);
        assert.deepEqual(answer.result.content.map(b => b.type), ["text"]);
        const receipt = answer.result.structuredContent.attachmentDelivery;
        assert.equal(receipt.mode, "archived");
        assert.equal(receipt.receiptId, answer.result._meta.devspaceResultReceipt.receiptId);
        assert.equal(receipt.view, "attachment");
        assert.equal(receipt.blockIndex, 0);
    }
    await rpc(32, "ping"); // Same real MCP session, no restart or disconnect.
    await writeFile(join(workspace, "large.pdf"), smallPdf);
    const replay = await call(30, "read_attachment", args);
    const receiptId = direct.result.structuredContent.attachmentDelivery.receiptId;
    assert.equal(replay.result.structuredContent.attachmentDelivery.receiptId, receiptId);
    assert.equal(replay.result.structuredContent.attachmentDelivery.mode, "archived");
    let all = "", offset = 0, id = 100;
    while (offset !== null) {
        const part = await call(id++, "tool_result_read", { receiptId, view: "attachment", offset, maxChars: 60000 });
        assert.ok(!part.result.isError);
        all += part.result.structuredContent.result;
        offset = part.result.structuredContent.nextOffset;
    }
    assert.deepEqual(Buffer.from(all, "base64"), largePdf);
    await rpc(220, "ping");
    console.log(JSON.stringify({
        exactSmallImageAndPdfOnBothTools: true, archiveBothReadToolNames: true,
        sameSessionPingBeforeAndAfterRecovery: true, retrySameReceiptAfterSourceChanged: true,
        paginatedAttachmentExact: true, sourceBytes: largePdf.length,
        payloadBytes: [direct.size, generic.size], genericWireLimitUnchanged: WIRE_BYTES,
    }));
} catch (error) {
    console.error("ISOLATED_MEDIA_TEST_FAILED", error?.stack || error);
    throw error;
} finally {
    await app?.close?.().catch(() => {});
    if (http) await new Promise(resolve => http.close(resolve));
    try { provider?.oauthStore?.close?.(); } catch {}
    // SQLite workers may briefly hold Windows file handles after close.
    // A cleanup problem must not hide an assertion/transport failure.
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 70 })
        .catch(error => console.warn("ISOLATED_FIXTURE_CLEANUP_DEFERRED", error.code));
}
