import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";

// Unit test only. No listener, credentials, installed app, real screenshot,
// network request, or tool/process launch. Mock ordinary attachment handlers,
// exercising the chosen local compactor/journal exports in an isolated process.
// Run from the repository root, or select an isolated source copy explicitly.
const modulePath = resolve(process.env.DEVSPACE_TEST_TRANSPORT_MODULE ??
  "vendor/waishnav-devspace/dist/transport-reliability.js");
const { ToolResultJournal, compactToolResult, compactNativeAttachmentResult,
  nativeAttachmentBudget, NATIVE_ATTACHMENT_WIRE_BYTES, wireBytes, WIRE_BYTES } =
  await import(pathToFileURL(modulePath).href);
const candidate = typeof compactNativeAttachmentResult === "function" && typeof nativeAttachmentBudget === "function";
if (process.env.DEVSPACE_EXPECT_NATIVE_BUDGET === "1") {
  assert.ok(candidate, "Native media budget exports are required for this candidate run");
}
const hash = data => createHash("sha256").update(data).digest("hex");
console.log("transport source sha256", hash(await readFile(modulePath)));
const OWNER = "fixture-owner";
const SESSION = "fixture-session";
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Valid, ordinary generated images: 8-bit RGBA with a solid gradient. Store
// its scanlines without compression to make encoded byte sizes deterministic.
function makePng(width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = 1 + width * 4;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * stride + 1 + x * 4;
      rows[p] = x & 255;
      rows[p + 1] = y & 255;
      rows[p + 2] = (x + y) & 255;
      rows[p + 3] = 255;
    }
  }
  function chunk(type, data) {
    const name = Buffer.from(type);
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    name.copy(out, 4);
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, out.length - 4)), out.length - 4);
    return out;
  }
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 0 })),
    chunk("IEND", Buffer.alloc(0))]);
}

function imageResult(bytes, path = "fixture.png") {
  const metaText = "Native attachment: " + path + " (image/png, " + bytes.length + " bytes).";
  return {
    content: [{ type: "text", text: metaText },
      { type: "image", mimeType: "image/png", data: bytes.toString("base64") }],
    structuredContent: { result: metaText, path, mimeType: "image/png", size: bytes.length, attachmentKind: "image" },
  };
}

function rpc(id, result) { return { jsonrpc: "2.0", id, result }; }
function inlineImage(result) { return result.content.find(block => block.type === "image"); }

async function mockSession(t) {
  const dir = await mkdtemp(join(tmpdir(), "devspace-isolated-media-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let journal = new ToolResultJournal(dir);
  let nextId = 0;
  let reads = 0;
  let failed = false;
  function send(message) {
    assert.equal(failed, false, "The in-memory receiver no longer accepts replies");
    if (wireBytes(message) > WIRE_BYTES) {
      failed = true;
      assert.fail("Compaction failed to keep the normal reply within the wire budget");
    }
    return JSON.parse(JSON.stringify(message));
  }
  return {
    async attachment(name, handler, tool = "read_attachment") {
      const id = ++nextId;
      const args = { workspaceId: "fixture-workspace", path: name };
      const { receipt, retry } = await journal.begin({ owner: OWNER, sessionId: SESSION, rpcId: id,
        tool, args, requestId: "fixture-" + id });
      assert.ok(receipt && !retry);
      reads++;
      const result = await handler();
      await journal.complete(receipt, result);
      const original = rpc(id, result);
      const message = compactToolResult(original, receipt);
      if (candidate && nativeAttachmentBudget(original)) {
        assert.deepEqual(message, compactNativeAttachmentResult(original, receipt),
          "live/replay shared policy must match the native-media receipt envelope");
      }
      return { sent: send(message), uncompressedBytes: wireBytes(original), original };
    },
    reopen() { journal = new ToolResultJournal(dir); },
    async receipt(receiptId, options) {
      const id = ++nextId;
      const { receipt } = await journal.begin({ owner: OWNER, sessionId: SESSION, rpcId: id,
        tool: "tool_result_read", args: { receiptId, ...options } });
      assert.equal(receipt, null, "receipt reads must not create replacement executions");
      const { text, ...meta } = await journal.page(OWNER, receiptId, options);
      const label = "Receipt " + receiptId + " " + meta.view + " offset=" + meta.offset +
        " nextOffset=" + (meta.nextOffset ?? "end") + " totalChars=" + meta.totalChars;
      return send(rpc(id, { content: [{ type: "text", text: label + "\n" + text }],
        structuredContent: { ...meta, result: text } }));
    },
    ping() {
      const id = ++nextId;
      const reply = send(rpc(id, {}));
      assert.deepEqual(reply, { jsonrpc: "2.0", id, result: {} });
      return reply;
    },
    readCount() { return reads; },
  };
}

test("under-budget ordinary image remains an exact inline image; subsequent benign ping", async t => {
  const session = await mockSession(t);
  const expected = makePng(64, 64);
  const { sent, original, uncompressedBytes } =
    await session.attachment("preview.png", async () => imageResult(expected, "preview.png"));
  assert.ok(uncompressedBytes < WIRE_BYTES);
  if (candidate) assert.equal(nativeAttachmentBudget(original), false, "normal thumbnail should fit native media budget");
  assert.deepEqual(sent, original, "compactor should not modify ordinary inline output");
  assert.equal(sent.result.content.length, 2);
  assert.equal(inlineImage(sent.result)?.mimeType, "image/png");
  assert.deepEqual(Buffer.from(inlineImage(sent.result).data, "base64"), expected);
  session.ping();
  assert.equal(session.readCount(), 1);
  t.diagnostic("inline PNG " + expected.length + " B; response envelope " + uncompressedBytes + " B; ping OK");
});

test("over-budget ordinary image defers to a small receipt; paged recovery and subsequent benign ping", async t => {
  const session = await mockSession(t);
  const expected = makePng(448, 448);
  const { sent, uncompressedBytes } =
    await session.attachment("scan.png", async () => imageResult(expected, "scan.png"));
  assert.ok(uncompressedBytes > WIRE_BYTES, "fixture must cross the normal transport inline budget");
  assert.ok(uncompressedBytes <= 2 * WIRE_BYTES, "only a nearby routine media boundary, not a stress request");
  assert.ok(wireBytes(sent) < WIRE_BYTES);
  assert.ok(sent.result.content.length > 0 && sent.result.content.every(block => block.type === "text"));
  const receipt = sent.result._meta?.devspaceResultReceipt;
  assert.ok(receipt?.archived && receipt.receiptId);
  if (candidate) {
    const delivery = sent.result.structuredContent?.attachmentDelivery;
    assert.deepEqual(delivery, { mode: "archived", receiptId: receipt.receiptId, view: "attachment", blockIndex: 0 });
    assert.equal(sent.result.structuredContent.size, expected.length);
  } else {
    assert.equal(receipt.originalBytes, uncompressedBytes);
  }
  session.ping();
  session.reopen();
  const slices = [];
  let offset = 0;
  const pageSize = 60000;
  for (let page = 0; offset !== null && page < 30; page++) {
    const result = (await session.receipt(receipt.receiptId, { view: "attachment", offset,
      maxChars: pageSize, blockIndex: 0 })).result.structuredContent;
    assert.equal(result.receiptId, receipt.receiptId);
    assert.equal(result.offset, offset);
    assert.equal(result.totalChars, expected.toString("base64").length);
    assert.ok(result.result.length > 0 && result.result.length <= pageSize);
    if (result.nextOffset !== null) assert.equal(result.nextOffset, offset + result.result.length);
    slices.push(result.result);
    offset = result.nextOffset;
    session.ping();
  }
  assert.equal(offset, null);
  assert.deepEqual(Buffer.from(slices.join(""), "base64"), expected);
  assert.equal(session.readCount(), 1, "receipt paging never re-runs the image handler");

  const next = makePng(32, 32);
  const again = await session.attachment("small-follow-up.png", async () => imageResult(next, "small-follow-up.png"));
  assert.deepEqual(Buffer.from(inlineImage(again.sent.result).data, "base64"), next);
  session.ping();
  assert.equal(session.readCount(), 2);
  t.diagnostic("receipt PNG " + expected.length + " B; original " + uncompressedBytes +
    " B, compacted " + wireBytes(sent) + " B; " + slices.length + " bounded pages, exact SHA " + hash(expected) +
    "; all same-session pings and follow-up media OK");
});

test("candidate native media budget applies before the general wire ceiling; read alias and benign pings", { skip: !candidate }, async t => {
  assert.ok(NATIVE_ATTACHMENT_WIRE_BYTES > 0 && NATIVE_ATTACHMENT_WIRE_BYTES <= 512 * 1024);
  const session = await mockSession(t);
  let expected;
  let reason;
  for (const width of [128, 192, 256, 320, 384, 400]) {
    const image = makePng(width, width);
    const original = rpc(1, imageResult(image));
    if (wireBytes(original) < WIRE_BYTES && (reason = nativeAttachmentBudget(original))) {
      expected = image;
      break;
    }
  }
  assert.ok(expected, "an ordinary image must cross the candidate media budget but not the generic wire ceiling");
  const { sent, uncompressedBytes } =
    await session.attachment("detail.png", async () => imageResult(expected, "detail.png"), "read");
  assert.ok(uncompressedBytes < WIRE_BYTES);
  assert.ok(sent.result.content.length > 0 && sent.result.content.every(block => block.type === "text"));
  const receipt = sent.result._meta?.devspaceResultReceipt;
  assert.ok(receipt?.archived && receipt.receiptId);
  const delivery = sent.result.structuredContent?.attachmentDelivery;
  assert.equal(delivery?.mode, "archived");
  assert.equal(delivery.receiptId, receipt.receiptId);
  assert.equal(delivery.view, "attachment");
  assert.equal(delivery.blockIndex, 0);
  session.ping();
  const recovered = [];
  let offset = 0;
  for (let page = 0; offset !== null && page < 30; page++) {
    const result = (await session.receipt(receipt.receiptId, { view: "attachment", offset,
      maxChars: 60000, blockIndex: 0 })).result.structuredContent;
    assert.equal(result.offset, offset);
    recovered.push(result.result);
    offset = result.nextOffset;
    session.ping();
  }
  assert.equal(offset, null);
  assert.deepEqual(Buffer.from(recovered.join(""), "base64"), expected);
  assert.equal(session.readCount(), 1);
  t.diagnostic("candidate native decision=" + reason + "; read alias original " + uncompressedBytes +
    " B below WIRE_BYTES, returned " + wireBytes(sent) + " B and recovered exact PNG");
});
