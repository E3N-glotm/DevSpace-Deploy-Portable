import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const source = readFileSync(resolve(root,
  "vendor/waishnav-devspace/dist/server.js"), "utf8");
const textValue = (regex, name) => {
  const match = source.match(regex);
  assert.ok(match, "Missing DevSpace description: " + name);
  return match[1];
};

const ordinary = textValue(/const ROUTINE_TOOL_TURN_NOTE = "([^"]+)";/, "ordinary");
const precondition = textValue(/const CONVERSATION_CARD_PRECONDITION = "([^"]+)";/, "precondition");
const control = textValue(/registerAppTool\(server, "continuation_task", \{[\s\S]*?description: "([^"]+)"/, "control");
const globalInstructions = textValue(/config\.features\?\.continuationGuard[\s\S]{0,100}\?\s*"([^"]+)"/, "global");

assert.ok(ordinary.length <= 200, ordinary.length);
assert.ok(precondition.length <= 1000, precondition.length);
assert.ok(control.length <= 1600, control.length);
assert.ok(globalInstructions.length <= 1600, globalInstructions.length);
for (const value of [ordinary, precondition, control, globalInstructions]) {
  assert.match(value, /once|ONCE/i);
  assert.match(value, /turn/);
  assert.match(value, /narrat/i);
}
assert.match(ordinary, /tool results or polling within that turn/);
assert.match(control, /tool responses, process polls, continued reasoning/);
assert.match(globalInstructions, /NOT new turns; never recheck status/);
assert.match(globalInstructions, /while disabled, status is read-only/);
assert.match(control, /only when a new generation is required/);

const quoted = String.fromCharCode(96);
const interp = "$" + "{";
assert.ok(source.includes("description: continuationDiscoveryDescription(" + quoted +
  interp + "ROUTINE_TOOL_TURN_NOTE}"), "ordinary tools must use the short note");
assert.ok(!source.includes("description: continuationDiscoveryDescription(" + quoted +
  interp + "CONVERSATION_CARD_PRECONDITION}"), "ordinary tools must not duplicate the full protocol");
assert.match(source, /continuationModelToolAuthorization\(/);
assert.match(source, /preFinalBarrier\(taskContractOutcome\)/);
assert.match(source, /manualTakeover: z\.boolean\(\)\.optional\(\)/);
console.log(JSON.stringify({
  statusOncePerNewTurn: true,
  ordinaryToolPrefixChars: ordinary.length,
  preconditionChars: precondition.length,
  controlDescriptionChars: control.length,
  globalGuidanceChars: globalInstructions.length,
  ordinaryPrefixReductionPercent: Math.round(1000 * (1 - ordinary.length / 1598)) / 10,
  realServerOwnershipGuardPreserved: true,
}, null, 2));
