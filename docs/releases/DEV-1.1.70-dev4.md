# DevSpace Portable 1.1.70 dev4 — quiet internal task status

## Problem

Dev3 prepended approximately 1,600 characters of task/card preconditions to
every ordinary MCP tool description. The global server instructions and
continuation_task description repeated several thousand more characters.
Some locally hosted models then narrated ordinary status handshakes repeatedly,
mistaking a tool result or continued reasoning for a new assistant turn.
Narration alone does not prove repeated MCP status calls occurred.

## Changes

- Ordinary read/edit/exec/process tools now receive one short turn-control
  reminder rather than the complete task-card protocol.
- The global instructions and status tool distinguish a NEW assistant turn
  from in-turn tool results, process polling, retries and reconnects.
- A routine successful status handshake is internal and should not appear
  repeatedly in reasoning, progress messages or the user-facing answer.
- Auto-continuation remains opt-in: disabled status is read-only; normal
  tool calls do not create a continuation task or a visible milestone card.
- With auto-continuation enabled, first manual status carries manualTakeover
  once; synthetic turns retain their independent one-time token acknowledgment,
  generation-safe cards, durable task identity and pre-final barriers.
- Host turn completion, process-watch handling, ownership authorization and
  card mount verification are unchanged in the server runtime.

## Verification

- Run setup/test-continuation-guidance-dev4.mjs to measure actual model-facing
  guidance length and verify once-per-turn semantics.
- The dev4 test is also registered in scripts/test-source.ps1 for normal
  release acceptance and CI source validation.
- Run the existing continuation guard/architecture/auto-toggle and MCP wire
  tests; their assertions now check the live server safeguards instead of
  requiring the removed verbose prompt passages.
- Only the controller MCP tool prompts have changed; the Linux Agent stays
  at 1.1.50 and the scoped CUDA fix from dev3 remains present.

## Limitations

This fix reduces prompt repetition but cannot guarantee that every language
model obeys the one-status-per-turn instruction. Without a trusted Host turn
identifier, the server cannot safely suppress all duplicate status requests.
MCP Hosts may cache tool schemas; a connection refresh or controller restart
is necessary after installation. Packaging dev4 does not restart production.
