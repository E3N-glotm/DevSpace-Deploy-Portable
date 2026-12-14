import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAgentRuntime } from "./agent-runtime.js";
import { hostHeaderValidation, localhostHostValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { ToolResultJournal,ReplayPool,toolDeliveryScope,deliveryOwner,compactToolResult,compactNativeAttachmentResult,nativeAttachmentBudget,wireBytes,WIRE_BYTES } from "./transport-reliability.js";
import { LoadGovernor,DbReadiness,writeHealth } from "./load-governor.js";
import { watchMcpPeer, awaitMcpAuthorization, acquireMcpAdmission, isExpectedMcpPeerClose, maySendMcpResponse, closeUnregisteredMcpTransport } from "./mcp-http-lifecycle.js";
import { configureInteractiveDatabase,databasePath } from "./db/client.js";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { checkResourceAllowed, resourceUrlFromServerUrl } from "@modelcontextprotocol/sdk/shared/auth-utils.js";
import { registerAppResource, registerAppTool as registerExtAppTool, RESOURCE_MIME_TYPE, } from "@modelcontextprotocol/ext-apps/server";
import express from "express";
import * as z from "zod/v4";
import { applyHunks, applyPatch, countPatchStats, parsePatch, unifiedFilePatch } from "./apply-patch.js";
import { isArtifactDownloadSupportedPlatform, registerArtifactTools, } from "./artifact-tools.js";
import { loadConfig } from "./config.js";
import { createOpenAIIncomingArtifactAdapter, } from "./incoming-artifacts.js";
import { logEvent, requestIp, requestPath, commandPreview, sessionIdPrefix, } from "./logger.js";
import { editFileTool, findFilesTool, grepFilesTool, listDirectoryTool, readFileTool, runShellTool, writeFileTool, } from "./pi-tools.js";
import { SingleUserOAuthProvider } from "./oauth-provider.js";
import { McpSessionRegistry, } from "./mcp-sessions.js";
import { ProcessSessionManager } from "./process-sessions.js";
import { runDoctor } from "./doctor.js";
import { StructuredRuntimeState } from "./runtime-state.js";
import { FileWatchManager } from "./file-watch.js";
import { PermissionRuleEngine } from "./permission-rules.js";
import { PluginManager } from "./plugin-manager.js";
import { registerDynamicPluginTools, registerPluginDispatchTools, registerPluginManagementTools, registerReservedPluginSlots, synchronizePluginSkillRoots } from "./plugin-tools.js";
import { redactValue } from "./redaction.js";
import { DEVSPACE_PROTOCOL_VERSION, DEVSPACE_SERVER_VERSION } from "./capabilities.js";
import { createReviewCheckpointManager } from "./review-checkpoints.js";
import { UiSessionLease } from "./ui-session.js";
import { MemoryStore } from "./memory-store.js";
import { HookManager } from "./hook-manager.js";
import { registerFeatureTools } from "./feature-tools.js";
import { shutdownHttpServer } from "./server-shutdown.js";
import { formatPathForPrompt } from "./skills.js";
import { createWorkspaceStore } from "./workspace-store.js";
import { formatAgentsPath, isRemoteWorkspace, WorkspaceRegistry } from "./workspaces.js";
import { openAiConversationScopeId } from "./request-meta.js";
import { summarizeLocalAgentProfile } from "./local-agent-profiles.js";
import { formatLocalAgentProviderAvailabilitySummary, getLocalAgentProviderAvailabilitySnapshot, } from "./local-agent-availability.js";
import { linuxAgentAsset, RemoteAgentManager } from "./remote-agent-manager.js";
import { startAgentLanGateway } from "./agent-lan-gateway.js";
import { createContinuationSupervisorScheduler } from "./continuation-supervisor.js";
import { createModelWorkerRuntime, safeWorkerPath } from "./model-worker-runtime.js";
import { createModelWorkflowGate } from "./model-workflow-gate.js";
// A single MCP logical tool call may cross the HTTP/SDK handler boundary.
// Bind its *authenticated transport* and optional ChatGPT conversation scope
// once, then use that exact identity for both delegation and authorization.
// AsyncLocalStorage avoids cross-request scope leaks on concurrent calls.
const modelWorkflowRequestScope = new AsyncLocalStorage();
function modelWorkflowScope(context) {
    return modelWorkflowRequestScope.getStore()?.scope
        ?? openAiConversationScopeId(context?._meta);
}
function mcpTaskActor(context,tool) {
    return {source:"mcp",scope:modelWorkflowScope(context),tool};
}
// MCP clients can reconnect without closing the previous transport. Bound stale
// session retention so abandoned MCP servers do not accumulate for the life of the process.
// Each MCP transport owns a complete McpServer/tool registration graph. A
// disconnected client is not guaranteed to send a close request, especially
// across tunnels/VPN changes, so keeping abandoned sessions for a full day can
// retain gigabytes of otherwise unreachable server state. Keep this cache
// explicitly bounded instead of increasing V8's heap limit.
const MCP_SESSION_IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1_000;
const MCP_SESSION_CLEANUP_INTERVAL_MS = 60 * 1_000;
const MCP_SESSION_MAX_ACTIVE = 96;
const MCP_SESSION_HARD_MAX_ACTIVE = 256;
const MCP_SESSION_MIN_RETENTION_MS = 10 * 60 * 1_000;
const WORKSPACE_APP_URI_PREFIX = "ui://devspace/workspace-app";
const LEGACY_CONTINUATION_GUARD_URI = "ui://devspace/continuation-guard.html";
const WORKSPACE_APP_MANIFEST_ENTRY = "workspace-app.html";
// Hidden sender protocol compatibility gate. Increment only when the App-only
// sender contract changes incompatibly. Requiring the current epoch on every
// sender action prevents a superseded pre-upgrade iframe from retaining sender
// authority after a live Portable update.
const CONTINUATION_SENDER_PROTOCOL_EPOCH = 13;
// Epoch 12 and 13 use the same sender wire and authorize-before-send contract.
// dev78's cutoff inference and revocation are enforced by RuntimeState, not by
// the cached iframe. Admit only the verified compatible epoch 12 and normalize
// it at both App bridges; all card, boot, turn and generation CAS checks remain
// strict inside RuntimeState. The exact immutable asset revision is an
// additional executable-authority fence, so a wire-compatible but stale App
// cannot rebind after continuation semantics change. Do not accept arbitrary
// older or future epochs.
const CONTINUATION_SENDER_COMPATIBLE_PROTOCOL_EPOCHS = new Set([12, CONTINUATION_SENDER_PROTOCOL_EPOCH]);
let structuredRuntimeState;
let continuationTaskContractsEnabled = false;
function resultWorkspaceId(result) {
    const structured = result?.structuredContent;
    const value = structured?.workspaceId ?? structured?.workspace?.workspaceId ?? structured?.workspace?.id
        ?? result?._meta?.card?.workspaceId;
    return value ? String(value) : undefined;
}
const CONVERSATION_CARD_PRECONDITION = "Internal protocol: check status once as the first DevSpace call of a NEW assistant turn, never after tool results or polling in that same turn. On the first status of a manual/user turn, set manualTakeover=true exactly once (older cached schema without manualTakeover: note=manual-user-turn-takeover); synthetic turns omit manualTakeover. Automatic continuation is opt-in; while it is disabled, status is a read-only probe and ordinary DevSpace calls do not create continuation records. When automatic continuation is enabled, call continuation_anchor exactly once before substantive DevSpace work only if a new card generation is required. Reuse the lifetime taskId and card across ordinary operations. Do not narrate routine status in reasoning, progress or final responses.";
// Short reminder for ordinary tools; full authority remains server-owned.
const ROUTINE_TOOL_TURN_NOTE = "Internal protocol: check status once at the start of each NEW assistant turn; not again after tool results or polling within that turn. Do not narrate routine status. ";
function preFinalBarrier(outcome) {
    const task = outcome?.task;
    if (!task)
        return undefined;
    const remainingMilestones = Array.isArray(outcome.remainingMilestones)
        ? outcome.remainingMilestones
        : Array.isArray(outcome.nextRequiredMilestones) ? outcome.nextRequiredMilestones : [];
    const finalResponseAllowed = outcome.finalResponseAllowed !== false;
    const preFinalControlRequired = outcome.preFinalControlRequired === true;
    const mustContinueSameTurn = Boolean(outcome.taskIncomplete)
        && (preFinalControlRequired || !finalResponseAllowed);
    return {
        protocol: "devspace-pre-final-barrier-v1",
        taskId: task.id,
        turnLeaseId: task.turnLeaseId,
        syntheticActive: task.deliveryOwner === "synthetic-active",
        taskIncomplete: Boolean(outcome.taskIncomplete),
        preFinalControlRequired,
        finalResponseAllowed,
        mustContinueSameTurn,
        nextAction: mustContinueSameTurn
            ? "CONTINUE_SUBSTANTIVE_WORK_OR_LEGAL_CONTROL"
            : "FINAL_ALLOWED",
        requiredBeforeFinal: String(outcome.requiredBeforeFinal ?? "").trim()
            || "continue substantive work; or call turn-complete for an intentional incomplete stage boundary; or checkpoint with waitingExternal=true only for a genuine external blocker",
        remainingMilestones,
    };
}
function preFinalBarrierText(barrier) {
    if (!barrier?.mustContinueSameTurn)
        return undefined;
    return [
        "DEVSPACE PRE-FINAL BARRIER [MUST OBEY BEFORE ANY USER-VISIBLE FINAL]",
        `taskIncomplete=${barrier.taskIncomplete}; syntheticActive=${barrier.syntheticActive}; preFinalControlRequired=${barrier.preFinalControlRequired}; finalResponseAllowed=${barrier.finalResponseAllowed}; taskId=${barrier.taskId}.`,
        `nextAction=${barrier.nextAction}.`,
        ...(barrier.syntheticActive ? [
            "UNFINISHED SYNTHETIC TURN: A PLAIN OR EMPTY FINAL IS FORBIDDEN WHILE MILESTONES REMAIN.",
            "Continue substantive DevSpace work in this same turn; poll running work to its result and then execute the next runnable step. Partial test progress, checkpoints, and operation counts are not final boundaries.",
            "Only when the server reports preCutoffHandoffRequired=true may the FINAL DevSpace control call be continuation_task action=turn-complete. After accepted Host cutoff handoff, give a concise progress summary. Otherwise finish the task or persist a genuine external blocker.",
            barrier.requiredBeforeFinal,
        ] : [
            "DO NOT produce a final response now. Continue substantive DevSpace work in this same assistant turn. If this incomplete stage is intentionally ready to end after sufficient work, the FINAL DevSpace control call MUST be continuation_task action=turn-complete. Only a genuine unavailable external dependency may use checkpoint waitingExternal=true. A status/progress/checkpoint summary, tool failure, SUSPECTED_STALL, or promise to continue is not a legal final boundary.",
        ]),
        `remainingMilestones=${barrier.remainingMilestones.join(" | ") || "none"}.`,
    ].join("\n");
}
function withContinuationSenderCapability(result, taskContractOutcome, definition, options = {}) {
    if (!result)
        return result;
    const resultResourceUri = result?._meta?.ui?.resourceUri
        ?? result?._meta?.["ui/resourceUri"]
        ?? result?._meta?.["openai/outputTemplate"];
    const descriptorResourceUri = definition?._meta?.ui?.resourceUri
        ?? definition?._meta?.["ui/resourceUri"]
        ?? definition?._meta?.["openai/outputTemplate"];
    const resourceUri = String(resultResourceUri ?? descriptorResourceUri ?? "").trim();
    const includeLegacyOutputTemplate = options.includeLegacyOutputTemplate !== false;
    const capability = structuredRuntimeState && taskContractOutcome?.task?.id
        ? structuredRuntimeState.continuationSenderCapability({
            taskId: taskContractOutcome.task.id,
            conversationScopeId: taskContractOutcome.task.conversationScopeId,
        })
        : undefined;
    if (!capability && !resourceUri)
        return result;
    return {
        ...result,
        _meta: {
            ...(result._meta ?? {}),
            ...(resourceUri
                ? {
                    ui: {
                        ...(definition?._meta?.ui ?? {}),
                        ...(result?._meta?.ui ?? {}),
                        resourceUri,
                    },
                    "ui/resourceUri": resourceUri,
                    ...(includeLegacyOutputTemplate ? { "openai/outputTemplate": resourceUri } : {}),
                }
                : {}),
            ...(capability ? { "devspace/continuation-sender": capability } : {}),
        },
    };
}
// Keep exact-name discovery selective. Shared protocol prose must not make
// every ordinary tool a lexical match for the task-control entry point.
function continuationDiscoveryDescription(description) {
    return String(description ?? "").replaceAll("continuation_task", "task-control tool");
}
function syntheticAckWorkTicket(input, outcome) {
    if (input.action !== "status" || input.manualTakeover || input.readOnlyStatus
        || input.coordinatorInstanceId || outcome.accepted !== true
        || !["continuation-resume-acknowledged", "server-owned-expected-generation-claimed"].includes(outcome.reason))
        return outcome;
    const task = outcome.task;
    const remainingMilestones = Array.isArray(outcome.remainingMilestones)
        ? outcome.remainingMilestones
        : Array.isArray(outcome.nextRequiredMilestones) ? outcome.nextRequiredMilestones : [];
    const requiredMilestones = Array.isArray(task?.requiredMilestones) ? task.requiredMilestones : [];
    const completedMilestones = Array.isArray(task?.completedMilestones) ? task.completedMilestones : [];
    const nextMilestone = remainingMilestones[0];
    const durableProcessHandles = Array.isArray(task?.watchProcessHandles)
        ? task.watchProcessHandles.map((value) => String(value || "").trim()).filter(Boolean).slice(0, 8)
        : [];
    const hasDurableProcess = durableProcessHandles.length > 0;
    const nextExecutableStepRaw = typeof task?.evidence?.pending === "string"
        ? task.evidence.pending
        : typeof task?.evidence?.nextStep === "string" ? task.evidence.nextStep : "";
    const nextExecutableStepText = String(nextExecutableStepRaw || "").trim();
    // A checkpoint can outlive the process it referred to.  Do not project a
    // stale "attach proc_X" instruction into a later synthetic ACK after that
    // exact process has already left watchProcessHandles.  Known process
    // handles come from the durable resume operation capsule, so ordinary text
    // that happens to contain the word "process" is unaffected.
    const knownResumeProcessHandles = Array.isArray(task?.resumeContext?.operations)
        ? task.resumeContext.operations
            .map((operation) => String(operation?.processHandle || "").trim())
            .filter(Boolean)
        : [];
    const referencedKnownProcessHandles = knownResumeProcessHandles.filter((handle) => nextExecutableStepText.includes(handle));
    const staleProcessStep = referencedKnownProcessHandles.some((handle) => !durableProcessHandles.includes(handle));
    const nextExecutableStep = staleProcessStep
        ? undefined
        : nextExecutableStepText.slice(0, 700) || undefined;
    const requiredBeforeFinal = [
        hasDurableProcess
            ? "MANDATORY NEXT OUTPUT: attach/poll the durable DevSpace process " + durableProcessHandles[0] + "; ACK/status is not work."
            : "MANDATORY NEXT OUTPUT: substantive DevSpace tool call; ACK/status is not work.",
        "Continue this task in the same turn across all runnable milestones.",
        "A partial test batch, running process, checkpoint, or operation count never permits a final.",
        hasDurableProcess
            ? "Recover the existing process result before rerunning or replacing its command; then execute the next runnable step."
            : "Poll owned work to its result; then execute the next runnable step.",
        "Use turn-complete only when the server reports preCutoffHandoffRequired=true.",
        "Otherwise finish all required work or persist a genuine unavailable external dependency.",
        nextExecutableStep ? "Immediate durable next step: " + nextExecutableStep : undefined,
        nextMilestone ? `Next milestone: ${nextMilestone}` : "Continue from durable workspace/process state.",
    ].filter(Boolean).join(" ");
    const resumeContext = task?.resumeContext && typeof task.resumeContext === "object"
        ? task.resumeContext
        : undefined;
    const clipResumeText = (value, max = 900) => {
        const text = String(value ?? "");
        return text.length <= max ? text : `${text.slice(0, max)}…`;
    };
    const boundedResumeContext = resumeContext
        ? {
            protocol: resumeContext.protocol,
            capturedAt: resumeContext.capturedAt,
            taskId: resumeContext.taskId,
            workspaceId: resumeContext.workspaceId,
            assistantTurnOwner: resumeContext.assistantTurnOwner,
            deliveryGeneration: resumeContext.deliveryGeneration,
            progressFingerprint: resumeContext.progressFingerprint,
            watchProcessHandles: resumeContext.watchProcessHandles,
            nextMilestone: resumeContext.nextMilestone,
            resumeInstruction: resumeContext.resumeInstruction,
            operations: Array.isArray(resumeContext.operations)
                ? resumeContext.operations.slice(-4).map((operation) => ({
                    tool: operation?.tool,
                    success: operation?.success,
                    workspaceId: operation?.workspaceId,
                    path: operation?.path,
                    command: operation?.command ? clipResumeText(operation.command, 1200) : undefined,
                    processHandle: operation?.processHandle,
                    running: operation?.running,
                    exitCode: operation?.exitCode,
                    files: operation?.files,
                    resultSummary: operation?.resultSummary ? clipResumeText(operation.resultSummary, 1200) : undefined,
                    capturedAt: operation?.capturedAt,
                }))
                : [],
        }
        : undefined;
    const executionContract = {
        protocol: "devspace-synthetic-execution-v3",
        taskId: task?.id,
        turnLeaseId: task?.turnLeaseId,
        taskIncomplete: Boolean(outcome.taskIncomplete),
        continueRequired: outcome.continueRequired !== false,
        continueInSameTurn: outcome.continueInSameTurn === true,
        syntheticWorkMustContinue: outcome.syntheticWorkMustContinue === true,
        preFinalControlRequired: outcome.preFinalControlRequired === true,
        finalResponseAllowed: outcome.finalResponseAllowed !== false,
        mustContinueSameTurn: Boolean(outcome.taskIncomplete)
            && (outcome.syntheticWorkMustContinue === true
                || outcome.preFinalControlRequired === true
                || outcome.finalResponseAllowed === false),
        nextMilestone,
        remainingMilestones,
        ...(nextExecutableStep ? { nextExecutableStep } : {}),
        // Keep the resume capsule in exactly one place: task.resumeContext.
        // Duplicating the same operations again inside executionContract made
        // first synthetic ACKs exceed the bounded wire budget even though the
        // model already receives task.resumeContext in the same payload.  The
        // contract retains the concise resume instruction below, while the
        // durable capsule stays directly addressable and lossless.
        resumeInstruction: resumeContext?.resumeInstruction
            ?? "Resume from the latest durable execution operation. Do not redo workspace/root-cause discovery solely to reconstruct context.",
        requiredBeforeFinal,
    };
    // Projection only: retain the complete evidence/ownership history and
    // generation CAS in RuntimeState, but restore the actionable milestone
    // ledger that pre-dev71 full ACKs exposed to the resumed model. Generation
    // 12 proved that a generic "SUBSTANTIVE_DEVSPACE_WORK" ticket can be ACKed
    // and then abandoned before the first real tool call. Keep this bounded by
    // excluding evidence while making the exact next unit of work unambiguous.
    return {
        accepted: true,
        reason: outcome.reason,
        task: {
            workTicket: "synthetic-execution-v3",
            nextAction: hasDurableProcess ? "ATTACH_OR_POLL_DURABLE_PROCESS_NOW" : "CALL_SUBSTANTIVE_DEVSPACE_TOOL_NOW",
            id: task.id,
            workspaceId: task.workspaceId,
            objective: task.objective,
            state: task.state,
            assistantTurnOwner: task.assistantTurnOwner,
            turnLeaseId: task.turnLeaseId,
            deliveryGeneration: task.deliveryGeneration,
            requiredMilestones,
            completedMilestones,
            nextMilestone,
            ...(nextExecutableStep ? { nextExecutableStep } : {}),
            resumeContext: boundedResumeContext,
            executionContract,
            ...(hasDurableProcess ? { watchProcessHandles: durableProcessHandles } : {}),
        },
        continueRequired: outcome.continueRequired,
        remainingMilestones,
        nextRequiredMilestones: remainingMilestones,
        reanchorRequired: outcome.reanchorRequired === true,
        taskIncomplete: outcome.taskIncomplete,
        continueInSameTurn: outcome.continueInSameTurn,
        syntheticWorkMustContinue: outcome.syntheticWorkMustContinue,
        finalResponseAllowed: outcome.finalResponseAllowed,
        preFinalControlRequired: outcome.preFinalControlRequired,
        requiredBeforeFinal,
    };
}
const agentToolServers = new WeakSet();
function registerAppTool(server, name, definition, handler) {
    const guardedDefinition = continuationTaskContractsEnabled
        && !agentToolServers.has(server)
        && name !== "continuation_anchor"
        && name !== "continuation_task"
        && name !== "continuation_sender"
        ? {
            ...definition,
            description: continuationDiscoveryDescription(`${ROUTINE_TOOL_TURN_NOTE} ${String(definition?.description ?? "").trim()}`.trim()),
            // Data-plane tools expose only the compact pre-final gate. Durable
            // Task Contract/history/resume state stays server-side and is read
            // through continuation_task. Re-emitting the full mutable task on
            // every read/exec/edit made each synthetic step grow with its own
            // history and consumed the resumed turn after only one or two ops.
            ...(definition.outputSchema ? {
                outputSchema: {
                    ...definition.outputSchema,
                    devspacePreFinalBarrier: z.unknown().optional(),
                    anchorToolCallRequired: z.boolean().optional(),
                },
            } : {}),
        }
        : definition;
    const guardedHandler=async (input, context = {}) => {
        // Keep a model-only activity clock for durable continuation recovery.
        // Workspace App status/heartbeat calls are intentionally excluded so a
        // surviving iframe cannot make a truncated assistant turn look active.
        // Ordinary model-originated DevSpace calls refresh this timestamp via
        // their request conversation scope, regardless of whether the tool is
        // headless in the default aggregated-card mode.
        let supervisorDirective;
        let taskContractOutcome;
        const conversationScopeId = openAiConversationScopeId(context?._meta);
        const continuationControlCall = name === "continuation_anchor" || name === "continuation_task" || name === "continuation_sender";
        const setupOnlyCall = name === "open_workspace";
        const automaticContinuationActive = structuredRuntimeState?.autoContinuationEnabled() === true;
        try {
            const coordinatorCall = name === "continuation_task" && Boolean(input?.coordinatorInstanceId);
            const workspaceId = input?.workspaceId ? String(input.workspaceId) : undefined;
            if (automaticContinuationActive && !coordinatorCall && !continuationControlCall && conversationScopeId && structuredRuntimeState) {
                if (continuationTaskContractsEnabled) {
                    taskContractOutcome = structuredRuntimeState.ensureContinuationTaskContract({
                        ...(workspaceId ? { workspaceId } : {}),
                        conversationScopeId,
                        sourceTool: name,
                        substantive: false,
                    });
                }
                else {
                    structuredRuntimeState.touchContinuationModelActivity({ ...(workspaceId ? { workspaceId } : {}), conversationScopeId, substantive: false });
                }
                supervisorDirective = structuredRuntimeState.continuationSupervisorDirective({ ...(workspaceId ? { workspaceId } : {}), conversationScopeId });
            }
        }
        catch {
            // Continuation activity telemetry must never block the requested tool.
        }
        if (continuationTaskContractsEnabled
            && !continuationControlCall
            && name !== "open_workspace"
            && taskContractOutcome?.newMilestoneRequired) {
            const task = taskContractOutcome.task;
            return {
                isError: true,
                content: [textBlock([
                    "DevSpace conversation milestone precondition: new milestone required on the lifetime Task Contract.",
                    `This ChatGPT thread already owns taskId=${task?.id ?? "unknown"}; do not create a shadow task.`,
                    "Before this new user-requested work starts, call continuation_task action=begin with the same taskId/workspaceId and add concise verifiable requiredMilestones for the new work.",
                    "If the user only asked to continue an unfinished milestone, reuse it instead of adding a duplicate. Every manual user message that uses DevSpace requires one fresh visible milestone card when status reports manualRoundCardRequired/milestoneCardRequired/initialAnchorRequired. Synthetic continuation turns reuse that card unless requiredMilestones changes; a synthetic milestone-set revision requires exactly one fresh card generation.",
                ].join("\n"))],
            };
        }
        if (continuationTaskContractsEnabled
            && !continuationControlCall
            && name !== "open_workspace"
            && taskContractOutcome?.initialAnchorRequired) {
            const task = taskContractOutcome.task;
            const anchorBinding = task?.workspaceId
                ? `with taskId=${task.id} and workspaceId=${task.workspaceId}`
                : `with taskId=${task?.id ?? "unknown"}; omit workspaceId until a workspace is opened`;
            return {
                isError: true,
                content: [textBlock([
                    "DevSpace manual-round milestone precondition: visible card required.",
                    `This ChatGPT thread already owns lifetime taskId=${task?.id ?? "unknown"}${task?.workspaceId ? ` and workspaceId=${task.workspaceId}` : " before any workspace has been bound"}.`,
                    `Before any further DevSpace operation, call continuation_anchor ${anchorBinding} and refine its objective/milestones if needed.`,
                    "Keep one lifetime Task Contract per ChatGPT thread. Every manual user message that uses DevSpace gets one fresh visible milestone card. Synthetic continuations reuse it while requiredMilestones is unchanged; a synthetic required-milestone revision rotates exactly one new card generation.",
                    "Keep the same taskId across all user messages and milestone-card revisions; card generations never create a new Task Contract.",
                ].join("\n"))],
            };
        }
        // Register the model request before ownership authorization so durable
        // activity accounting cannot observe an ordinary DevSpace call as
        // detached from the current assistant turn. 1.1.59 dev11 no longer
        // authorizes a replacement turn from request silence or elapsed leases;
        // ATCC completion/timeout is the only completion-driven turn boundary.
        const releaseModelRequest = continuationTaskContractsEnabled
            && automaticContinuationActive
            && !continuationControlCall
            && conversationScopeId
            && structuredRuntimeState
            ? structuredRuntimeState.beginContinuationModelRequest(conversationScopeId)
            : undefined;
        if (continuationTaskContractsEnabled
            && !continuationControlCall
            && conversationScopeId
            && structuredRuntimeState) {
            const authorization = structuredRuntimeState.continuationModelToolAuthorization({ conversationScopeId });
            if (authorization?.accepted === false) {
                releaseModelRequest?.();
                return {
                    isError: true,
                    content: [textBlock([
                        `DevSpace turn-ownership precondition blocked ${name} before execution.`,
                        `reason=${authorization.reason}; taskId=${authorization.taskId ?? taskContractOutcome?.task?.id ?? "unknown"}.`,
                        "Call continuation_task action=status first. A synthetic turn claims the server-owned expected generation without exposing or repeating a token; after that claim, ordinary DevSpace tools are authorized by the persisted generation lease. A newer manual/user turn must instead call status with manualTakeover=true so the runtime atomically supersedes the automatic generation before side effects. If this already-open Host exposes an older cached schema without manualTakeover, use action=status with note=manual-user-turn-takeover as the compatibility CAS; never use that marker from a synthetic/App turn.",
                    ].join("\n"))],
                };
            }
        }
        let result;
        try {
            result = await handler(input, context);
        }
        finally {
            releaseModelRequest?.();
        }
        try {
            const workspaceId = resultWorkspaceId(result) ?? (input?.workspaceId ? String(input.workspaceId) : undefined);
            if (continuationTaskContractsEnabled && automaticContinuationActive
                && !continuationControlCall && conversationScopeId && structuredRuntimeState?.autoContinuationEnabled()) {
                taskContractOutcome = structuredRuntimeState.ensureContinuationTaskContract({
                    ...(workspaceId ? { workspaceId } : {}),
                    conversationScopeId,
                    sourceTool: name,
                    substantive: !setupOnlyCall,
                });
                const processState = result?.structuredContent;
                const directProcessHandle = typeof processState?.processHandle === "string" ? processState.processHandle : undefined;
                const directProcessRunning = typeof processState?.running === "boolean" ? processState.running : undefined;
                const nestedProcessHandle = typeof processState?.process?.processHandle === "string" ? processState.process.processHandle : undefined;
                const nestedProcessRunning = typeof processState?.process?.running === "boolean" ? processState.process.running : undefined;
                const trackedProcessHandle = directProcessHandle ?? nestedProcessHandle;
                const trackedProcessRunning = directProcessRunning ?? nestedProcessRunning;
                if (["exec_command", "write_stdin", "process_attach", "process_kill"].includes(name)
                    && trackedProcessHandle
                    && typeof trackedProcessRunning === "boolean") {
                    structuredRuntimeState.trackContinuationActivityProcess({
                        conversationScopeId,
                        processHandle: trackedProcessHandle,
                        running: trackedProcessRunning,
                    });
                }
                if (!setupOnlyCall) {
                    const resumeContext = structuredRuntimeState.recordContinuationResumeOperation({
                        conversationScopeId,
                        ...(workspaceId ? { workspaceId } : {}),
                        operation: continuationResumeOperation(name, input, result),
                    });
                    if (resumeContext && taskContractOutcome?.task) {
                        // Keep the same successful tool response useful to the
                        // current model while also making the exact working set
                        // durable for a later synthetic turn.
                        taskContractOutcome.task.resumeContext = resumeContext;
                    }
                }
                supervisorDirective = supervisorDirective
                    ?? structuredRuntimeState.continuationSupervisorDirective({ ...(workspaceId ? { workspaceId } : {}), conversationScopeId });
            }
        }
        catch {
            // Task-contract enrichment must never hide the requested tool result.
        }
        const extraContent = [];
        const barrier = preFinalBarrier(taskContractOutcome);
        const barrierText = preFinalBarrierText(barrier);
        // The short barrier deliberately precedes the ordinary tool payload.
        // Long Task Contract prose appended after a successful tool result can
        // be de-prioritized by the model when it is ready to answer. Putting a
        // compact, machine-readable stop condition first makes the legal next
        // action salient without inventing an unsafe silence/lease heuristic.
        const barrierContent = barrierText ? [textBlock(barrierText)] : [];
        if (taskContractOutcome?.newMilestoneRequired) {
            extraContent.push(textBlock([
                "DevSpace lifetime milestone ledger is complete but remains bound to this ChatGPT thread.",
                `Reuse taskId=${taskContractOutcome.task?.id ?? "unknown"} for any new work in this thread.`,
                "If the current user request introduces new DevSpace work, the next control action must be continuation_task action=begin with the same taskId/workspaceId and new verifiable requiredMilestones before any substantive tool call or user-visible completion.",
                "If this is only a request to continue an unfinished milestone, do not append a duplicate milestone. Each manual user message that actually uses DevSpace gets exactly one fresh visible card. Synthetic resumes, reconnects and workspace switches reuse it while requiredMilestones is unchanged; a synthetic milestone-set revision gets one new card generation.",
            ].join("\n")));
        }
        // open_workspace stays statically headless in widgets=changes because
        // attaching a UI resource to every legitimate reopen/reconnect would
        // create duplicate ChatGPT cards within one manual round. A successful
        // first open, however, is easy for models to treat as the end of the
        // workflow and skip the round's required continuation_anchor. Preserve
        // the opened workspace, but hard-gate later work until this round's
        // one permitted UI issuance is requested.
        if (continuationTaskContractsEnabled
            && taskContractOutcome?.anchorMountVerificationPending) {
            const task = taskContractOutcome.task;
            extraContent.push(textBlock([
                "DevSpace milestone card issuance is awaiting iframe verification, but substantive work remains enabled.",
                `Reuse taskId=${task?.id ?? "unknown"}; never call continuation_anchor again for this issuance.`,
                "The existing requested card/generation remains authoritative. Continue read/edit/shell work normally; a later trusted Workspace App transport may bind the issued sender capability and the original iframe ACK may still arrive asynchronously.",
            ].join("\n")));
        }
        if (continuationTaskContractsEnabled
            && name === "open_workspace"
            && taskContractOutcome?.initialAnchorRequired) {
            const task = taskContractOutcome.task;
            const openedWorkspaceId = task?.workspaceId ?? resultWorkspaceId(result) ?? "unknown";
            const anchorRequiredText = [
                "DevSpace manual-round milestone precondition: visible card required immediately after open_workspace.",
                `The workspace opened successfully as ${openedWorkspaceId}, but this manual user round has not issued its milestone card yet.`,
                `MANDATORY NEXT TOOL CALL: continuation_anchor with taskId=${task?.id ?? "unknown"} and workspaceId=${openedWorkspaceId}. This is the only UI-bearing anchor issuance permitted for this manual round.`,
                "Do not answer the user, call another substantive DevSpace tool, or treat open_workspace as a completed workflow before that required anchor call succeeds.",
                "After issuance, do not call continuation_anchor again even if ACK is delayed. The requested card remains authoritative and substantive work may continue headless while verification arrives asynchronously.",
                "After a verified mount, synthetic continuations reuse the same card while requiredMilestones is unchanged. A synthetic required-milestone revision or a later manual user message may rotate one new card generation, always reusing the same lifetime taskId/Task Contract.",
            ].join("\n");
            return {
                ...result,
                isError: true,
                content: [...(Array.isArray(result?.content) ? result.content : []), ...extraContent, textBlock(anchorRequiredText)],
                structuredContent: result?.structuredContent && typeof result.structuredContent === "object"
                    ? {
                        ...result.structuredContent,
                        anchorToolCallRequired: true,
                    }
                    : result?.structuredContent,
            };
        }
        const senderCapableResult = withContinuationSenderCapability(result, taskContractOutcome, guardedDefinition, {
            includeLegacyOutputTemplate: name !== "continuation_anchor",
        });
        if (!supervisorDirective?.reanchorRequired) {
            if (extraContent.length === 0 && barrierContent.length === 0) return senderCapableResult;
            return {
                ...senderCapableResult,
                content: [...barrierContent, ...(Array.isArray(senderCapableResult?.content) ? senderCapableResult.content : []), ...extraContent],
                structuredContent: senderCapableResult?.structuredContent && typeof senderCapableResult.structuredContent === "object"
                    ? { ...senderCapableResult.structuredContent, devspacePreFinalBarrier: barrier }
                    : senderCapableResult?.structuredContent,
            };
        }
        const maintenanceText = [
            "DevSpace manual-round milestone card required (single issuance for this round; this is NOT a continuation trigger):",
            `The lifetime task ${supervisorDirective.taskId} has not issued this manual round's milestone-card result yet.`,
            `Before the next substantive DevSpace step, call continuation_anchor exactly once with the SAME taskId=${supervisorDirective.taskId}${supervisorDirective.workspaceId ? `, workspaceId=${supervisorDirective.workspaceId}` : ""}, continuationMode=${supervisorDirective.continuationMode}.`,
            "If the returned card has not ACKed yet, never issue a recovery anchor. Continue substantive work headless against the same task/card generation while verification and sender transport recover asynchronously.",
            "After verification, synthetic assistant turns, reconnects, refreshes, service restarts, workspace switches and iframe rehydrates reuse the immutable card while requiredMilestones is unchanged. A synthetic required-milestone revision or later manual user message starts one fresh card generation.",
        ].join("\n");
        return {
            ...senderCapableResult,
            content: [...barrierContent, ...(Array.isArray(senderCapableResult?.content) ? senderCapableResult.content : []), ...extraContent, textBlock(maintenanceText)],
            structuredContent: senderCapableResult?.structuredContent && typeof senderCapableResult.structuredContent === "object"
                ? { ...senderCapableResult.structuredContent, devspacePreFinalBarrier: barrier }
                : senderCapableResult?.structuredContent,
        };
    };
    return registerExtAppTool(server,name,guardedDefinition,async(input,context={})=>{
        const delivery=toolDeliveryScope.getStore();
        try{
            const result=await guardedHandler(input,context);
            // Persist actual handler completion before SDK cancellation or
            // a disconnected HTTP response can discard the result.
            if(delivery?.receipt)await delivery.journal.complete(delivery.receipt,result).catch(()=>{});
            return result;
        }catch(error){
            if(delivery?.receipt)await delivery.journal.fail(delivery.receipt).catch(()=>{});
            throw error;
        }
    });
}
const WRITE_TOOL_ANNOTATIONS = {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
};
const EDIT_TOOL_ANNOTATIONS = {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
};
const SHELL_TOOL_ANNOTATIONS = {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
};
const READ_ONLY_TOOL_ANNOTATIONS = {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
};
function shouldAttachWidget(config, kind) {
    // The continuation card must have exactly one deliberate UI-bearing entry
    // point. open_workspace may be called again after a connector rehydrate or
    // workspace recovery, and ChatGPT renders every UI-bearing tool invocation
    // as a new conversation card. Mounting the recovery App from both
    // open_workspace and continuation_anchor therefore accumulates duplicate
    // cards for the same persisted task. Keep open_workspace headless in the
    // normal `changes` mode and reserve the recovery surface for the explicit
    // continuation_anchor call. `widgets=full` remains the opt-in compatibility
    // mode where workspace tools render their normal cards.
    if (kind === "continuation-anchor")
        return Boolean(config.features?.continuationGuard);
    switch (config.widgets) {
        case "off":
            return false;
        case "changes":
            // Keep data-processing and mutation tools headless. ChatGPT renders every
            // MCP invocation in its own native activity stream, so attaching the same
            // iframe to open/read/run/edit calls only creates repeated cards. The final
            // show_changes call is the dedicated render tool for the consolidated
            // operation timeline, diff, and artifact previews.
            return kind === "show_changes";
        case "full":
            return true;
    }
}
function toolInvocationStatus(kind) {
    switch (kind) {
        case "workspace":
            return { invoking: "正在打开工作区…", invoked: "工作区已就绪" };
        case "runtime":
        case "shell":
            return { invoking: "正在运行命令…", invoked: "命令已完成" };
        case "read":
            return { invoking: "正在读取文件…", invoked: "文件读取完成" };
        case "write":
        case "edit":
            return { invoking: "正在修改文件…", invoked: "文件修改完成" };
        case "show_changes":
            return { invoking: "正在汇总文件变更…", invoked: "文件变更已汇总" };
        case "review":
            return { invoking: "正在读取会话变更…", invoked: "会话变更已读取" };
        case "continuation-anchor":
            return { invoking: "正在建立续轮锚点…", invoked: "续轮锚点已就绪" };
        case "search":
            return { invoking: "正在搜索工作区…", invoked: "工作区搜索完成" };
        case "directory":
            return { invoking: "正在查看目录…", invoked: "目录读取完成" };
        default:
            return { invoking: "正在执行 DevSpace 操作…", invoked: "DevSpace 操作已完成" };
    }
}
function toolWidgetDescriptorMeta(config, kind) {
    const securitySchemes = [
        {
            type: "oauth2",
            scopes: [...config.oauth.scopes],
        },
    ];
    const status = toolInvocationStatus(kind);
    const baseMeta = {
        securitySchemes,
        "openai/toolInvocation/invoking": status.invoking,
        "openai/toolInvocation/invoked": status.invoked,
    };
    const attachWorkspaceApp = shouldAttachWidget(config, kind);
    if (!attachWorkspaceApp) {
        return {
            securitySchemes,
            _meta: baseMeta,
        };
    }
    // Keep one Host-facing Workspace App resource identity for every visible
    // DevSpace result.  The dedicated continuation-anchor URI remains readable
    // below as a transcript/cache compatibility alias, but advertising that
    // second identity from the tool descriptor caused current ChatGPT Hosts to
    // render only the outer result shell without ever issuing resources/read.
    // v1.1.48 used the main Workspace App URI for continuation_anchor and is
    // the last Host-proven mount shape. App-callable task/sender targets stay
    // separate from that visible source, so sharing this resource identity does
    // not make the UI-bearing anchor itself callable by the component.
    const appUri = workspaceAppUri(config);
    return {
        securitySchemes,
        _meta: {
            ...baseMeta,
            ui: {
                resourceUri: appUri,
                visibility: ["model"],
            },
            // ChatGPT compatibility alias. The standards-first ui.resourceUri field
            // remains authoritative, but this improves rendering on older snapshots.
            "openai/outputTemplate": appUri,
        },
    };
}
function appCallableToolMeta(config, kind) {
    const base = toolWidgetDescriptorMeta(config, kind);
    return {
        ...base,
        _meta: {
            ...(base._meta ?? {}),
            ui: {
                ...(base._meta?.ui ?? {}),
                visibility: ["model", "app"],
            },
            // ChatGPT Apps SDK compatibility alias for allowing calls from the
            // rendered widget. Keep the tool headless by omitting resourceUri.
            "openai/widgetAccessible": true,
        },
    };
}
function senderHostCompatibleToolMeta(config, kind) {
    const securitySchemes = [
        {
            type: "oauth2",
            scopes: [...config.oauth.scopes],
        },
    ];
    const status = toolInvocationStatus(kind);
    return {
        securitySchemes,
        _meta: {
            securitySchemes,
            "openai/toolInvocation/invoking": status.invoking,
            "openai/toolInvocation/invoked": status.invoked,
            ui: {
                // Current ChatGPT Hosts do not reliably proxy Apps-SDK
                // callServerTool requests to app-only tools. Older DevSpace
                // releases proved the model+app bridge is Host-compatible.
                // Keep the sender service itself capability-locked, but expose
                // the transport at the Host layer to both surfaces so a mounted
                // Workspace App can actually reach it.
                visibility: ["model", "app"],
            },
            "openai/widgetAccessible": true,
        },
    };
}
const toolNames = {
    openWorkspace: "open_workspace",
    read: "read",
    attachment: "read_attachment",
    write: "write",
    edit: "edit",
    grep: "grep",
    glob: "glob",
    ls: "ls",
    shell: "bash",
};
function permissionInstruction(config) {
    const permissions = config.permissions;
    if (permissions.profile === "full-access") {
        return "The owner has explicitly enabled full local-user access on the Windows control plane. Local commands may use any current-user-accessible Windows path. Remote Linux workspaces follow each enrolled Agent's own remote access mode and the Linux service user's OS permissions. Commands may perform requested network access, credential-manager access, shell-based file changes, installers, package managers, and long-running or interactive processes within the active backend's OS boundary. This does not grant administrator, SYSTEM, UAC-elevated, root, or sudo privileges.";
    }
    if (permissions.profile === "custom") {
        const enabled = [
            permissions.allowExternalPaths ? "external paths" : undefined,
            permissions.allowArbitraryCommands ? "arbitrary commands" : undefined,
            permissions.allowShellMutation ? "shell file mutation" : undefined,
            permissions.allowNetworkAccess ? "network and SSH access" : undefined,
            permissions.allowCredentialAccess ? "credential API access" : undefined,
            permissions.allowInteractiveProcesses ? "interactive PTY processes" : undefined,
            permissions.allowPersistentProcesses ? "persistent process sessions" : undefined,
        ].filter(Boolean);
        const disabled = [
            !permissions.allowExternalPaths ? "external paths" : undefined,
            !permissions.allowArbitraryCommands ? "arbitrary commands outside ordinary coding workflows" : undefined,
            !permissions.allowShellMutation ? "shell file mutation" : undefined,
            !permissions.allowNetworkAccess ? "network and SSH access" : undefined,
            !permissions.allowCredentialAccess ? "credential API access" : undefined,
            !permissions.allowInteractiveProcesses ? "interactive PTY processes" : undefined,
            !permissions.allowPersistentProcesses ? "persistent process sessions" : undefined,
        ].filter(Boolean);
        return `The owner selected a custom permission profile. Enabled: ${enabled.join(", ") || "none"}. Disabled: ${disabled.join(", ") || "none"}. Follow those owner-selected capability declarations.`;
    }
    return "The workspace permission profile is active. Keep file paths inside the opened workspace, prefer structured file tools for changes, and use command tools for ordinary coding, inspection, build, test, package, and version-control workflows.";
}
function commandToolDescription(config, toolName) {
    if (config.permissions.allowArbitraryCommands) {
        return `Run a command in the opened workspace backend. Local workspaces execute as the current Windows user; remote-agent workspaces execute directly on the selected Linux host as the Agent service user, without SSH/SFTP. The owner has authorized arbitrary host commands, network operations, credential helpers, shell-based file changes, installers, and long-running or interactive processes when requested. Use tty=true for commands that require a real console. Call open_workspace first and pass workspaceId. Windows ACLs/UAC apply locally; Linux allowedRoots and the Agent user's permissions apply remotely. For monitoring independent training/watchers, do not launch sleep 200/300/900 commands just to delay another read; read the latest saved snapshot or use process_attach with yieldTimeMs=0 instead.`;
    }
    const mutation = config.permissions.allowShellMutation
        ? "Shell-based file changes are authorized."
        : "Prefer structured write/edit/apply_patch tools for file changes.";
    return `Run a command inside an open workspace for coding, inspection, tests, builds, package scripts, version control, and other owner-authorized operations. ${mutation} Call open_workspace first and pass workspaceId. For monitoring independent training/watchers, do not launch sleep 200/300/900 commands just to delay another read; read the latest saved snapshot or use process_attach with yieldTimeMs=0 instead.`;
}
function workingDirectoryDescription(config) {
    return config.permissions.allowExternalPaths
        ? "Working directory. Relative paths resolve from the workspace root. Local absolute paths may use current-user-accessible Windows locations; remote absolute paths remain confined to the opened Linux workspace root. Defaults to the workspace root."
        : "Working directory relative to the workspace root. Remote Linux paths remain confined by the opened workspace and Agent allowedRoots. Defaults to the workspace root.";
}
function serverInstructions(config) {
    const artifactInstruction = config.artifactsEnabled && isArtifactDownloadSupportedPlatform()
        ? " When the user supplies or generates a file that is not present on the DevSpace host, use download_artifact with its native file value, the existing workspace ID, and a suitable relative destination path chosen from the user's request and project structure. The tool refuses to overwrite an existing destination and returns the normalized workspace-relative path. Use normal workspace tools when explicit inspection, replacement, movement, renaming, or deletion is needed. Do not recreate binary files with write/edit calls or place signed URLs, native file objects, base64 content, or invented host paths in shell commands or logs."
        : "";
    const showChangesInstruction = config.widgets !== "off"
        ? " If the turn successfully modifies files by creating, editing, overwriting, deleting, moving, or applying patches, call show_changes exactly once for that workspace after the final related file change and before your final response so the user can inspect the aggregate diff for that turn. Do not call it after every individual file change; do not skip it because individual file-change tools already returned diffs."
        : "";
    const permissions = permissionInstruction(config);
    const featureInstruction = [
        config.features?.memories
            ? " Explicit DevSpace memories are user-managed local records returned by open_workspace or memory_list; use them only when relevant and never infer or save a memory without an explicit memory_upsert call."
            : "",
        config.features?.hooks
            ? " Configured lifecycle hooks run deterministically around workspace, command, mutation, review, and rollback events; do not simulate hooks with ad-hoc shell commands."
            : "",
        config.features?.computerUse && config.permissions.allowComputerUse
            ? " Computer Use is available while the local Portable UI is open. Prefer computer_browser for reading or refreshing web pages; use an F5 keypress to refresh a focused browser without CDP. For visual targets use computer_snapshot, and pass its snapshotId to computer_action with points in image pixels or normalized coordinates. Prefer workspace/file tools for file operations."
            : "",
        config.features?.uiSessionReview
            ? " show_changes also reports aggregate changes since the persisted workspace session captured its first structured-mutation baseline. Session rollback restores the tracked structured paths, creates a pre-rollback safety snapshot, and requires the exact confirmation token returned by the review result. The same bounded sparse-journal model is used for local and remote-agent workspaces; arbitrary shell side effects outside tracked paths are not claimed as rollback-safe."
            : "",
        config.features?.continuationGuard
        ? " DevSpace turn control is internal: never narrate routine status checks, task IDs or card protocol unless an actual error prevents user work. Call the task-control status tool exactly once before the first DevSpace operation of each NEW assistant turn. Tool results, continued reasoning, multiple commands, process polls, retries, reconnects and workspace switches within the same assistant turn are NOT new turns; never recheck status simply because another tool returned. On the first status of each manual/user turn, set manualTakeover=true exactly once, or use note=manual-user-turn-takeover with an older cached schema. Synthetic resumed turns omit manualTakeover and acknowledge an issued deliveryToken once. Automatic continuation is opt-in: while disabled, status is read-only and ordinary tools create no task record or card. When enabled, call continuation_anchor once only if the server requires a new card generation; reuse the same taskId/card for unchanged milestones. Respect finalResponseAllowed/preFinalControlRequired, continue executable work until verified complete, or sign an intentional unfinished stage boundary with turn-complete; only a genuine external blocker may use checkpoint waitingExternal=true. Never infer turn timeout from silence or fabricate Host confirmations. Retry transient transport failures and inspect durable state before replaying uncertain side effects. "
            : "",
].join("");
    const compactActivityInstruction = " Keep tool calls task-driven and minimal because the client may expose every MCP invocation and its JSON arguments in a native activity panel. Do not call capabilities, doctor, session_list, session_resume, or show_changes merely to demonstrate or test the UI. Do not issue no-op diagnostics after the required result is already known. Use show_changes only once after actual file modifications.";
    if (config.toolMode === "codex") {
        return `Use DevSpace as a local-or-remote coding workspace. Call ${toolNames.openWorkspace} once per project folder or worktree and reuse its workspaceId. Remote Linux projects use devspace://<agent-id-or-name>/absolute/linux/path and then use the same tools as local projects; do not fall back to SSH merely because the workspace is remote. Use ${toolNames.read} for direct file reads, apply_patch for structured multi-file modifications, exec_command for commands, and write_stdin to poll or interact with running processes. ${permissions} Follow instructions returned by ${toolNames.openWorkspace}; read applicable instruction files before working in their scope.${featureInstruction}${artifactInstruction}${showChangesInstruction}${compactActivityInstruction}`;
    }
    const inspection = config.toolMode !== "full"
        ? `In minimal tool mode, ${toolNames.grep}, ${toolNames.glob}, and ${toolNames.ls} are disabled; use ${toolNames.shell} with command-line tools such as grep, rg, find, ls, and tree for search and directory inspection. `
        : `Prefer ${toolNames.read}, ${toolNames.grep}, ${toolNames.glob}, and ${toolNames.ls} for file inspection. `;
    const skills = config.skillsEnabled
        ? `When ${toolNames.openWorkspace} returns available skills and a task matches a skill, use ${toolNames.read} to read that skill's path before proceeding. Skill paths may be outside the workspace, but ${toolNames.read} only permits advertised SKILL.md files and files under already-loaded skill directories. `
        : "";
    const agentsMd = `Follow instructions returned by ${toolNames.openWorkspace}. Before working under a path listed in availableAgentsFiles, use ${toolNames.read} to inspect that instruction file and follow it. `;
    const shellGuidance = config.permissions.allowArbitraryCommands
        ? `${toolNames.shell} may run arbitrary owner-requested commands in the active workspace backend: current Windows user for local workspaces, Linux Agent service user for remote workspaces. `
        : `Prefer ${toolNames.edit} for targeted modifications, ${toolNames.write} only for new files or complete rewrites, and ${toolNames.shell} for tests, builds, git inspection, package scripts, and commands that are better executed by the shell. `;
    return `Use DevSpace as a local-or-remote coding workspace. Remote Linux projects use devspace://<agent-id-or-name>/absolute/linux/path and remain transparent after open_workspace: reuse the returned workspaceId with the same file/search/edit/review/process tools instead of opening SSH/SFTP sessions. Call ${toolNames.openWorkspace} once per project folder or worktree to obtain a workspaceId. Reuse that same workspaceId for all later file, search, edit, write, show-changes, and shell tools in that folder; do not call ${toolNames.openWorkspace} again unless switching folders/worktrees, changing checkout/worktree mode, the workspaceId is rejected as unknown, or the user explicitly asks to reopen. ${agentsMd}${skills}${inspection}${shellGuidance}${permissions}${featureInstruction}${artifactInstruction}${showChangesInstruction}${compactActivityInstruction}`;
}
function formatVisibleAgent(agent) {
    const model = agent.model ? `, model ${agent.model}` : "";
    const thinking = agent.thinking ? `, thinking ${agent.thinking}` : "";
    const availability = agent.providerAvailable === false
        ? `, unavailable: ${agent.providerUnavailableReason ?? "provider unavailable"}`
        : "";
    return `${agent.name} (${agent.provider}${model}${thinking}${availability})`;
}
function formatUnavailableAgentProvider(provider) {
    return `${provider.name} (${provider.reason ?? "unavailable"})`;
}
function resultOutputSchema(extra = {}) {
    return {
        result: z
            .string()
            .describe("Model-readable result text for follow-up reasoning and plain MCP hosts."),
        ...extra,
    };
}
// Control replies cross both the server's Zod validator and the Host's JSON
// Schema validator. Keep shared outcome fields explicit: an undeclared field
// can make the Host reject a successful bind after its lease was persisted.
function continuationTransportOutputFields() {
    return {
        taskId: z.string().optional(),
        workspaceId: z.string().optional(),
        conversationScopeId: z.string().optional(),
        cardId: z.string().optional(),
        worksetId: z.string().optional(),
        legacyTaskId: z.string().optional(),
        anchorMountToken: z.string().uuid().optional(),
        anchorMountGeneration: z.number().int().nonnegative().optional(),
        anchorMountVerified: z.boolean().optional(),
        anchorMountVerificationPending: z.boolean().optional(),
        senderInstanceId: z.string().optional(),
        lastSenderHeartbeatAt: z.string().optional(),
        lastUiHeartbeatAt: z.string().optional(),
        senderRebindReleasedClaim: z.boolean().optional(),
        senderRebindReleasedGeneration: z.number().int().optional(),
        preFinalControlRequired: z.boolean().optional(),
        requiredBeforeFinal: z.string().optional(),
        preCutoffHandoffRequired: z.boolean().optional(),
        preCutoffHandoffAtMs: z.number().nonnegative().optional(),
        preCutoffHandoffMarginMs: z.number().nonnegative().optional(),
        preCutoffDeliveryMedianMs: z.number().nonnegative().optional(),
        elapsedTurnMs: z.number().nonnegative().optional(),
        nextRequiredMilestones: z.array(z.string()).optional(),
        milestoneCardRequired: z.boolean().optional(),
        conversationLifetimeSingleton: z.boolean().optional(),
        readOnlyStatus: z.boolean().optional(),
        retryExisting: z.boolean().optional(),
        deliveryDueAt: z.string().optional(),
        deliveryAckRetry: z.boolean().optional(),
        deliveryDiagnostics: z.object({
            generation: z.number().int().optional(),
            state: z.string().optional(),
            deliveredAt: z.string().nullable(),
            turnAckedAt: z.string().nullable(),
            ackLeaseExpiresAt: z.string().nullable(),
            ackLeaseExpired: z.boolean(),
            blockReason: z.string().nullable(),
        }).optional(),
        retryAfterAt: z.string().optional(),
        retryCount: z.number().int().nonnegative().optional(),
        outcomeUncertain: z.boolean().optional(),
        terminal: z.boolean().optional(),
        task: z.unknown().optional(),
        continuationAnchor: z.literal(true).optional(),
        recoveryRetry: z.boolean().optional(),
        anchorMountProvisionalUntil: z.string().optional(),
        created: z.boolean().optional(),
        upgraded: z.boolean().optional(),
        taskIncomplete: z.boolean().optional(),
        remainingMilestones: z.array(z.string()).optional(),
        finalResponseAllowed: z.boolean().optional(),
        accepted: z.boolean().optional(),
        reason: z.string().optional(),
        continueRequired: z.boolean().optional(),
        continueInSameTurn: z.boolean().optional(),
        syntheticWorkMustContinue: z.boolean().optional(),
        readyGeneration: z.number().int().optional(),
        deliveryToken: z.string().optional(),
        retryAfterMs: z.number().int().nonnegative().optional(),
        expectedSenderProtocolEpoch: z.number().int().positive().optional(),
        expectedSenderAssetRevision: z.string().optional(),
        observedSenderAssetRevision: z.string().optional(),
        serverBootId: z.string().optional(),
        senderStatus: z.unknown().optional(),
        reanchorRequired: z.boolean().optional(),
        manualRoundCardRequired: z.boolean().optional(),
        initialAnchorRequired: z.boolean().optional(),
        deliveryGeneration: z.number().int().optional(),
        superseded: z.boolean().optional(),
        staleSyntheticTurn: z.boolean().optional(),
        suppressVisibleFinal: z.boolean().optional(),
        retryRequired: z.boolean().optional(),
        syntheticOwnerActive: z.boolean().optional(),
        syntheticTokenPending: z.boolean().optional(),
        substantiveWorkDelta: z.number().int().nonnegative().optional(),
        minimumSubstantiveWorkDelta: z.number().int().nonnegative().optional(),
        activeWorkMs: z.number().int().nonnegative().optional(),
        minimumActiveWorkMs: z.number().int().nonnegative().optional(),
        manualMilestoneSetChanged: z.boolean().optional(),
        missingMilestones: z.array(z.string()).optional(),
        wakeReady: z.boolean().optional(),
        watchedProcesses: z.array(z.unknown()).optional(),
        generation: z.union([z.number().int(), z.unknown()]).optional(),
        claimDueAt: z.string().optional(),
        eventSequence: z.number().int().nonnegative().optional(),
    };
}
const workspaceSkillOutputSchema = z.object({
    name: z.string(),
    description: z.string(),
    path: z.string(),
});
const workspaceAgentsFileOutputSchema = z.object({
    path: z.string(),
    content: z.string(),
});
const workspaceLocalAgentOutputSchema = z.object({
    name: z.string(),
    description: z.string(),
    provider: z.string(),
    model: z.string().optional(),
    thinking: z.string().optional(),
    providerAvailable: z.boolean().optional(),
    providerUnavailableReason: z.string().optional(),
});
const workspaceLocalAgentProviderOutputSchema = z.object({
    name: z.string(),
    available: z.boolean(),
    reason: z.string().optional(),
});
const workspaceAvailableAgentsFileOutputSchema = z.object({
    path: z.string(),
});
const remoteWorkspaceAgentOutputSchema = z.object({
    id: z.string(),
    name: z.string(),
    status: z.string(),
    hostname: z.string().optional(),
    agentVersion: z.string().optional(),
    allowedRoots: z.array(z.string()),
    writableRoots: z.array(z.string()).optional(),
    accessMode: z.enum(["scoped", "full-access"]).optional(),
    installRoot: z.string().optional(),
    system: z.unknown().optional(),
});
const reviewFileOutputSchema = z.object({
    path: z.string(),
    previousPath: z.string().optional(),
    type: z.enum(["change", "rename-pure", "rename-changed", "new", "deleted"]),
    additions: z.number(),
    removals: z.number(),
});
const reviewSummaryOutputSchema = z.object({
    files: z.number(),
    additions: z.number(),
    removals: z.number(),
});
function sendJsonRpcError(res, status, code, message) {
    res.status(status).json({
        jsonrpc: "2.0",
        error: { code, message },
        id: null,
    });
}
function requestLogFields(req, config) {
    return {
        ip: requestIp(req, config.logging.trustProxy),
        host: req.header("host"),
        userAgent: req.header("user-agent"),
        origin: req.header("origin"),
        referer: req.header("referer"),
        contentLength: req.header("content-length"),
    };
}
function logToolCall(config, fields) {
    structuredRuntimeState?.recordToolCall(fields);
    if (!config.logging.toolCalls)
        return;
    const { command, ...safeFields } = fields;
    logEvent(config.logging, fields.success ? "info" : "warn", "tool_call", {
        ...safeFields,
        commandPreview: config.logging.shellCommands && command ? commandPreview(command) : undefined,
    });
}
function contentText(content) {
    return content
        .filter((item) => item.type === "text")
        .map((item) => item.text)
        .join("\n");
}
function toolErrorPreview(content) {
    const text = contentText(content).replace(/\s+/g, " ").trim();
    if (!text)
        return undefined;
    return text.length > 240 ? `${text.slice(0, 237)}...` : text;
}
function compactResumeText(value, max = 1200) {
    if (value === undefined || value === null)
        return undefined;
    const text = String(value).replace(/\s+/g, " ").trim();
    if (!text)
        return undefined;
    return text.length > max ? `${text.slice(0, Math.max(0, max - 3))}...` : text;
}
function continuationResumeOperation(name, input, result) {
    const structured = result?.structuredContent ?? {};
    const nestedProcess = structured?.process ?? {};
    const files = Array.isArray(structured?.files)
        ? structured.files.slice(0, 20).map((file) => ({
            path: compactResumeText(file?.path, 500),
            previousPath: compactResumeText(file?.previousPath, 500),
            operation: compactResumeText(file?.operation, 80),
        }))
        : undefined;
    const command = name === "exec_command"
        ? displayCommand(input?.cmd, input?.argv)
        : undefined;
    const paths = Array.isArray(input?.paths)
        ? input.paths.slice(0, 20).map((path) => compactResumeText(path, 500)).filter(Boolean)
        : undefined;
    return redactValue({
        tool: name,
        success: result?.isError !== true,
        workspaceId: compactResumeText(input?.workspaceId ?? structured?.workspaceId, 200),
        path: compactResumeText(input?.path, 500),
        paths,
        workingDirectory: compactResumeText(input?.workingDirectory, 500),
        command: compactResumeText(command, 1600),
        pattern: compactResumeText(input?.pattern ?? input?.query, 500),
        offset: Number.isFinite(Number(input?.offset)) ? Number(input.offset) : undefined,
        limit: Number.isFinite(Number(input?.limit)) ? Number(input.limit) : undefined,
        processHandle: compactResumeText(structured?.processHandle ?? nestedProcess?.processHandle, 240),
        running: typeof structured?.running === "boolean" ? structured.running
            : typeof nestedProcess?.running === "boolean" ? nestedProcess.running : undefined,
        exitCode: Number.isFinite(Number(structured?.exitCode)) ? Number(structured.exitCode)
            : Number.isFinite(Number(nestedProcess?.exitCode)) ? Number(nestedProcess.exitCode) : undefined,
        files,
        resultSummary: compactResumeText(contentText(Array.isArray(result?.content) ? result.content : []), 1400),
    });
}
function logFailedToolResponse(config, fields, content, startedAt) {
    logToolCall(config, {
        ...fields,
        success: false,
        durationMs: Math.round(performance.now() - startedAt),
        error: toolErrorPreview(content),
    });
}

async function prepareMutation(reviewCheckpoints, hookManager, context) {
    await reviewCheckpoints.beforeMutation({
        workspaceId: context.workspaceId,
        root: context.workspaceRoot,
        paths: context.paths ?? [],
        kind: context.kind ?? "structured",
    });
    if (context.kind !== "shell"
        && (hookManager.hasEvent("before_mutation") || hookManager.hasEvent("after_mutation"))) {
        await reviewCheckpoints.beforeMutation({
            workspaceId: context.workspaceId,
            root: context.workspaceRoot,
            kind: "shell",
        });
    }
    await hookManager.runEvent("before_mutation", {
        workspaceId: context.workspaceId,
        workspaceRoot: context.workspaceRoot,
        toolName: context.toolName,
    }, { strict: true });
}

async function finishMutation(reviewCheckpoints, hookManager, context) {
    await reviewCheckpoints.afterMutation({
        workspaceId: context.workspaceId,
        root: context.workspaceRoot,
        paths: context.paths ?? [],
        kind: context.kind ?? "structured",
        success: context.success,
    });
    await hookManager.runEvent("after_mutation", {
        workspaceId: context.workspaceId,
        workspaceRoot: context.workspaceRoot,
        toolName: context.toolName,
        success: context.success,
    });
}
function textBlock(text) {
    return { type: "text", text };
}
function textSummary(content) {
    const text = contentText(content);
    return {
        lines: text.length === 0 ? 0 : text.split("\n").length,
        characters: text.length,
    };
}
function contentLineCount(content) {
    if (content.length === 0)
        return 0;
    return content.endsWith("\n")
        ? content.slice(0, -1).split("\n").length
        : content.split("\n").length;
}
function countDiffStats(diff) {
    if (!diff)
        return { additions: 0, removals: 0 };
    let additions = 0;
    let removals = 0;
    for (const line of diff.split("\n")) {
        if (line.startsWith("+") && !line.startsWith("+++"))
            additions++;
        if (line.startsWith("-") && !line.startsWith("---"))
            removals++;
    }
    return { additions, removals };
}
function newFilePatch(path, content) {
    const lines = content.length === 0
        ? []
        : content.endsWith("\n")
            ? content.slice(0, -1).split("\n")
            : content.split("\n");
    const hunkLength = lines.length;
    const hunkRange = hunkLength === 0 ? "+0,0" : `+1,${hunkLength}`;
    const body = lines.map((line) => `+${line}`).join("\n");
    return [
        `diff --git a/${path} b/${path}`,
        "new file mode 100644",
        "index 0000000..0000000",
        "--- /dev/null",
        `+++ b/${path}`,
        `@@ -0,0 ${hunkRange} @@`,
        body,
    ]
        .filter((line) => line.length > 0)
        .join("\n");
}
function remoteTextToolResponse(text) {
    return { content: [textBlock(String(text ?? ""))], isError: false };
}
function decodeRemoteUtf8(buffer, displayPath) {
    try {
        const value = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
        if (value.includes("\0"))
            throw new Error("binary");
        return value;
    }
    catch {
        throw new Error(`Remote patch target is not valid UTF-8 text: ${displayPath}`);
    }
}
function applyRemoteStructuredEdits(path, original, edits) {
    const replacements = [];
    for (const edit of edits) {
        const oldText = String(edit.oldText ?? "");
        const newText = String(edit.newText ?? "");
        if (!oldText)
            throw new Error(`Edit oldText must not be empty: ${path}`);
        const first = original.indexOf(oldText);
        if (first < 0)
            throw new Error(`oldText did not match in ${path}.`);
        if (original.indexOf(oldText, first + oldText.length) >= 0)
            throw new Error(`oldText must match exactly once in ${path}.`);
        replacements.push({ start: first, end: first + oldText.length, newText });
    }
    replacements.sort((left, right) => left.start - right.start);
    for (let index = 1; index < replacements.length; index += 1) {
        if (replacements[index].start < replacements[index - 1].end)
            throw new Error(`Edits overlap in ${path}; merge nearby changes into one edit.`);
    }
    let cursor = 0;
    let updated = "";
    for (const replacement of replacements) {
        updated += original.slice(cursor, replacement.start);
        updated += replacement.newText;
        cursor = replacement.end;
    }
    updated += original.slice(cursor);
    return updated;
}
async function applyRemotePatch(workspace, patch, workspaces, remoteAgents) {
    const actions = parsePatch(patch);
    const results = [];
    const patches = [];
    const staged = new Map();
    const confined = (displayPath) => {
        const text = String(displayPath ?? "").replace(/\\/g, "/");
        if (!text || text.startsWith("/") || text.split("/").includes(".."))
            throw new Error(`Invalid patch: path must be relative to the workspace: ${displayPath}`);
        return workspaces.resolvePath(workspace, text);
    };
    const readOptional = async (displayPath) => {
        const absolute = confined(displayPath);
        if (staged.has(absolute))
            return staged.get(absolute);
        const info = await remoteAgents.rpcWorkspace(workspace, "fs.stat", { path: displayPath });
        if (!info.exists) {
            staged.set(absolute, null);
            return null;
        }
        if (info.type !== "file")
            throw new Error(`Invalid patch: path is not a regular file: ${displayPath}`);
        const bytes = await remoteAgents.readWhole(workspace, displayPath);
        const value = { content: decodeRemoteUtf8(bytes ?? Buffer.alloc(0), displayPath), mode: info.mode };
        staged.set(absolute, value);
        return value;
    };
    const readRequired = async (displayPath) => {
        const value = await readOptional(displayPath);
        if (!value)
            throw new Error(`Invalid patch: file does not exist: ${displayPath}`);
        return value;
    };
    for (const action of actions) {
        if (action.kind === "add") {
            const absolute = confined(action.path);
            const original = await readOptional(action.path);
            staged.set(absolute, { displayPath: action.path, content: action.content, mode: original?.mode });
            patches.push(unifiedFilePatch(action.path, action.path, original?.content ?? null, action.content));
            results.push({ path: action.path, operation: "add" });
            continue;
        }
        const absolute = confined(action.path);
        const file = await readRequired(action.path);
        if (action.kind === "delete") {
            staged.set(absolute, { displayPath: action.path, deleted: true });
            patches.push(unifiedFilePatch(action.path, action.path, file.content, null));
            results.push({ path: action.path, operation: "delete" });
            continue;
        }
        const updated = applyHunks(action.path, file.content, action.hunks);
        if (action.moveTo) {
            const destination = confined(action.moveTo);
            if (destination !== absolute)
                await readOptional(action.moveTo);
            staged.set(destination, { displayPath: action.moveTo, content: updated, mode: file.mode });
            if (destination !== absolute)
                staged.set(absolute, { displayPath: action.path, deleted: true });
            patches.push(unifiedFilePatch(action.path, action.moveTo, file.content, updated));
            results.push({ path: action.moveTo, previousPath: action.path, operation: "move" });
        }
        else {
            staged.set(absolute, { displayPath: action.path, content: updated, mode: file.mode });
            patches.push(unifiedFilePatch(action.path, action.path, file.content, updated));
            results.push({ path: action.path, operation: "update" });
        }
    }
    for (const value of staged.values()) {
        if (value && !value.deleted)
            await remoteAgents.writeBuffer(workspace, value.displayPath, Buffer.from(value.content, "utf8"), { mode: value.mode });
    }
    for (const value of staged.values()) {
        if (value?.deleted)
            await remoteAgents.rpcWorkspace(workspace, "fs.remove", { path: value.displayPath }, 60_000);
    }
    const unifiedPatch = patches.filter(Boolean).join("\n");
    return { files: results, patch: unifiedPatch, ...countPatchStats(unifiedPatch) };
}
function remoteGrepText(result) {
    const lines = (result.matches ?? []).map((match) => `${match.path}:${match.line}:${match.text}`);
    if (result.truncated)
        lines.push("[results truncated]");
    return lines.join("\n");
}
function remoteGlobText(result) {
    const lines = [...(result.matches ?? [])];
    if (result.truncated)
        lines.push("[results truncated]");
    return lines.join("\n");
}
function remoteListText(result) {
    return (result.entries ?? []).map((entry) => `${entry.type === "directory" ? "d" : entry.type === "symlink" ? "l" : "-"}\t${entry.size}\t${entry.name}`).join("\n");
}
export function createRemoteWorkerToolOpener(remoteAgents) {
    function permittedPath(workspace, path) {
        try{return safeWorkerPath(workspace.root,path,true).rel;}
        catch{return null;}
    }
    return async function openRemoteWorkerTool(workspace, name, input) {
        const {path}=input;
        let meta;
        const prefixes=path.split("/").map((_,i,parts)=>parts.slice(0,i+1).join("/"));
        // The Linux agent already fences paths to the workspace. Reject
        // unresolved aliases here as well, so a Worker cannot use an alias
        // to read one of its own protected workspace locations.
        for (const prefix of prefixes) {
            meta=await remoteAgents.rpcWorkspace(workspace,"fs.stat",{path:prefix});
            if(meta.type==="symlink")throw Error("WORKER_SYMLINK_PATH_DENIED");
        }
        if(name==="read_file")return async()=>{
            if(meta.type!=="file")throw Error("WORKER_REMOTE_FILE_REQUIRED");
            const result=await remoteAgents.read(workspace,path,{limit:180});
            return remoteTextToolResponse(result.kind==="text"?result.text:`[remote binary file: ${path}; ${result.size} bytes]`);
        };
        if(name==="list_directory")return async()=>{
            if(meta.type!=="directory")throw Error("WORKER_REMOTE_DIRECTORY_REQUIRED");
            const result=await remoteAgents.rpcWorkspace(workspace,"fs.list",{path},60_000);
            return remoteTextToolResponse(remoteListText({...result,
                entries:result.entries.filter(entry=>permittedPath(workspace,path+"/"+entry.name))}));
        };
        if(name==="grep_files")return async()=>{
            if(!["file","directory"].includes(meta.type))throw Error("WORKER_REMOTE_SEARCH_PATH_REQUIRED");
            const result=await remoteAgents.rpcWorkspace(workspace,"search.grep",{path,pattern:input.pattern},60_000);
            // The remote search walker does not traverse directory symlinks.
            // Recheck each matched file before exposing its text to the model.
            const candidates=[...new Set(result.matches.map(match=>permittedPath(workspace,match.path)).filter(Boolean))];
            const accepted=new Set();
            for(let i=0;i<candidates.length;i+=8){
                await Promise.all(candidates.slice(i,i+8).map(async candidate=>{
                    const found=await remoteAgents.rpcWorkspace(workspace,"fs.stat",{path:candidate});
                    if(found.type==="file")accepted.add(candidate);
                }));
            }
            return remoteTextToolResponse(remoteGrepText({...result,matches:result.matches.filter(
                match=>accepted.has(permittedPath(workspace,match.path)))}));
        };
        if(name!=="edit_file"||meta.type!=="file")throw Error("WORKER_REMOTE_EDIT_TARGET_REQUIRED");
        return async()=>{
            const beforeBytes=await remoteAgents.readWhole(workspace,path);
            if(beforeBytes===null)throw Error("WORKER_REMOTE_EDIT_TARGET_MISSING");
            const before=decodeRemoteUtf8(beforeBytes,path);
            const after=applyRemoteStructuredEdits(path,before,input.edits);
            await remoteAgents.writeBuffer(workspace,path,Buffer.from(after,"utf8"),{mode:meta.mode});
            return remoteTextToolResponse(`Edited ${path}.`);
        };
    };
}
function assetBaseUrl(config) {
    return `${config.publicBaseUrl.replace(/\/+$/, "")}/mcp-app-assets`;
}
function uiManifestUrl() {
    return new URL("../dist/ui/.vite/manifest.json", import.meta.url);
}
function readWorkspaceAppManifest() {
    return JSON.parse(readFileSync(uiManifestUrl(), "utf8"));
}
function getWorkspaceAppManifestEntry() {
    const manifest = readWorkspaceAppManifest();
    const entry = manifest[WORKSPACE_APP_MANIFEST_ENTRY];
    if (!entry?.file) {
        throw new Error(`Missing ${WORKSPACE_APP_MANIFEST_ENTRY} in UI manifest.`);
    }
    return entry;
}
function assetUrl(baseUrl, assetPath) {
    return `${baseUrl}/${assetPath.replace(/^\/+/, "")}`;
}
const workspaceAppUriCache = new Map();
function workspaceAppRevision(config) {
    const publicBaseUrl = String(config.publicBaseUrl ?? "").replace(/\/+$/, "");
    const entry = getWorkspaceAppManifestEntry();
    const coordinator = readFileSync(new URL("../dist/ui/assets/continuation-coordinator.js", import.meta.url));
    const runtimeEnhancements = readFileSync(new URL("../dist/ui/assets/runtime-enhancements.js", import.meta.url));
    const inlineStyles = [
        ...(entry.css ?? []),
        "assets/runtime-enhancements.css",
        "assets/card-interactions.css",
        "assets/session-review.css",
        "assets/runtime-timeline.css",
    ].map((stylesheet) => readFileSync(new URL(`../dist/ui/${stylesheet}`, import.meta.url)));
    return createHash("sha256")
        .update(entry.file)
        .update("\0")
        .update(coordinator)
        .update("\0")
        .update(runtimeEnhancements)
        .update("\0")
        .update(inlineStyles.map((bytes) => createHash("sha256").update(bytes).digest("hex")).join("\0"))
        .update("\0")
        .update(publicBaseUrl)
        .update("\0")
        .update("workspace-app-self-contained-bootstrap-v13-stale-synthetic-self-suppression")
        .digest("hex")
        .slice(0, 16);
}
function workspaceAppUri(config) {
    const publicBaseUrl = String(config.publicBaseUrl ?? "").replace(/\/+$/, "");
    let uri = workspaceAppUriCache.get(publicBaseUrl);
    if (!uri) {
        uri = `${WORKSPACE_APP_URI_PREFIX}-${workspaceAppRevision(config)}.html`;
        workspaceAppUriCache.set(publicBaseUrl, uri);
    }
    return uri;
}
function workspaceAppAnchorUri(config) {
    return workspaceAppUri(config).replace(/\.html$/, "-continuation-anchor.html");
}
function workspaceAppGenerationUri(config, generation) {
    const baseUri = workspaceAppAnchorUri(config);
    const normalizedGeneration = Number(generation);
    if (!Number.isInteger(normalizedGeneration) || normalizedGeneration <= 0)
        return baseUri;
    return baseUri.replace(/\.html$/, `-g${normalizedGeneration}.html`);
}
function workspaceAppResultMeta(config, generation) {
    // Keep the statically registered continuation_anchor descriptor on the
    // long-proven primary Workspace App URI, but let each successful visible
    // card result advertise a standards-first immutable generation URI. A live
    // ChatGPT conversation may retain the pre-upgrade descriptor/outputTemplate
    // and even the old App document across an MCP reconnect. Reusing that cache
    // key can therefore mount a fresh card with stale coordinator bytes. The
    // result-level ui.resourceUri gives the Host a new document identity for the
    // exact card generation without reviving dev15's second legacy
    // openai/outputTemplate, which previously produced an unmounted result shell.
    const resourceUri = workspaceAppGenerationUri(config, generation);
    return {
        ui: {
            resourceUri,
            visibility: ["model"],
        },
        "ui/resourceUri": resourceUri,
    };
}
function enablePortableContinuationAnchorRenderer(source) {
    const raw = String(source);
    const patchedMarker = /return\s+([A-Za-z_$][\w$]*)===`continuation_anchor`\|\|\1===`open_workspace`/;
    if (patchedMarker.test(raw))
        return raw;
    // The upstream minifier may rename the argument and may add more supported
    // tools after open_workspace/show_changes. Patch the semantic start of the
    // whitelist instead of depending on one exact two-tool byte sequence.
    const marker = /return\s+([A-Za-z_$][\w$]*)===`open_workspace`/;
    if (!marker.test(raw)) {
        throw new Error("Workspace App tool whitelist shape changed; continuation_anchor renderer adapter could not be applied.");
    }
    return raw.replace(marker, (_match, argumentName) => `return ${argumentName}===\`continuation_anchor\`||${argumentName}===\`open_workspace\``);
}
function workspaceAppSurfaceBootstrap(resourceUri) {
    const uri = String(resourceUri ?? "");
    const anchorMatch = /-continuation-anchor(?:-g(\d+))?\.html$/.exec(uri);
    const generation = Number(anchorMatch?.[1] || 0);
    return {
        kind: anchorMatch ? "continuation-anchor" : "workspace",
        ...(Number.isInteger(generation) && generation > 0 ? { anchorMountGeneration: generation } : {}),
    };
}
function workspaceAppHtml(config, resourceUri = workspaceAppUri(config)) {
    const baseUrl = assetBaseUrl(config);
    const continuationWakeUrl = `${baseUrl}/continuation-wake`;
    const continuationSenderAssetRevision = workspaceAppRevision(config);
    const entry = getWorkspaceAppManifestEntry();
    const escapeInlineScript = (source) => String(source).replace(/<\/script/gi, "<\\/script");
    // Keep the continuation coordinator in the immutable revisioned MCP App
    // document itself.  dev52 moved this runtime to a normal HTTPS module URL
    // so a cached App could hot-load newer sender bytes, but live ChatGPT
    // clients can render the surrounding inline App while never executing that
    // secondary module request.  The result is a visible milestone card with
    // zero coordinator/sender registration and a permanently stranded READY
    // generation. workspaceAppUri() already includes workspaceAppRevision(),
    // and that revision hashes the coordinator bytes, so changing sender code
    // naturally creates a new immutable resource URI without relying on an
    // external bootstrap request.
    const continuationCoordinatorSource = escapeInlineScript(
        readFileSync(new URL("../dist/ui/assets/continuation-coordinator.js", import.meta.url), "utf8"),
    );
    const runtimeEnhancementSource = escapeInlineScript(readFileSync(new URL("../dist/ui/assets/runtime-enhancements.js", import.meta.url), "utf8"));
    const workspaceEntrySource = escapeInlineScript(enablePortableContinuationAnchorRenderer(
        readFileSync(new URL(`../dist/ui/${entry.file}`, import.meta.url), "utf8")
            .replace(/(["'])\.\/([^"']+\.js)\1/g, (_match, quote, relativePath) => `${quote}${assetUrl(baseUrl, `assets/${relativePath}`)}${quote}`),
    ));
    const stylesheetFiles = [
        ...(entry.css ?? []),
        "assets/runtime-enhancements.css",
        "assets/card-interactions.css",
        "assets/session-review.css",
        "assets/runtime-timeline.css",
    ];
    const inlineStyles = stylesheetFiles
        .map((stylesheet) => readFileSync(new URL(`../dist/ui/${stylesheet}`, import.meta.url), "utf8"))
        .join("\n")
        .replace(/<\/style/gi, "<\\/style");
    const surfaceBootstrap = JSON.stringify(workspaceAppSurfaceBootstrap(resourceUri));
    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>DevSpace Workspace</title>
    <style>
${inlineStyles}
    </style>
    <script>
      // Tool-input/tool-result notifications are optional Host lifecycle
      // messages. Keep the surface identity in the immutable MCP resource URI
      // so a continuation_anchor iframe can authenticate and ACK its card even
      // when the Host mounts the App without either one-shot notification.
      window.__DEVSPACE_CONTINUATION_SURFACE__ = Object.freeze(${surfaceBootstrap});
      window.__DEVSPACE_CONTINUATION_WAKE_URL__ = ${JSON.stringify(continuationWakeUrl)};
      window.__DEVSPACE_CONTINUATION_SENDER_ASSET_REVISION__ = ${JSON.stringify(continuationSenderAssetRevision)};
      // ChatGPT can deliver the initial tool-input/tool-result notification as
      // soon as the iframe exists, while module scripts are still being parsed.
      // Buffer those early host messages synchronously and replay them only
      // after all Workspace App modules have installed their listeners. Without
      // this bridge the card intermittently remains on "Waiting for a tool
      // result." even though the MCP call itself completed successfully.
      window.__devspaceEarlyHostMessages = [];
      window.__devspaceEarlyHostListener = function (event) {
        if (event.source !== window.parent) return;
        var message = event.data;
        if (!message || message.jsonrpc !== "2.0") return;
        if (message.method === "ui/initialize" || String(message.method || "").indexOf("ui/notifications/") === 0) {
          event.stopImmediatePropagation();
          window.__devspaceEarlyHostMessages.push(message);
        }
      };
      window.addEventListener("message", window.__devspaceEarlyHostListener);
    </script>
    <script type="module">
${runtimeEnhancementSource}
    </script>
    <script type="module">
${continuationCoordinatorSource}
    </script>
    <script type="module">
${workspaceEntrySource}
    </script>
    <script type="module">
      const early = Array.isArray(window.__devspaceEarlyHostMessages) ? window.__devspaceEarlyHostMessages.splice(0) : [];
      if (window.__devspaceEarlyHostListener) window.removeEventListener("message", window.__devspaceEarlyHostListener);
      window.__devspaceEarlyHostListener = undefined;
      for (const message of early) {
        window.dispatchEvent(new MessageEvent("message", { data: message, source: window.parent }));
      }
      window.dispatchEvent(new CustomEvent("devspace:workspace-app-ready", { detail: { replayed: early.length } }));
    </script>
  </head>
  <body>
    <main id="app" class="shell">
      <section class="empty">Connecting DevSpace card…</section>
    </main>
  </body>
</html>`;
}
function appCsp(config) {
    const publicBaseUrl = config.publicBaseUrl.replace(/\/+$/, "");
    return {
        resourceDomains: [publicBaseUrl],
        connectDomains: [publicBaseUrl],
    };
}
function appOpenAiWidgetCsp(config) {
    const publicBaseUrl = config.publicBaseUrl.replace(/\/+$/, "");
    return {
        resource_domains: [publicBaseUrl],
        connect_domains: [publicBaseUrl],
    };
}
function appResourceMeta(config, resourceUri = "") {
    const publicBaseUrl = config.publicBaseUrl.replace(/\/+$/, "");
    const isContinuation = /-continuation-anchor(?:-g\d+)?\.html$/.test(String(resourceUri));
    return {
        ui: {
            prefersBorder: !isContinuation,
            domain: publicBaseUrl,
            csp: appCsp(config),
        },
        "openai/widgetDescription": isContinuation
            ? "Compact DevSpace task summary. Expand for milestones and diagnostics; fullscreen is optional."
            : "DevSpace workspace UI, operation timeline, file diffs and artifact previews.",
        "openai/widgetPrefersBorder": !isContinuation,
        "openai/widgetCSP": appOpenAiWidgetCsp(config),
        "openai/widgetDomain": publicBaseUrl,
    };
}
function workspaceAppResourceResult(config, resourceUri = workspaceAppUri(config)) {
    return {
        contents: [
            {
                uri: String(resourceUri),
                mimeType: RESOURCE_MIME_TYPE,
                text: workspaceAppHtml(config, resourceUri),
                _meta: appResourceMeta(config, resourceUri),
            },
        ],
    };
}

const INLINE_PREVIEW_MAX_FILES = 4;
const INLINE_PREVIEW_MAX_FILE_BYTES = 2 * 1024 * 1024;
const INLINE_PREVIEW_MAX_TOTAL_BYTES = 6 * 1024 * 1024;
// Whole-file read/archive ceiling. Actual native delivery is separately
// budgeted against the JSON-RPC + SSE envelope by transport-reliability.
const NATIVE_ATTACHMENT_ARCHIVE_MAX_BYTES = 32 * 1024 * 1024;
const PREVIEW_MIME_TYPES = new Map([
    [".png", "image/png"],
    [".jpg", "image/jpeg"],
    [".jpeg", "image/jpeg"],
    [".webp", "image/webp"],
    [".gif", "image/gif"],
    [".svg", "image/svg+xml"],
    [".pdf", "application/pdf"],
    [".html", "text/html"],
    [".htm", "text/html"],
    [".md", "text/markdown"],
    [".txt", "text/plain"],
    [".csv", "text/csv"],
    [".json", "application/json"],
]);

function quoteDisplayArgument(value) {
    const text = String(value);
    if (text.length === 0)
        return '""';
    return /[\s"&|<>^]/.test(text) ? JSON.stringify(text) : text;
}

const SENSITIVE_ARG_OPTION = /^--?(?:password|passwd|pwd|token|secret|authorization|api[-_]?key|private[-_]?key|client[-_]?secret)$/i;

function redactDisplayArgv(argv) {
    if (!Array.isArray(argv))
        return undefined;
    const result = [];
    let redactNext = false;
    for (const value of argv) {
        const text = String(value);
        if (redactNext) {
            result.push("<redacted>");
            redactNext = false;
            continue;
        }
        const equals = text.match(/^(--?(?:password|passwd|pwd|token|secret|authorization|api[-_]?key|private[-_]?key|client[-_]?secret))=(.*)$/i);
        if (equals) {
            result.push(`${equals[1]}=<redacted>`);
            continue;
        }
        result.push(redactValue(text));
        if (SENSITIVE_ARG_OPTION.test(text))
            redactNext = true;
    }
    return result;
}

function displayCommand(cmd, argv) {
    return redactValue(cmd ?? redactDisplayArgv(argv)?.map(quoteDisplayArgument).join(" ") ?? "");
}

function previewKind(mimeType) {
    if (mimeType.startsWith("image/"))
        return "image";
    if (mimeType === "application/pdf")
        return "pdf";
    if (mimeType === "text/html")
        return "html";
    return "text";
}

function nativeAttachmentContent(workspaceId, path, mimeType, bytes) {
    const data = Buffer.from(bytes).toString("base64");
    const rasterImage = mimeType.startsWith("image/") && mimeType !== "image/svg+xml";
    if (rasterImage) {
        return [{ type: "image", data, mimeType }];
    }
    return [{
        type: "resource",
        resource: {
            uri: `devspace-attachment://${encodeURIComponent(workspaceId)}/${encodeURIComponent(path)}`,
            mimeType,
            blob: data,
        },
    }];
}

async function loadNativeAttachmentBytes(workspace, path, readPath, workspaces, remoteAgents) {
    let size = 0;
    let bytes;
    if (isRemoteWorkspace(workspace)) {
        const metadata = await remoteAgents.rpcWorkspace(workspace, "fs.stat", { path });
        if (!metadata.exists)
            throw new Error(`Remote attachment does not exist: ${path}`);
        if (metadata.type !== "file")
            throw new Error(`Remote attachment is not a regular file: ${path}`);
        size = Number(metadata.size ?? 0);
        if (!Number.isSafeInteger(size) || size < 0)
            throw new Error(`Remote attachment reported an invalid size: ${path}`);
        if (size > NATIVE_ATTACHMENT_ARCHIVE_MAX_BYTES)
            throw new Error(`Native attachment exceeds the ${Math.floor(NATIVE_ATTACHMENT_ARCHIVE_MAX_BYTES / (1024 * 1024))} MiB preservation limit: ${path} (${size} bytes). Use a smaller source or split it before reading.`);
        bytes = await remoteAgents.readWhole(workspace, path);
        if (bytes === null)
            throw new Error(`Remote attachment disappeared while reading: ${path}`);
    }
    else {
        const metadata = await stat(readPath.absolutePath);
        if (!metadata.isFile())
            throw new Error(`Attachment is not a regular file: ${path}`);
        size = metadata.size;
        if (size > NATIVE_ATTACHMENT_ARCHIVE_MAX_BYTES)
            throw new Error(`Native attachment exceeds the ${Math.floor(NATIVE_ATTACHMENT_ARCHIVE_MAX_BYTES / (1024 * 1024))} MiB preservation limit: ${path} (${size} bytes). Use a smaller source or split it before reading.`);
        bytes = await readFile(readPath.absolutePath);
    }
    if (bytes.length !== size)
        throw new Error(`Attachment changed while being read: ${path}; expected ${size} bytes, received ${bytes.length}.`);
    workspaces.markReadPathLoaded(workspace, readPath);
    return { bytes, size };
}

const REVIEW_OPERATION_TOOLS = new Set([
    "exec_command",
    "write_stdin",
    "process_attach",
    "process_kill",
    "bash",
    "apply_patch",
    "write",
    "edit",
]);

function reviewOperation(record) {
    const details = record.details ?? {};
    return redactValue({
        id: record.id,
        tool: record.tool,
        success: record.success,
        createdAt: record.createdAt,
        durationMs: record.durationMs ?? details.durationMs,
        command: details.command,
        path: details.path,
        workingDirectory: details.workingDirectory,
        processHandle: record.processHandle ?? details.processHandle,
        exitCode: record.exitCode ?? details.exitCode,
        signal: record.signal ?? details.signal,
        permissionDecision: details.permissionDecision,
        permissionRule: details.permissionRule,
    });
}

async function collectWorkspacePreviews(workspace, files, workspaces, remoteAgents) {
    const previews = [];
    const artifacts = [];
    const imageContent = [];
    let inlineBytes = 0;
    for (const file of files ?? []) {
        if (file.operation === "delete" || file.type === "deleted")
            continue;
        const path = file.path;
        const mimeType = PREVIEW_MIME_TYPES.get(extname(path ?? "").toLowerCase());
        if (!path || !mimeType)
            continue;
        try {
            let metadata;
            let remoteBytes;
            if (isRemoteWorkspace(workspace)) {
                if (!remoteAgents)
                    continue;
                metadata = await remoteAgents.rpcWorkspace(workspace, "fs.stat", { path });
                if (!metadata.exists || metadata.type !== "file")
                    continue;
            }
            else {
                const absolutePath = workspaces.resolvePath(workspace, path);
                const localMetadata = await stat(absolutePath);
                if (!localMetadata.isFile())
                    continue;
                metadata = localMetadata;
            }
            const artifact = {
                path,
                mimeType,
                kind: previewKind(mimeType),
                size: metadata.size,
                inline: false,
            };
            artifacts.push(artifact);
            if (!mimeType.startsWith("image/")
                || previews.length >= INLINE_PREVIEW_MAX_FILES
                || metadata.size > INLINE_PREVIEW_MAX_FILE_BYTES
                || inlineBytes + metadata.size > INLINE_PREVIEW_MAX_TOTAL_BYTES) {
                continue;
            }
            if (isRemoteWorkspace(workspace))
                remoteBytes = await remoteAgents.readWhole(workspace, path);
            const data = isRemoteWorkspace(workspace)
                ? (remoteBytes ?? Buffer.alloc(0)).toString("base64")
                : (await readFile(workspaces.resolvePath(workspace, path))).toString("base64");
            inlineBytes += metadata.size;
            artifact.inline = true;
            const preview = {
                path,
                mimeType,
                size: metadata.size,
                data,
                dataUrl: `data:${mimeType};base64,${data}`,
            };
            previews.push(preview);
            if (mimeType !== "image/svg+xml") {
                imageContent.push({ type: "image", data, mimeType });
            }
        }
        catch {
            // A file can disappear between the Git snapshot and preview read.
        }
    }
    return { previews, artifacts, imageContent };
}
function uiBuildDirectory() {
    return fileURLToPath(new URL("../dist/ui", import.meta.url));
}
function setAssetHeaders(res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Range");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    // Runtime-card assets intentionally stay on a stable URL so existing ChatGPT
    // App snapshots can receive UI updates without a tool-definition refresh.
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.setHeader("Pragma", "no-cache");
}
async function assertWorkspaceAppAssets() {
    const entry = getWorkspaceAppManifestEntry();
    const candidates = [
        entry.file,
        ...(entry.css ?? []),
        "assets/runtime-enhancements.js",
        "assets/continuation-coordinator.js",
        "assets/runtime-enhancements.css",
        "assets/session-review.css",
        "assets/runtime-timeline.css",
    ].map((assetPath) => new URL(`../dist/ui/${assetPath}`, import.meta.url));
    for (const candidate of candidates) {
        await access(candidate);
    }
}
function processResult(snapshot) {
    const status = snapshot.running
        ? `Process running with session ID ${snapshot.sessionId}.`
        : snapshot.signal
            ? `Process exited after signal ${snapshot.signal}.`
            : `Process exited with code ${snapshot.exitCode ?? "unknown"}.`;
    const hint=snapshot.outputTruncated?"\nOutput page is limited. For local commands use process_log_read with processHandle; for remote commands use process_attach to drain the retained cursor.":"";
    return (snapshot.output ? snapshot.output.replace(/\n$/,"")+"\n"+status : status)+hint;
}
function processOutputSchema() {
    return resultOutputSchema({
        processHandle: z.string(),
        sessionId: z.number().optional(),
        running: z.boolean(),
        exitCode: z.number().int().optional(),
        signal: z.string().optional(),
        wallTimeMs: z.number().nonnegative(),
        pid: z.number().int().optional(),
        reattachable: z.boolean().optional(),
        status: z.string().optional(),
        outputTruncated: z.boolean(),
    });
}
function processToolResponse(tool, workspaceId, snapshot, summary, runtime = {}) {
    const result = processResult(snapshot);
    const content = [textBlock(result)];
    const outputSummary = textSummary(snapshot.output ? [textBlock(snapshot.output)] : []);
    const safeSummary = redactValue({
        ...summary,
        ...outputSummary,
        processHandle: snapshot.processHandle,
        sessionId: snapshot.sessionId,
        pid: snapshot.pid,
        status: snapshot.status,
        signal: snapshot.signal,
        reattachable: snapshot.reattachable,
    });
    const safeRuntime = redactValue({
        ...runtime,
        processHandle: snapshot.processHandle,
        sessionId: snapshot.sessionId,
        pid: snapshot.pid,
        running: snapshot.running,
        exitCode: snapshot.exitCode,
        signal: snapshot.signal,
        status: snapshot.status,
        wallTimeMs: snapshot.wallTimeMs,
        reattachable: snapshot.reattachable,
    });
    return {
        content,
        _meta: {
            tool,
            card: {
                workspaceId,
                summary: safeSummary,
                payload: { content, runtime: safeRuntime },
            },
        },
        structuredContent: {
            result,
            processHandle: snapshot.processHandle,
            sessionId: snapshot.sessionId,
            running: snapshot.running,
            exitCode: snapshot.exitCode,
            signal: snapshot.signal,
            wallTimeMs: snapshot.wallTimeMs,
            pid: snapshot.pid,
            reattachable: snapshot.reattachable,
            status: snapshot.status,
            outputTruncated: snapshot.outputTruncated,
        },
    };
}
function registerCodexProcessTools(server, config, workspaces, processSessions, permissionRules, reviewCheckpoints, hookManager, remoteAgents, runtimeState) {
    registerAppTool(server, "exec_command", {
        title: "Execute command",
        description: `${commandToolDescription(config, "exec_command")} Returns its result when it exits during the yield window; otherwise returns a sessionId for write_stdin.`,
        inputSchema: {
            workspaceId: z.string().describe("Workspace identifier returned by open_workspace."),
            cmd: z.string().min(1).optional().describe("Shell command to execute. Provide cmd or argv, not both."),
            argv: z
                .array(z.string())
                .min(1)
                .optional()
                .describe("Structured executable and argument vector. Provide argv or cmd, not both."),
            processHandle: z
                .string()
                .min(1)
                .max(128)
                .optional()
                .describe("Stable process handle. When omitted, DevSpace generates one."),
            env: z
                .record(z.string(), z.string().nullable())
                .optional()
                .describe("Environment overrides. Use null to remove an inherited variable."),
            persistent: z
                .boolean()
                .optional()
                .describe("Register this as a durable named process. Defaults to true when processHandle is supplied."),
            tty: z
                .boolean()
                .optional()
                .describe("Allocate a pseudo-terminal for interactive commands. Defaults to false."),
            columns: z.number().int().min(1).max(1_000).optional().describe("Initial PTY width. Defaults to 80."),
            rows: z.number().int().min(1).max(1_000).optional().describe("Initial PTY height. Defaults to 24."),
            workingDirectory: z
                .string()
                .optional()
                .describe(workingDirectoryDescription(config)),
            yieldTimeMs: z
                .number()
                .int()
                .min(0)
                .max(30_000)
                .optional()
                .describe("Milliseconds to wait before returning a running session. Defaults to 10000."),
            maxOutputTokens: z
                .number()
                .int()
                .positive()
                .max(100_000)
                .optional()
                .describe("Approximate output token budget. Defaults to 10000."),
        },
        outputSchema: processOutputSchema(),
        ...toolWidgetDescriptorMeta(config, "runtime"),
        annotations: SHELL_TOOL_ANNOTATIONS,
    }, async ({ workspaceId, cmd, argv, processHandle, env, persistent, tty, columns, rows, workingDirectory, yieldTimeMs, maxOutputTokens }, { _meta } = {}) => {
        const startedAt = performance.now();
        if (Boolean(cmd) === Boolean(argv)) {
            throw new Error("Provide exactly one of cmd or argv.");
        }
        if (tty && !config.permissions.allowInteractiveProcesses) {
            throw new Error("Interactive PTY processes are disabled by the selected DevSpace permission profile.");
        }
        const workspace = workspaces.getWorkspace(workspaceId);
        const cwd = workspaces.resolveWorkingDirectory(workspace, workingDirectory);
        await prepareMutation(reviewCheckpoints, hookManager, {
            workspaceId,
            workspaceRoot: workspace.root,
            kind: "shell",
            toolName: "exec_command",
        });
        await hookManager.runEvent("before_command", {
            workspaceId,
            workspaceRoot: workspace.root,
            toolName: "exec_command",
        }, { strict: true });
        const permissionDecision = permissionRules.evaluate({
            workspaceId,
            workspaceRoot: workspace.root,
            cwd,
            cmd,
            argv: redactDisplayArgv(argv),
        });
        if (permissionDecision.decision === "deny") {
            throw new Error(`Command denied by permission rule ${permissionDecision.ruleId}.`);
        }
        const effectivePersistent = persistent ?? Boolean(processHandle);
        let snapshot = isRemoteWorkspace(workspace)
            ? await remoteAgents.rpcWorkspace(workspace, "process.start", {
                command: cmd,
                argv,
                processHandle,
                env,
                persistent: effectivePersistent,
                cwd,
                tty,
                columns,
                rows,
                yieldTimeMs,
                maxOutputTokens,
            }, Math.max(60_000, Number(yieldTimeMs ?? 10_000) + 30_000))
            : await processSessions.start({
                workspaceId,
                command: cmd,
                argv,
                processHandle,
                env,
                persistent: effectivePersistent,
                cwd,
                workspaceRoot: workspace.root,
                tty,
                columns,
                rows,
                yieldTimeMs,
                maxOutputTokens,
            });
        if (snapshot.running && !config.permissions.allowPersistentProcesses && snapshot.sessionId !== undefined) {
            if (isRemoteWorkspace(workspace)) {
                snapshot = await remoteAgents.rpcWorkspace(workspace, "process.kill", {
                    processHandle: snapshot.processHandle,
                    signal: "SIGTERM",
                }, 30_000);
            }
            else {
                processSessions.terminate(workspaceId, snapshot.sessionId);
                snapshot = await processSessions.write({
                    workspaceId,
                    sessionId: snapshot.sessionId,
                    yieldTimeMs: 1_000,
                    maxOutputTokens,
                });
            }
        }
        await hookManager.runEvent("after_command", {
            workspaceId,
            workspaceRoot: workspace.root,
            toolName: "exec_command",
            success: snapshot.running || snapshot.exitCode === 0,
        });
        await finishMutation(reviewCheckpoints, hookManager, {
            workspaceId,
            workspaceRoot: workspace.root,
            toolName: "exec_command",
            success: snapshot.running || snapshot.exitCode === 0,
        });
        logToolCall(config, {
            tool: "exec_command",
            workspaceId,
            workingDirectory: workingDirectory ?? ".",
            command: cmd ?? argv?.join(" "),
            commandLength: cmd?.length ?? argv?.join(" ").length ?? 0,
            permissionRule: permissionDecision.ruleId,
            permissionDecision: permissionDecision.decision,
            success: true,
            durationMs: Math.round(performance.now() - startedAt),
        });
        const command = displayCommand(cmd, argv);
        return processToolResponse("exec_command", workspaceId, snapshot, {
            command,
            workingDirectory: workingDirectory ?? ".",
            running: snapshot.running,
            exitCode: snapshot.exitCode,
            wallTimeMs: snapshot.wallTimeMs,
        }, {
            command,
            argv,
            workingDirectory: cwd,
            requestedWorkingDirectory: workingDirectory ?? ".",
            environment: env,
            tty: Boolean(tty),
            persistent: effectivePersistent,
            permissionRule: permissionDecision.ruleId,
            permissionDecision: permissionDecision.decision,
        });
    });
    registerAppTool(server, "write_stdin", {
        title: "Write to process",
        description: "Poll or write characters to a process returned by exec_command. Omit chars or pass an empty string to poll. Pass \\u0003 to send Ctrl-C. A running=true response without output is a successful poll, not an MCP outage. For a remote monitoring process, prefer process_attach with yieldTimeMs=0 and read its persisted watcher/feed output instead of repeatedly holding a 30-second MCP request for a sleep command.",
        inputSchema: {
            workspaceId: z.string().describe("Workspace identifier used to start the process."),
            sessionId: z.number().optional().describe("Legacy process session identifier returned by exec_command."),
            processHandle: z.string().optional().describe("Stable process handle returned by exec_command."),
            chars: z.string().optional().describe("Characters to write. Omit or pass an empty string to poll."),
            columns: z.number().int().min(1).max(1_000).optional().describe("Resize a PTY to this width."),
            rows: z.number().int().min(1).max(1_000).optional().describe("Resize a PTY to this height."),
            yieldTimeMs: z
                .number()
                .int()
                .min(0)
                .max(30_000)
                .optional()
                .describe("Milliseconds to wait for process output or completion. Defaults to 10000."),
            maxOutputTokens: z
                .number()
                .int()
                .positive()
                .max(100_000)
                .optional()
                .describe("Approximate output token budget. Defaults to 10000."),
        },
        outputSchema: processOutputSchema(),
        ...toolWidgetDescriptorMeta(config, "runtime"),
        annotations: SHELL_TOOL_ANNOTATIONS,
    }, async ({ workspaceId, sessionId, processHandle, chars, columns, rows, yieldTimeMs, maxOutputTokens }) => {
        const startedAt = performance.now();
        if (sessionId === undefined && !processHandle)
            throw new Error("Provide sessionId or processHandle.");
        const workspace = workspaces.getWorkspace(workspaceId);
        const snapshot = isRemoteWorkspace(workspace)
            ? await remoteAgents.rpcWorkspace(workspace, "process.write", {
                sessionId,
                processHandle,
                chars,
                columns,
                rows,
                yieldTimeMs,
                maxOutputTokens,
            }, Math.max(45_000, Number(yieldTimeMs ?? 10_000) + 20_000))
            : await processSessions.write({
                workspaceId,
                sessionId,
                processHandle,
                chars,
                columns,
                rows,
                yieldTimeMs,
                maxOutputTokens,
            });
        logToolCall(config, {
            tool: "write_stdin",
            workspaceId,
            success: true,
            durationMs: Math.round(performance.now() - startedAt),
        });
        return processToolResponse("write_stdin", workspaceId, snapshot, {
            sessionId: sessionId ?? snapshot.sessionId,
            processHandle: processHandle ?? snapshot.processHandle,
            charactersWritten: chars?.length ?? 0,
            running: snapshot.running,
            exitCode: snapshot.exitCode,
            wallTimeMs: snapshot.wallTimeMs,
        }, {
            operation: chars ? "write" : "poll",
            charactersWritten: chars?.length ?? 0,
            resize: columns || rows ? { columns, rows } : undefined,
        });
    });
    registerAppTool(server,"process_log_read",{
        title:"Read full local process output",
        description:"Read captured local process output using a byte offset without draining the live output buffer. Use after outputTruncated or an interrupted MCP result. Linux Agent 1.1.50 uses its existing durable process_attach cursor; random-access remote log reading requires a future compatible Agent.",
        inputSchema:{workspaceId:z.string(),processHandle:z.string(),offset:z.number().int().nonnegative().optional(),
            maxBytes:z.number().int().min(1).max(65536).optional(),encoding:z.enum(["text","base64"]).optional()},
        ...toolWidgetDescriptorMeta(config,"runtime"),
        annotations:READ_ONLY_TOOL_ANNOTATIONS,
        outputSchema:resultOutputSchema({page:z.unknown()}),
    },async input=>{
        const workspace=workspaces.getWorkspace(input.workspaceId);
        if(isRemoteWorkspace(workspace))throw Error("Random-access log paging is not supported by this Linux Agent version; use process_attach to drain its retained cursor.");
        const page=await processSessions.readOutput(input);
        return {content:[textBlock("Process log offset="+page.offset+" nextOffset="+page.nextOffset+" totalBytes="+page.totalBytes+"\n"+page.data)],
            structuredContent:{result:page.data,page:{...page,data:undefined}}};
    });
    registerAppTool(server, "process_list", {
        title: "List processes",
        description: "List active and optionally completed processes from the persistent DevSpace process registry.",
        inputSchema: {
            workspaceId: z.string().optional().describe("Optional workspace filter."),
            includeCompleted: z.boolean().optional().describe("Include exited and historical processes."),
            limit: z.number().int().min(1).max(1000).optional().describe("Maximum records. Defaults to 100."),
        },
        outputSchema: resultOutputSchema({
            processes: z.array(z.unknown()),
        }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async ({ workspaceId, includeCompleted, limit }) => {
        const workspace = workspaceId ? workspaces.getWorkspace(workspaceId) : undefined;
        const processes = workspace && isRemoteWorkspace(workspace)
            ? await remoteAgents.rpcWorkspace(workspace, "process.list", { includeCompleted, limit }, 30_000)
            : processSessions.list({ workspaceId, includeCompleted, limit });
        const result = JSON.stringify(processes, null, 2);
        return {
            content: [textBlock(result)],
            structuredContent: { result, processes },
        };
    });
    registerAppTool(server, "process_attach", {
        title: "Attach process",
        description: "Attach to a stable processHandle after an MCP reconnect. Returns current status and any newly buffered output. Use yieldTimeMs=0 for an immediate status snapshot without a long-lived MCP HTTP request. A running process with no new output is normal, not evidence of disconnection. Processes only recognized after a full DevSpace restart are reported but may not have reattachable stdin/output streams.",
        inputSchema: {
            workspaceId: z.string().describe("Workspace that owns the process."),
            processHandle: z.string().describe("Stable process handle."),
            yieldTimeMs: z.number().int().min(0).max(30_000).optional().describe("Milliseconds to wait for output or exit."),
        },
        outputSchema: processOutputSchema(),
        ...toolWidgetDescriptorMeta(config, "runtime"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async ({ workspaceId, processHandle, yieldTimeMs }) => {
        const workspace = workspaces.getWorkspace(workspaceId);
        const snapshot = isRemoteWorkspace(workspace)
            ? await remoteAgents.rpcWorkspace(workspace, "process.attach", { processHandle, yieldTimeMs }, Math.max(45_000, Number(yieldTimeMs ?? 10_000) + 20_000))
            : await processSessions.attach({ workspaceId, processHandle, yieldTimeMs });
        return processToolResponse("process_attach", workspaceId, snapshot, {
            processHandle,
            running: snapshot.running,
            reattachable: snapshot.reattachable,
        }, {
            operation: "attach",
        });
    });
    registerAppTool(server, "process_kill", {
        title: "Kill process",
        description: "Terminate a process by stable processHandle.",
        inputSchema: {
            workspaceId: z.string().describe("Workspace that owns the process."),
            processHandle: z.string().describe("Stable process handle."),
            signal: z.enum(["SIGINT", "SIGTERM", "SIGKILL"]).optional().describe("Termination signal. Defaults to SIGTERM."),
        },
        outputSchema: resultOutputSchema({ process: z.unknown() }),
        ...toolWidgetDescriptorMeta(config, "runtime"),
        annotations: SHELL_TOOL_ANNOTATIONS,
    }, async ({ workspaceId, processHandle, signal }) => {
        const workspace = workspaces.getWorkspace(workspaceId);
        const process = isRemoteWorkspace(workspace)
            ? await remoteAgents.rpcWorkspace(workspace, "process.kill", { processHandle, signal: signal ?? "SIGTERM" }, 30_000)
            : processSessions.killByHandle(workspaceId, processHandle, signal ?? "SIGTERM");
        const result = JSON.stringify(process, null, 2);
        const content = [textBlock(result)];
        return {
            content,
            _meta: {
                tool: "process_kill",
                card: {
                    workspaceId,
                    summary: {
                        processHandle,
                        pid: process.pid,
                        running: process.running,
                        signal: signal ?? "SIGTERM",
                    },
                    payload: {
                        content,
                        runtime: redactValue({
                            operation: "kill",
                            processHandle,
                            pid: process.pid,
                            running: process.running,
                            signal: signal ?? "SIGTERM",
                        }),
                    },
                },
            },
            structuredContent: { result, process },
        };
    });
}

function registerDoctorTool(server, config, processSessions, runtimeState) {
    registerAppTool(server, "doctor", {
        title: "DevSpace doctor",
        description: "Run redacted structured diagnostics for DevSpace configuration, runtime provenance, PATH selection, PTY support, SQLite state, and the persistent process registry.",
        inputSchema: {
            summary: z.boolean().optional().describe("Return only the grouped summary and failing checks in the text result."),
        },
        outputSchema: resultOutputSchema({ report: z.unknown() }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async ({ summary }) => {
        const report = await runDoctor(config, processSessions);
        report.continuationSender = runtimeState.continuationSenderDiagnostics();
        report.runId = runtimeState.recordDiagnostic(report);
        const visible = summary
            ? {
                schemaVersion: report.schemaVersion,
                generatedAt: report.generatedAt,
                overallStatus: report.overallStatus,
                summary: report.summary,
                continuationSender: report.continuationSender,
                checks: Object.fromEntries(Object.entries(report.checks).filter(([, value]) => value.status !== "ok")),
            }
            : report;
        const result = JSON.stringify(visible, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, report } };
    });
    registerAppTool(server, "doctor_history", {
        title: "Doctor history",
        description: "List prior structured diagnostic runs with generated remediation suggestions.",
        inputSchema: {
            limit: z.number().int().min(1).max(200).optional().describe("Maximum runs. Defaults to 20."),
        },
        outputSchema: resultOutputSchema({ history: z.array(z.unknown()) }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async ({ limit }) => {
        const history = runtimeState.diagnosticHistory({ limit });
        const result = JSON.stringify(history, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, history } };
    });
}
function registerRuntimeStateTools(server, config, workspaces, runtimeState, fileWatches, permissionRules, processSessions, remoteAgents, continuationSupervisor) {
    if (config.features?.continuationGuard) {
        // ChatGPT currently scopes a component's tools/call bridge to the tool
        // that created that iframe on some Hosts. Keep continuation_sender as a
        // compatibility target for already-mounted/ordinary relay Apps, but let
        // continuation_anchor invoke the exact same capability-fenced sender
        // runtime through its own source tool. This helper is intentionally the
        // single authorization path used by the same-source bridge: protocol
        // epoch, sender lease, immutable card capability, generation CAS and
        // manual takeover semantics remain owned by RuntimeState.
        const runContinuationSenderBridge = (input, context = {}) => {
            const conversationScopeId = openAiConversationScopeId(context?._meta);
            const boundTask = input.taskId
                ? runtimeState.continuationTask({ action: "status", taskId: input.taskId, readOnlyStatus: true }).task
                : undefined;
            const claimedScopeId = String(input.conversationScopeId ?? "").trim();
            const failureScopeId = conversationScopeId
                ?? (boundTask?.conversationScopeId
                    && (!claimedScopeId || claimedScopeId === boundTask.conversationScopeId)
                    ? boundTask.conversationScopeId
                    : undefined);
            const expectedSenderAssetRevision = runtimeState.continuationSenderAssetRevision;
            const compatibilityFailure = (reason) => {
                if (failureScopeId) {
                    runtimeState.recordContinuationSenderFailure({
                        conversationScopeId: failureScopeId,
                        senderInstanceId: input.senderInstanceId,
                        senderProtocolEpoch: input.senderProtocolEpoch,
                        senderAssetRevision: input.senderAssetRevision,
                        reason,
                    });
                }
                return {
                    accepted: false,
                    reason,
                    expectedSenderProtocolEpoch: CONTINUATION_SENDER_PROTOCOL_EPOCH,
                    expectedSenderAssetRevision: expectedSenderAssetRevision || undefined,
                    serverBootId: runtimeState.continuationSenderServerBootId,
                    senderStatus: runtimeState.continuationSenderStatus({
                        taskId: input.taskId,
                        conversationScopeId: failureScopeId,
                    }),
                };
            };
            const observedSenderProtocolEpoch = Number(input.senderProtocolEpoch);
            if (!CONTINUATION_SENDER_COMPATIBLE_PROTOCOL_EPOCHS.has(observedSenderProtocolEpoch))
                return compatibilityFailure("sender-protocol-epoch-mismatch");
            if (!String(input.senderAssetRevision ?? "").trim())
                return compatibilityFailure("sender-asset-revision-required");
            const normalizedSenderProtocolEpoch = CONTINUATION_SENDER_PROTOCOL_EPOCH;
            const action = String(input.action ?? "");
            const outcome = action === "bind"
                ? runtimeState.bindContinuationSender({
                    conversationScopeId,
                    claimedConversationScopeId: input.conversationScopeId,
                    taskId: input.taskId,
                    senderInstanceId: input.senderInstanceId,
                    senderProtocolEpoch: normalizedSenderProtocolEpoch,
                    senderAssetRevision: input.senderAssetRevision,
                    anchorMountGeneration: input.anchorMountGeneration,
                })
                : action === "heartbeat"
                ? runtimeState.heartbeatContinuationSender({
                    conversationScopeId: input.conversationScopeId,
                    taskId: input.taskId,
                    senderInstanceId: input.senderInstanceId,
                    senderProtocolEpoch: normalizedSenderProtocolEpoch,
                    senderAssetRevision: input.senderAssetRevision,
                    anchorMountToken: input.anchorMountToken,
                    anchorMountGeneration: input.anchorMountGeneration,
                })
                : action === "telemetry"
                ? runtimeState.recordContinuationHostTelemetry({
                    conversationScopeId: input.conversationScopeId,
                    taskId: input.taskId,
                    senderInstanceId: input.senderInstanceId,
                    anchorMountToken: input.anchorMountToken,
                    anchorMountGeneration: input.anchorMountGeneration,
                    telemetry: input.telemetry,
                })
                : action === "host-timeout"
                ? runtimeState.recordContinuationSenderHostTimeout({
                    conversationScopeId: input.conversationScopeId,
                    taskId: input.taskId,
                    senderInstanceId: input.senderInstanceId,
                    anchorMountToken: input.anchorMountToken,
                    anchorMountGeneration: input.anchorMountGeneration,
                    turnLeaseId: input.turnLeaseId,
                    hostProfileId: input.hostProfileId,
                    elapsedMs: input.elapsedMs,
                    note: input.note,
                })
                : action === "claim"
                ? runtimeState.claimReadyContinuationGeneration({
                    conversationScopeId: input.conversationScopeId,
                    taskId: input.taskId,
                    senderInstanceId: input.senderInstanceId,
                    anchorMountToken: input.anchorMountToken,
                    anchorMountGeneration: input.anchorMountGeneration,
                })
                : action === "authorize-delivery"
                ? runtimeState.authorizeContinuationGenerationDelivery({
                    conversationScopeId: input.conversationScopeId,
                    taskId: input.taskId,
                    senderInstanceId: input.senderInstanceId,
                    anchorMountToken: input.anchorMountToken,
                    anchorMountGeneration: input.anchorMountGeneration,
                    deliveryToken: input.deliveryToken,
                })
                : action === "delivery-result"
                ? runtimeState.recordContinuationGenerationDelivery({
                    deliveryToken: input.deliveryToken,
                    result: input.result,
                    method: input.method,
                    note: input.note,
                })
                : { accepted: false, reason: "unsupported-sender-bridge-action" };
            if (action === "claim" && outcome?.accepted)
                continuationSupervisor?.scheduleClaimRecovery?.(outcome);
            // Record only decision points, never capabilities or message text.
            // A successful bind/heartbeat is not evidence that claim was tried.
            if ((action === "bind" && outcome?.readyGeneration) || action === "claim") {
                runtimeState.appendEvent({
                    kind: action === "bind" ? "continuation-sender-ready-observed" : "continuation-sender-claim-result",
                    subject: failureScopeId,
                    payload: {
                        senderInstanceId: input.senderInstanceId,
                        observedAssetRevision: input.senderAssetRevision,
                        accepted: outcome?.accepted === true,
                        reason: outcome?.reason ?? null,
                        generation: outcome?.readyGeneration ?? outcome?.generation ?? null,
                    },
                });
            }
            return outcome;
        };
        registerAppTool(server, "continuation_anchor", {
            title: "Continuation anchor",
            description: "Issue exactly one visible DevSpace milestone App surface for a card generation explicitly requested by the Task Contract while reusing the ChatGPT thread's lifetime taskId. Portable 1.1.62 keeps automatic continuation disabled by default; while it is disabled this tool must not be invoked automatically and the runtime rejects automatic anchor preparation. When automatic continuation is enabled, each manual DevSpace turn gets one fresh generation. Synthetic/App turns reuse the current generation while requiredMilestones is unchanged; if a synthetic checkpoint changes the required milestone set, the runtime reports milestoneCardRequired/initialAnchorRequired/reanchorRequired and this tool must be called exactly once for that new generation. If anchorMountVerificationPending is true, never issue a duplicate for the same generation. Reconnects, service restarts, page refreshes, workspace switches and iframe rehydrates do not create a new card by themselves. workspaceId is optional so a requested card can be issued before a workspace is opened.",
            inputSchema: {
                bridgeAction: z.enum([
                    "task-status", "task-heartbeat", "task-anchor-mounted", "task-host-signal",
                    "sender-bind", "sender-heartbeat", "sender-telemetry", "sender-host-timeout",
                    "sender-claim", "sender-authorize-delivery", "sender-delivery-result",
                ]).optional(),
                workspaceId: z.string().optional(),
                taskId: z.string().optional(),
                continuationMode: z.enum(["completion-driven", "timeout-recovery", "resident"]).optional(),
                objective: z.string().max(4000).optional(),
                requiredMilestones: z.array(z.string().max(160)).max(64).optional(),
                maxContinuations: z.number().int().min(0).max(100).optional().describe("Maximum automatic continuations. 0 or omitted means unlimited for completion-driven tasks."),
                maxNoProgress: z.number().int().min(1).max(20).optional(),
                maxSameFailure: z.number().int().min(1).max(20).optional(),
                wallClockMinutes: z.number().int().min(0).max(1440).optional().describe("Optional wall-clock budget in minutes. 0 or omitted means unlimited for completion-driven tasks."),
                coordinatorInstanceId: z.string().max(160).optional(),
                readOnlyStatus: z.boolean().optional(),
                anchorMountToken: z.string().uuid().optional(),
                anchorMountGeneration: z.number().int().nonnegative().optional(),
                senderProtocolEpoch: z.number().int().positive().optional(),
                senderAssetRevision: z.string().regex(/^[0-9a-f]{16}$/).optional(),
                conversationScopeId: z.string().optional(),
                senderInstanceId: z.string().max(160).optional(),
                turnLeaseId: z.string().max(160).optional(),
                hostProfileId: z.string().max(160).optional(),
                hostSignal: z.enum(["connected", "timeout", "teardown", "visibility-loss", "unknown"]).optional(),
                elapsedMs: z.number().int().min(0).max(86400000).optional(),
                deliveryToken: z.string().uuid().optional(),
                result: z.enum(["accepted", "rejected", "failed", "fallback-accepted", "unknown"]).optional(),
                method: z.string().max(160).optional(),
                note: z.string().max(1000).optional(),
                telemetry: z.object({
                    openaiKeys: z.array(z.string().regex(/^[A-Za-z0-9._:/-]{1,160}$/)).max(128).optional(),
                    hostContextKeys: z.array(z.string().regex(/^[A-Za-z0-9._:/-]{1,160}$/)).max(128).optional(),
                    globalsKeys: z.array(z.string().regex(/^[A-Za-z0-9._:/-]{1,160}$/)).max(128).optional(),
                    parentMethods: z.array(z.string().regex(/^[A-Za-z0-9._:/-]{1,160}$/)).max(128).optional(),
                }).optional(),
            },
            outputSchema: resultOutputSchema(continuationTransportOutputFields()),
            // Restore the last live Host-proven source contract (v1.1.48): the
            // visible UI source is model-only, while App control traffic uses
            // separately app-callable continuation_task / continuation_sender
            // targets. dev60-dev63 made this UI-bearing source widgetAccessible;
            // fresh generations 10-15 then rendered only the outer tool shell
            // without ever issuing resources/read.
            ...toolWidgetDescriptorMeta(config, "continuation-anchor"),
            annotations: EDIT_TOOL_ANNOTATIONS,
        }, async (input, context = {}) => {
            if (input.workspaceId)
                workspaces.getWorkspace(input.workspaceId);
            const requestConversationScopeId = openAiConversationScopeId(context?._meta);
            const boundTask = input.taskId
                ? runtimeState.continuationTask({ action: "status", taskId: input.taskId, readOnlyStatus: true }).task
                : undefined;
            const conversationScopeId = requestConversationScopeId ?? boundTask?.conversationScopeId;
            if (input.bridgeAction) {
                const bridgeAction = String(input.bridgeAction);
                let payload;
                if (bridgeAction.startsWith("sender-")) {
                    payload = runContinuationSenderBridge({
                        ...input,
                        action: bridgeAction.slice("sender-".length),
                    }, context);
                }
                else {
                    const taskAction = bridgeAction.slice("task-".length);
                    payload = runtimeState.continuationTask({
                        action: taskAction,
                        taskId: input.taskId,
                        workspaceId: input.workspaceId,
                        conversationScopeId,
                        coordinatorInstanceId: input.coordinatorInstanceId,
                        anchorMountToken: input.anchorMountToken,
                        anchorMountGeneration: input.anchorMountGeneration,
                        readOnlyStatus: taskAction === "status" ? true : input.readOnlyStatus,
                        hostProfileId: input.hostProfileId,
                        hostSignal: input.hostSignal,
                        elapsedMs: input.elapsedMs,
                        note: input.note,
                    });
                }
                const result = JSON.stringify(payload, null, 2);
                // A bridge call is control traffic from the already-mounted
                // anchor App. Never emit outputTemplate/_meta here: doing so
                // would ask the Host to create another milestone card.
                return { content: [textBlock(result)], structuredContent: { result, ...payload } };
            }
            // When the owner disables automatic continuation, a cached model
            // may still call the UI-bearing anchor tool. Reject it *before*
            // creating/refining a task, and most importantly never return
            // workspaceAppResultMeta: even a rejected anchor used to attach
            // a visible iframe shell in ChatGPT in this branch.
            if (!runtimeState.autoContinuationEnabled()) {
                const payload = {
                    accepted: false,
                    reason: "automatic-continuation-disabled",
                    continuationAnchor: true,
                };
                const result = JSON.stringify(payload, null, 2);
                return { isError: true, content: [textBlock(result)], structuredContent: { result, ...payload } };
            }
            if (!conversationScopeId) {
                const payload = {
                    accepted: false,
                    reason: "conversation-scope-or-existing-task-required",
                    continuationAnchor: true,
                };
                const result = JSON.stringify(payload, null, 2);
                return { isError: true, content: [textBlock(result)], structuredContent: { result, ...payload } };
            }
            const outcome = runtimeState.continuationTask({
                action: "begin",
                ...input,
                conversationScopeId,
                sourceTool: "continuation_anchor",
                // A visible anchor is the plan for the current manual round,
                // not an append-only lifetime milestone ledger. Keep generic
                // `begin` refinement backwards compatible, but make this
                // trusted server-side path replace the active plan atomically.
                replaceActiveMilestones: true,
                anchorMounted: false,
            });
            const mount = outcome.task?.id
                ? runtimeState.prepareContinuationAnchorMount({ taskId: outcome.task.id, conversationScopeId })
                : { accepted: false };
            const payload = {
                ...outcome,
                task: mount.task ?? outcome.task,
                workspaceId: input.workspaceId ?? mount.task?.workspaceId ?? outcome.task?.workspaceId,
                continuationAnchor: true,
                anchorMountToken: mount.anchorMountToken,
                anchorMountGeneration: mount.anchorMountGeneration,
                anchorMountVerified: Boolean(mount.task?.anchorMountVerifiedAt),
                recoveryRetry: Boolean(mount.recoveryRetry),
                anchorMountProvisionalUntil: mount.anchorMountProvisionalUntil,
            };
            const result = JSON.stringify(payload, null, 2);
            // Keep the visible anchor mount contract identical to the older
            // Host-proven App pattern: the tool descriptor owns the single
            // outputTemplate/resourceUri identity, while the successful tool
            // result carries only content + structuredContent.  dev15 added a
            // second result-level outputTemplate and current ChatGPT desktop
            // can acknowledge that tool call without mounting the iframe at
            // all.  The source descriptor is already revisioned, registered,
            // model+app callable and points at the dedicated anchor resource,
            // so duplicating the template identity here is unnecessary and
            // creates an avoidable Host negotiation ambiguity.
            return {
                content: [textBlock(result)],
                structuredContent: { result, ...payload },
                _meta: workspaceAppResultMeta(config, mount.anchorMountGeneration),
            };
        });
        registerAppTool(server, "continuation_task", {
            title: "Continuation task state",
            description: "Internal DevSpace task control. Call action=status only ONCE as the first DevSpace tool call in each NEW assistant turn; tool responses, process polls, continued reasoning and workspace reconnects within that turn are NOT new turns. Successful routine status checks are not user-facing content: do not narrate or repeat them. The first manual/user status sets manualTakeover=true exactly once (older cached schema: note=manual-user-turn-takeover); synthetic handoffs omit it and use an issued deliveryToken once. Automatic continuation is opt-in: while disabled, status is read-only and ordinary calls never create a task or visible card. When enabled, issue continuation_anchor only when a new generation is required, exactly once. Keep a single lifetime taskId and respect server-verified generation/turn ownership. Follow finalResponseAllowed/preFinalControlRequired on incomplete work: continue substantive work or use turn-complete at a genuine stage boundary; checkpoint waitingExternal=true only for an external blocker. Host timeouts, teardown, process watchers and completion evidence are verified by the server rather than inferred from silence. Do not treat these internal control actions as work to explain to the user.",
            inputSchema: {
                action: z.enum(["begin", "begin-auto", "status", "turn-complete", "heartbeat", "anchor-mounted", "host-signal", "confirm-turn-limit", "watch-process", "unwatch-process", "watch-status", "stage-complete", "checkpoint", "wait", "resume", "complete", "fail", "cancel", "claim-continuation", "delivery-result", "release-continuation"]),
                taskId: z.string().optional(),
                workspaceId: z.string().optional(),
                continuationMode: z.enum(["completion-driven", "timeout-recovery", "resident"]).optional(),
                objective: z.string().max(4000).optional(),
                requiredMilestones: z.array(z.string().max(160)).max(64).optional(),
                completedMilestones: z.array(z.string().max(160)).max(64).optional(),
                evidence: z.record(z.string(), z.unknown()).optional(),
                progressFingerprint: z.string().max(512).optional(),
                failureFingerprint: z.string().max(512).optional(),
                waitingExternal: z.boolean().optional(),
                completionDisposition: z.enum(["auto-resume", "await-user"]).optional().describe("turn-complete: auto-resume requests continued work; await-user is only for explicit user takeover and disables automatic delivery while preserving unfinished milestones. Cached schemas can use checkpoint note=atcc-await-user. Mark completed milestones before final; never request continuation merely to dismiss a stale final barrier."),
                note: z.string().max(2000).optional(),
                terminal: z.boolean().optional(),
                maxContinuations: z.number().int().min(0).max(100).optional().describe("Maximum automatic continuations. 0 or omitted means unlimited for completion-driven tasks."),
                maxNoProgress: z.number().int().min(1).max(20).optional(),
                maxSameFailure: z.number().int().min(1).max(20).optional(),
                wallClockMinutes: z.number().int().min(0).max(1440).optional().describe("Optional wall-clock budget in minutes. 0 or omitted means unlimited for completion-driven tasks."),
                coordinatorInstanceId: z.string().max(160).optional(),
                anchorMountToken: z.string().uuid().optional().describe("Card-generation capability returned only by continuation_anchor. The same immutable card may reuse it after transcript/page/service rehydration; older generations are rejected."),
                anchorMountGeneration: z.number().int().nonnegative().optional().describe("Immutable visible-card generation. Rehydrated cards must echo the exact current generation when rebinding coordinator ownership."),
                hostProfileId: z.string().max(160).optional(),
                hostSignal: z.enum(["connected", "timeout", "teardown", "visibility-loss", "unknown"]).optional(),
                elapsedMs: z.number().int().min(0).max(86400000).optional(),
                processHandle: z.string().min(1).max(128).optional(),
                deliveryResult: z.enum(["accepted", "rejected", "failed", "fallback-accepted", "unknown"]).optional(),
                deliveryMethod: z.string().max(160).optional(),
                deliveryToken: z.string().uuid().optional().describe("One-time synthetic turn-origin capability. When the synthetic user-role handoff supplies it, echo the exact token on the resumed turn's first status call; a successful ACK consumes it immediately. Tokenless server-owned expected-generation claiming remains a compatibility path for Hosts that provide equivalent origin binding out-of-band."),
                manualTakeover: z.boolean().optional().describe("First-status manual/user-message marker. Set true exactly once on the first DevSpace status call for every manual user message that uses DevSpace; it supersedes any READY/active automatic generation and rotates one fresh visible milestone-card generation. Omit for synthetic/App turns and later status calls in the same manual message."),
                readOnlyStatus: z.boolean().optional().describe("Capability-reducing App/server status probe. When true, status may inspect READY/pending state but cannot claim or ACK a synthetic generation, change turn ownership, or rotate a manual card."),
            },
            outputSchema: resultOutputSchema(continuationTransportOutputFields()),
            ...appCallableToolMeta(config, "shell"),
            annotations: EDIT_TOOL_ANNOTATIONS,
        }, async (input, context = {}) => {
            if (input.workspaceId)
                workspaces.getWorkspace(input.workspaceId);
            const requestConversationScopeId = openAiConversationScopeId(context?._meta);
            const boundTaskConversationScopeId = input.taskId
                ? runtimeState.continuationTask({ action: "status", taskId: input.taskId, readOnlyStatus: true }).task?.conversationScopeId
                : undefined;
            // App-originated coordinator calls are proxied by the Host and may not
            // preserve OpenAI's model request metadata. Never fabricate a foreign
            // conversation scope in that case: the app already carries the exact
            // taskId/workspaceId, while mount ownership is capability-bound by the
            // one-time token and coordinator id. Model-originated calls reuse the
            // exact existing task scope and otherwise fail closed below.
            const conversationScopeId = input.coordinatorInstanceId
                ? requestConversationScopeId
                : requestConversationScopeId ?? boundTaskConversationScopeId;
            if ((input.action === "begin" || input.action === "begin-auto") && !conversationScopeId) {
                const payload = { accepted: false, reason: "conversation-scope-or-existing-task-required" };
                const result = JSON.stringify(payload, null, 2);
                return { isError: true, content: [textBlock(result)], structuredContent: { result, ...payload } };
            }
            if (input.action === "watch-status") {
                const status = runtimeState.continuationTask({
                    action: "status",
                    taskId: input.taskId,
                    workspaceId: input.workspaceId,
                    conversationScopeId,
                    readOnlyStatus: true,
                });
                const task = status.task;
                const workspaceId = task?.workspaceId ?? input.workspaceId;
                const handles = Array.isArray(task?.watchProcessHandles) ? task.watchProcessHandles : [];
                const watchedProcesses = [];
                const completedHandles = [];
                if (task && workspaceId && handles.length > 0) {
                    const workspace = workspaces.getWorkspace(workspaceId);
                    for (const processHandle of handles) {
                        try {
                            const snapshot = isRemoteWorkspace(workspace)
                                ? await remoteAgents.rpcWorkspace(workspace, "process.attach", { processHandle, yieldTimeMs: 0 }, 30_000)
                                : await processSessions.attach({ workspaceId, processHandle, yieldTimeMs: 0 });
                            const process = {
                                processHandle,
                                running: typeof snapshot.running === "boolean" ? snapshot.running : undefined,
                                exitCode: snapshot.exitCode,
                                signal: snapshot.signal,
                                status: snapshot.status,
                            };
                            watchedProcesses.push(process);
                            if (snapshot.running === false)
                                completedHandles.push(processHandle);
                        }
                        catch (error) {
                            watchedProcesses.push({ processHandle, running: undefined, error: String(error?.message ?? error).slice(0, 500) });
                        }
                    }
                    for (const processHandle of completedHandles) {
                        runtimeState.trackContinuationActivityProcess({
                            conversationScopeId, processHandle, running: false,
                        });
                    }
                }
                const refreshed = task
                    ? runtimeState.continuationTask({ action: "status", taskId: task.id, conversationScopeId, readOnlyStatus: true }).task
                    : undefined;
                const payload = {
                    task: refreshed,
                    accepted: Boolean(task),
                    wakeReady: Boolean(refreshed?.continuationWakePending),
                    watchedProcesses,
                };
                const result = JSON.stringify(payload, null, 2);
                return { content: [textBlock(result)], structuredContent: { result, ...payload } };
            }
            const outcome = runtimeState.continuationTask({
                ...input,
                conversationScopeId,
                ...(input.action === "begin" ? { sourceTool: "continuation_task", anchorMounted: false } : {}),
            });
            const payload = syntheticAckWorkTicket(input, outcome);
            const result = JSON.stringify(payload, null, 2);
            const executionDirective = payload?.task?.workTicket === "synthetic-execution-v3"
                ? String(payload.requiredBeforeFinal ?? "").trim()
                : "";
            return {
                content: executionDirective
                    ? [textBlock(`DEVSPACE SYNTHETIC EXECUTION HANDOFF [P0]\n${executionDirective}`), textBlock(result)]
                    : [textBlock(result)],
                structuredContent: { result, ...payload },
            };
        });
        registerAppTool(server, "continuation_sender", {
            title: "Continuation sender",
            description: "App-only continuation delivery bridge. Sender authority is a short-lived lease bound to the exact current milestone-card generation, sender instance, sender protocol epoch, Workspace App resource revision and MCP server boot. A compatible mounted DevSpace App may heartbeat, report an exact-current-turn Host timeout when ChatGPT omits the current card iframe, atomically claim one READY ContinuationGeneration, re-authorize that exact synthetic owner immediately before Host ui/message delivery, then report the delivery result. A later manual user message or incompatible App/server upgrade invalidates stale sender authority. This tool is intentionally hidden from the model.",
            inputSchema: {
                action: z.enum(["bind", "heartbeat", "telemetry", "host-timeout", "claim", "authorize-delivery", "delivery-result"]),
                senderProtocolEpoch: z.number().int().positive().optional(),
                senderAssetRevision: z.string().regex(/^[0-9a-f]{16}$/).optional(),
                taskId: z.string().optional(),
                conversationScopeId: z.string().optional(),
                senderInstanceId: z.string().max(160).optional(),
                anchorMountToken: z.string().uuid().optional(),
                anchorMountGeneration: z.number().int().positive().optional(),
                turnLeaseId: z.string().max(160).optional(),
                hostProfileId: z.string().max(160).optional(),
                elapsedMs: z.number().int().min(0).max(86400000).optional(),
                deliveryToken: z.string().uuid().optional(),
                result: z.enum(["accepted", "rejected", "failed", "fallback-accepted", "unknown"]).optional(),
                method: z.string().max(160).optional(),
                note: z.string().max(1000).optional(),
                telemetry: z.object({
                    openaiKeys: z.array(z.string().regex(/^[A-Za-z0-9._:/-]{1,160}$/)).max(128).optional(),
                    hostContextKeys: z.array(z.string().regex(/^[A-Za-z0-9._:/-]{1,160}$/)).max(128).optional(),
                    globalsKeys: z.array(z.string().regex(/^[A-Za-z0-9._:/-]{1,160}$/)).max(128).optional(),
                    parentMethods: z.array(z.string().regex(/^[A-Za-z0-9._:/-]{1,160}$/)).max(128).optional(),
                }).optional(),
            },
            outputSchema: resultOutputSchema(continuationTransportOutputFields()),
            ...senderHostCompatibleToolMeta(config, "shell"),
            annotations: EDIT_TOOL_ANNOTATIONS,
        }, async (input, context = {}) => {
            const conversationScopeId = openAiConversationScopeId(context?._meta);
            const boundTask = input.taskId
                ? runtimeState.continuationTask({ action: "status", taskId: input.taskId, readOnlyStatus: true }).task
                : undefined;
            const claimedScopeId = String(input.conversationScopeId ?? "").trim();
            const failureScopeId = conversationScopeId
                ?? (boundTask?.conversationScopeId
                    && (!claimedScopeId || claimedScopeId === boundTask.conversationScopeId)
                    ? boundTask.conversationScopeId
                    : undefined);
            const expectedSenderAssetRevision = runtimeState.continuationSenderAssetRevision;
            const senderCompatibilityFailure = (reason) => {
                if (failureScopeId) {
                    runtimeState.recordContinuationSenderFailure({
                        conversationScopeId: failureScopeId,
                        senderInstanceId: input.senderInstanceId,
                        senderProtocolEpoch: input.senderProtocolEpoch,
                        senderAssetRevision: input.senderAssetRevision,
                        reason,
                    });
                }
                return {
                    accepted: false,
                    reason,
                    expectedSenderProtocolEpoch: CONTINUATION_SENDER_PROTOCOL_EPOCH,
                    expectedSenderAssetRevision: expectedSenderAssetRevision || undefined,
                    serverBootId: runtimeState.continuationSenderServerBootId,
                    senderStatus: runtimeState.continuationSenderStatus({
                        taskId: input.taskId,
                        conversationScopeId: failureScopeId,
                    }),
                };
            };
            const observedSenderProtocolEpoch = Number(input.senderProtocolEpoch);
            if (!CONTINUATION_SENDER_COMPATIBLE_PROTOCOL_EPOCHS.has(observedSenderProtocolEpoch)) {
                const outcome = senderCompatibilityFailure("sender-protocol-epoch-mismatch");
                const result = JSON.stringify(outcome, null, 2);
                return { content: [textBlock(result)], structuredContent: { result, ...outcome } };
            }
            // RuntimeState intentionally remains single-epoch internally. Once
            // the App bridge has authenticated an explicitly compatible legacy
            // epoch, normalize it to the current epoch before binding/renewing
            // the sender lease so all downstream CAS checks stay strict.
            const normalizedSenderProtocolEpoch = CONTINUATION_SENDER_PROTOCOL_EPOCH;
            // The resource revision proves which Workspace App bytes are
            // calling, but it is not itself a compatibility boundary.  That
            // hash includes presentation-only assets and therefore may differ
            // for a cached iframe after a live Portable upgrade even when the
            // continuation sender protocol is unchanged.  Protocol epoch is
            // the explicit compatibility fence; keep requiring a non-empty
            // revision so provenance remains observable.
            if (!String(input.senderAssetRevision ?? "").trim()) {
                const outcome = senderCompatibilityFailure("sender-asset-revision-required");
                const result = JSON.stringify(outcome, null, 2);
                return { content: [textBlock(result)], structuredContent: { result, ...outcome } };
            }
            const outcome = input.action === "bind"
                ? runtimeState.bindContinuationSender({
                    conversationScopeId,
                    claimedConversationScopeId: input.conversationScopeId,
                    taskId: input.taskId,
                    senderInstanceId: input.senderInstanceId,
                    senderProtocolEpoch: normalizedSenderProtocolEpoch,
                    senderAssetRevision: input.senderAssetRevision,
                    anchorMountGeneration: input.anchorMountGeneration,
                })
                : input.action === "heartbeat"
                ? runtimeState.heartbeatContinuationSender({
                    conversationScopeId: input.conversationScopeId,
                    taskId: input.taskId,
                    senderInstanceId: input.senderInstanceId,
                    senderProtocolEpoch: normalizedSenderProtocolEpoch,
                    senderAssetRevision: input.senderAssetRevision,
                    anchorMountToken: input.anchorMountToken,
                    anchorMountGeneration: input.anchorMountGeneration,
                })
                : input.action === "telemetry"
                ? runtimeState.recordContinuationHostTelemetry({
                    conversationScopeId: input.conversationScopeId,
                    taskId: input.taskId,
                    senderInstanceId: input.senderInstanceId,
                    anchorMountToken: input.anchorMountToken,
                    anchorMountGeneration: input.anchorMountGeneration,
                    telemetry: input.telemetry,
                })
                : input.action === "host-timeout"
                ? runtimeState.recordContinuationSenderHostTimeout({
                    conversationScopeId: input.conversationScopeId,
                    taskId: input.taskId,
                    senderInstanceId: input.senderInstanceId,
                    anchorMountToken: input.anchorMountToken,
                    anchorMountGeneration: input.anchorMountGeneration,
                    turnLeaseId: input.turnLeaseId,
                    hostProfileId: input.hostProfileId,
                    elapsedMs: input.elapsedMs,
                    note: input.note,
                })
                : input.action === "claim"
                ? runtimeState.claimReadyContinuationGeneration({
                    conversationScopeId: input.conversationScopeId,
                    taskId: input.taskId,
                    senderInstanceId: input.senderInstanceId,
                    anchorMountToken: input.anchorMountToken,
                    anchorMountGeneration: input.anchorMountGeneration,
                })
                : input.action === "authorize-delivery"
                    ? runtimeState.authorizeContinuationGenerationDelivery({
                        conversationScopeId: input.conversationScopeId,
                        taskId: input.taskId,
                        senderInstanceId: input.senderInstanceId,
                        anchorMountToken: input.anchorMountToken,
                        anchorMountGeneration: input.anchorMountGeneration,
                        deliveryToken: input.deliveryToken,
                    })
                : runtimeState.recordContinuationGenerationDelivery({
                    deliveryToken: input.deliveryToken,
                    result: input.result,
                    method: input.method,
                    note: input.note,
                });
            if (input.action === "claim" && outcome?.accepted) {
                continuationSupervisor?.scheduleClaimRecovery?.(outcome);
            }
            const result = JSON.stringify(outcome, null, 2);
            return { content: [textBlock(result)], structuredContent: { result, ...outcome } };
        });
    }
    registerAppTool(server, "event_poll", {
        title: "Poll events",
        description: "Read ordered DevSpace events after a sequence cursor. Events cover process lifecycle, file changes, watches, and permission audits.",
        inputSchema: {
            afterSequence: z.number().int().nonnegative().optional(),
            kind: z.string().optional(),
            subject: z.string().optional(),
            workspaceId: z.string().optional(),
            limit: z.number().int().min(1).max(1000).optional(),
        },
        outputSchema: resultOutputSchema({ events: z.array(z.unknown()), nextSequence: z.number().int() }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async (input) => {
        if (input.workspaceId)
            workspaces.getWorkspace(input.workspaceId);
        const page = runtimeState.pollEvents(input);
        const result = JSON.stringify(page, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, ...page } };
    });
    registerAppTool(server, "audit_log_list", {
        title: "List audit logs",
        description: "List redacted structured tool-call audit records from SQLite.",
        inputSchema: {
            workspaceId: z.string().optional(),
            tool: z.string().optional(),
            success: z.boolean().optional(),
            limit: z.number().int().min(1).max(1000).optional(),
        },
        outputSchema: resultOutputSchema({ records: z.array(z.unknown()) }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async (input) => {
        if (input.workspaceId)
            workspaces.getWorkspace(input.workspaceId);
        const records = runtimeState.listToolCalls(input);
        const result = JSON.stringify(records, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, records } };
    });
    registerAppTool(server, "file_watch_start", {
        title: "Start file watch",
        description: "Watch a workspace file or directory and append ordered fs.changed events to the SQLite event journal.",
        inputSchema: {
            workspaceId: z.string(),
            path: z.string(),
            watchId: z.string().min(1).max(128).optional(),
            recursive: z.boolean().optional(),
        },
        outputSchema: resultOutputSchema({ watch: z.unknown() }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async ({ workspaceId, path, watchId, recursive }) => {
        const workspace = workspaces.getWorkspace(workspaceId);
        const absolutePath = workspaces.resolvePath(workspace, path);
        const watch = isRemoteWorkspace(workspace)
            ? await remoteAgents.rpcWorkspace(workspace, "watch.start", { path, watchId, recursive }, 30_000)
            : fileWatches.start({ workspaceId, path: absolutePath, watchId, recursive });
        const result = JSON.stringify(watch, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, watch } };
    });
    registerAppTool(server, "file_watch_poll", {
        title: "Poll file watch",
        description: "Read file-watch events after a sequence cursor.",
        inputSchema: {
            workspaceId: z.string(),
            watchId: z.string(),
            afterSequence: z.number().int().nonnegative().optional(),
            limit: z.number().int().min(1).max(1000).optional(),
        },
        outputSchema: resultOutputSchema({ events: z.array(z.unknown()), nextSequence: z.number().int() }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async (input) => {
        const workspace = workspaces.getWorkspace(input.workspaceId);
        const page = isRemoteWorkspace(workspace)
            ? await remoteAgents.rpcWorkspace(workspace, "watch.poll", input, 30_000)
            : fileWatches.poll(input);
        const result = JSON.stringify(page, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, ...page } };
    });
    registerAppTool(server, "file_watch_stop", {
        title: "Stop file watch",
        description: "Stop an active file watch.",
        inputSchema: { workspaceId: z.string(), watchId: z.string() },
        outputSchema: resultOutputSchema({ watch: z.unknown() }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: EDIT_TOOL_ANNOTATIONS,
    }, async ({ workspaceId, watchId }) => {
        const workspace = workspaces.getWorkspace(workspaceId);
        const watch = isRemoteWorkspace(workspace)
            ? await remoteAgents.rpcWorkspace(workspace, "watch.stop", { watchId }, 30_000)
            : fileWatches.stop(watchId);
        const result = JSON.stringify(watch, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, watch } };
    });
    registerAppTool(server, "file_watch_list", {
        title: "List file watches",
        description: "List active and optionally stopped file-watch registrations.",
        inputSchema: { workspaceId: z.string().optional(), includeStopped: z.boolean().optional() },
        outputSchema: resultOutputSchema({ watches: z.array(z.unknown()) }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async (input) => {
        const workspace = input.workspaceId ? workspaces.getWorkspace(input.workspaceId) : undefined;
        const watches = workspace && isRemoteWorkspace(workspace)
            ? await remoteAgents.rpcWorkspace(workspace, "watch.list", input, 30_000)
            : fileWatches.list(input);
        const result = JSON.stringify(watches, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, watches } };
    });
    registerAppTool(server, "permission_rules_list", {
        title: "List permission rules",
        description: "Read effective allow/deny/audit command rules. Sensitive values are redacted.",
        inputSchema: {},
        outputSchema: resultOutputSchema({ rules: z.unknown() }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async () => {
        const rules = permissionRules.list();
        const result = JSON.stringify(rules, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, rules } };
    });
    registerAppTool(server, "permission_rules_reload", {
        title: "Reload permission rules",
        description: "Reload permission-rules.json after the owner changes it.",
        inputSchema: {},
        outputSchema: resultOutputSchema({ rules: z.unknown() }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: EDIT_TOOL_ANNOTATIONS,
    }, async () => {
        const rules = permissionRules.reload();
        const result = JSON.stringify(rules, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, rules } };
    });
    registerAppTool(server, "permission_rules_test", {
        title: "Test permission rules",
        description: "Evaluate a command without executing it.",
        inputSchema: {
            workspaceId: z.string(),
            cmd: z.string().optional(),
            argv: z.array(z.string()).min(1).optional(),
            workingDirectory: z.string().optional(),
        },
        outputSchema: resultOutputSchema({ decision: z.unknown() }),
        ...toolWidgetDescriptorMeta(config, "shell"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async ({ workspaceId, cmd, argv, workingDirectory }) => {
        if (Boolean(cmd) === Boolean(argv))
            throw new Error("Provide exactly one of cmd or argv.");
        const workspace = workspaces.getWorkspace(workspaceId);
        const cwd = workspaces.resolveWorkingDirectory(workspace, workingDirectory);
        const decision = permissionRules.evaluate({ workspaceId, workspaceRoot: workspace.root, cwd, cmd, argv });
        const result = JSON.stringify(decision, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, decision } };
    });
}
function createMcpServer(config, workspaces, reviewCheckpoints, processSessions, localAgentProviders, incomingArtifactAdapters, runtimeServices) {
    const reviewToolCursors = new Map();
    // Do not freeze the current on/off value in MCP session instructions:
    // Portable can change the policy without restarting a client session.
    // The gate reads the authoritative user setting for every tool call.
    const mandatoryModelInstruction=" Use agent_task_start for model delegation on local and remote workspaces; omit routeMode and target IDs to honor the owner's current global model routing. Pass independentReview when the work needs separate verification, and parallelWorkstreams when it has distinct work that can run in parallel. Only pass a specific routeMode or target ID when the user requests that override. Check model_worker_list for routing and mandatoryModelWorkflow. When mandatory workflow is enabled, dispatch a task for the same workspace before using protected tools. The Host can read in parallel. Inspect the finished agent_task_status or legacy model_task_result before Host writes after a write-capable delegation.";
    const server = new McpServer({
        name: "devspace",
        title: "DevSpace",
        version: DEVSPACE_SERVER_VERSION,
        description: "Local coding workspace and durable execution runtime for MCP clients, with persistent processes, sessions, diagnostics, events, permission rules, and local plugins.",
    }, {
        instructions: runtimeServices.internalAgentTools ? undefined : serverInstructions(config)+mandatoryModelInstruction+
            " If a tool response disconnects, times out, or exceeds the transport budget, use tool_result_list/status/read to recover its durable receipt before repeating any mutating operation. Read large results by nextOffset, never replay a write just because its response was lost.",
    });
    // The in-process client shares tool handlers, but has its own task
    // lifecycle and cannot perform ChatGPT conversation control.
    if (runtimeServices.internalAgentTools) agentToolServers.add(server);
    const workspaceResourceUri = workspaceAppUri(config);
    const continuationAnchorResourceUri = workspaceAppAnchorUri(config);
    const workspaceResourceMetadata = {
        description: "DevSpace workspace UI for operation cards, file diffs, and durable continuation coordination.",
        _meta: appResourceMeta(config),
    };
    registerAppResource(server, "DevSpace Diff Card", workspaceResourceUri, workspaceResourceMetadata, async () => {
        await assertWorkspaceAppAssets();
        return workspaceAppResourceResult(config, workspaceResourceUri);
    });
    registerAppResource(server, "DevSpace Continuation Anchor", continuationAnchorResourceUri, workspaceResourceMetadata, async () => {
        await assertWorkspaceAppAssets();
        return workspaceAppResourceResult(config, continuationAnchorResourceUri);
    });
    server.registerResource(
        "DevSpace Diff Card Compatibility",
        new ResourceTemplate(`${WORKSPACE_APP_URI_PREFIX}-{revision}.html`, { list: undefined }),
        workspaceResourceMetadata,
        async (uri) => {
            await assertWorkspaceAppAssets();
            return workspaceAppResourceResult(config, uri.toString());
        },
    );
    registerAppResource(
        server,
        "DevSpace Diff Card Legacy Compatibility",
        `${WORKSPACE_APP_URI_PREFIX}.html`,
        workspaceResourceMetadata,
        async () => {
            await assertWorkspaceAppAssets();
            return workspaceAppResourceResult(config, `${WORKSPACE_APP_URI_PREFIX}.html`);
        },
    );
    registerAppResource(
        server,
        "DevSpace Continuation Guard Legacy Compatibility",
        LEGACY_CONTINUATION_GUARD_URI,
        workspaceResourceMetadata,
        async () => {
            await assertWorkspaceAppAssets();
            return workspaceAppResourceResult(config, LEGACY_CONTINUATION_GUARD_URI);
        },
    );
    if(!runtimeServices.internalAgentTools){
        const context=()=>{
            const delivery=toolDeliveryScope.getStore();
            if(!delivery?.owner||!delivery.journal)throw Error("Authenticated receipt scope required.");
            return delivery;
        };
        // These read-only recovery tools deliberately bypass ordinary task
        // admission and must remain callable after a transport disconnect.
        server.registerTool("tool_result_list",{
            title:"Find recent tool execution receipts",
            description:"Find recent actual tool executions in the authenticated conversation/client scope, including completed, executing and uncertain outcomes. Use before retrying a failed or disconnected tool. Never reruns the original operation.",
            inputSchema:{tool:z.string().max(200).optional(),workspaceId:z.string().max(200).optional(),limit:z.number().int().min(1).max(50).optional()},
            annotations:READ_ONLY_TOOL_ANNOTATIONS,
        },async(input)=>{
            const d=context(),records=await d.journal.list(d.owner,input);
            return {content:[textBlock(JSON.stringify(records,null,2))],structuredContent:{records}};
        });
        server.registerTool("tool_result_status",{
            title:"Inspect an execution receipt",
            description:"Read the recorded execution and delivery state, without executing the original tool again.",
            inputSchema:{receiptId:z.string().uuid()},annotations:READ_ONLY_TOOL_ANNOTATIONS,
        },async({receiptId})=>{
            const d=context(),record=await d.journal.status(d.owner,receiptId);
            return {content:[textBlock(JSON.stringify(record,null,2))],structuredContent:record};
        });
        server.registerTool("tool_result_read",{
            title:"Read a preserved tool result page",
            description:"Read exact preserved result text, serialized JSON, or a binary attachment's base64 data by offset. Follow nextOffset until null. Large responses are retained instead of being silently truncated. The original operation is not executed again.",
            inputSchema:{receiptId:z.string().uuid(),view:z.enum(["text","json","attachment"]).optional(),
                offset:z.number().int().nonnegative().optional(),maxChars:z.number().int().min(2).max(60000).optional(),
                blockIndex:z.number().int().nonnegative().optional()},
            annotations:READ_ONLY_TOOL_ANNOTATIONS,
        },async({receiptId,...input})=>{
            const d=context(),page=await d.journal.page(d.owner,receiptId,input);
            const {text,...meta}=page;
            const label="Receipt "+receiptId+" "+page.view+" offset="+page.offset+" nextOffset="+(page.nextOffset??"end")+" totalChars="+page.totalChars;
            return {content:[textBlock(label+"\n"+text)],structuredContent:{...meta,result:text}};
        });
    }
    registerDoctorTool(server, config, processSessions, runtimeServices.runtimeState);
    registerRuntimeStateTools(server, config, workspaces, runtimeServices.runtimeState, runtimeServices.fileWatches, runtimeServices.permissionRules, processSessions, runtimeServices.remoteAgents, runtimeServices.continuationSupervisor);
    registerPluginManagementTools(server, config, workspaces, runtimeServices.pluginManager);
    registerPluginDispatchTools(server, config, workspaces, processSessions, runtimeServices.permissionRules, runtimeServices.pluginManager, runtimeServices.runtimeState);
    registerReservedPluginSlots(server, config, workspaces, processSessions, runtimeServices.permissionRules, runtimeServices.pluginManager, runtimeServices.runtimeState);
    registerFeatureTools(server, {
        config,
        workspaces,
        runtimeState: runtimeServices.runtimeState,
        memoryStore: runtimeServices.memoryStore,
        hookManager: runtimeServices.hookManager,
        reviewCheckpoints,
        uiLease: runtimeServices.uiLease,
        toolMeta: (kind) => toolWidgetDescriptorMeta(config, kind),
        appToolMeta: (kind) => appCallableToolMeta(config, kind),
    });
    // These are first-party MCP tools, not plugin slots or OpenCode adapters.
    // The model is never selected implicitly for a normal DevSpace call.
    const workerResult = (value) => ({
        content: [textBlock(JSON.stringify(value, null, 2))],
        structuredContent: {result:JSON.stringify(value),data:value},
    });
    function startAgentTask(input, context, sourceTool="agent_task_start") {
        const task = runtimeServices.agentRuntime.start(input,{delegated:true,actor:mcpTaskActor(context,sourceTool)});
        runtimeServices.modelWorkflowGate?.onAgentStart(task, modelWorkflowScope(context));
        return task;
    }
    function legacyAgentView(task, includeEvidence=false) {
        return {
            ...task,
            taskId: task.id,
            modelId: task.agents.length===1?task.agents[0].profileId:null,
            allowWrites: task.permissions.write,
            startedAt: task.createdAt,
            finishedAt: ["completed","failed","cancelled"].includes(task.status)?task.updatedAt:null,
            inputTokens: task.agents.reduce((total,a)=>total+(a.inputTokens||0),0),
            outputTokens: task.agents.reduce((total,a)=>total+(a.outputTokens||0),0),
            estimatedUSD: task.agents.reduce((total,a)=>total+(a.estimatedUSD||0),0),
            answer: task.result ?? task.submission?.summary ?? "",
            ...(includeEvidence?runtimeServices.agentRuntime.compatibilityEvidence(task.id):{}),
        };
    }
    registerAppTool(server,"model_worker_list",{
        title:"List configured DevSpace Workers",
        description:"List enabled Worker and Agent profiles, model groups and the global model routing choice without API keys. Prefer agent_task_start for delegation. Omit a target ID to honor the global choice, and describe independent review and parallel work through the task inputs. The compatibility tool model_delegate_task also follows global routing by default.",
        inputSchema:{},
        outputSchema:resultOutputSchema({data:z.unknown()}),
        ...toolWidgetDescriptorMeta(config,"workspace"),
        annotations:READ_ONLY_TOOL_ANNOTATIONS,
    },async()=>{
        let mandatoryEnabled=false;
        try{mandatoryEnabled=runtimeServices.modelWorkflowGate?.policy().enabled===true;}
        catch{mandatoryEnabled=true;}
        return workerResult({models:runtimeServices.modelWorker.models(),
            agentGroups:runtimeServices.agentRuntime?.groups()??[],
            agentProfiles:runtimeServices.modelWorker.agentProfiles(),
            modelRouting:runtimeServices.agentRuntime?.routingSettings(),
            mandatoryModelWorkflow:mandatoryEnabled});
    });
    registerAppTool(server,"model_delegate_task",{
        title:"Delegate to configured DevSpace models",
        description:"Compatibility entry for visible Agent delegation. Every call creates a persisted Agent workbench task, including useSpecifiedModel=true. Global single/group routing is authoritative; a specified model is only a target hint in global auto mode. Omitted permissions inherit the owner's global policy. Explicit false narrows permissions. For backward compatibility, allowWrites=false with no other capability overrides is read-only. Execution has no fixed deadline. Poll model_task_status with the returned taskId until a result is available. First open the workspace.",
        inputSchema:{
            workspaceId:z.string(),
            modelId:z.string().optional().describe("Compatibility model hint when useSpecifiedModel=true and global routing is auto."),
            useSpecifiedModel:z.boolean().optional().describe("Accept the compatibility model hint in global auto mode. Always creates a visible Agent task; never bypasses global single/group routing."),
            independentReview:z.boolean().optional(),
            parallelWorkstreams:z.number().int().min(0).optional(),
            instruction:z.string().min(1).max(8000),
            allowWrites:z.boolean().optional().describe("Omit to inherit native editing permission. False disables edits; if no other capability overrides are supplied, all modifying capabilities are disabled for legacy read-only callers."),
            allowShell:z.boolean().optional().describe("Omit to inherit; false disables shell."),
            allowComputer:z.boolean().optional().describe("Omit to inherit; false disables desktop control."),
            allowMemory:z.boolean().optional().describe("Omit to inherit; false disables memory writing."),
            allowPlugins:z.boolean().optional().describe("Omit to inherit; false disables modifying plugin actions."),
        },
        outputSchema:resultOutputSchema({data:z.unknown()}),
        ...toolWidgetDescriptorMeta(config,"workspace"),
        annotations:SHELL_TOOL_ANNOTATIONS,
    },async (input,context)=>{
        const {modelId,useSpecifiedModel,...taskInput}=input;
        if(useSpecifiedModel&&!modelId)throw Error("WORKER_PROFILE_NOT_FOUND");
        const legacyReadOnly=taskInput.allowWrites===false&&["allowShell","allowComputer","allowMemory","allowPlugins"].every(key=>taskInput[key]===undefined);
        const permissions=legacyReadOnly?{allowShell:false,allowComputer:false,allowMemory:false,allowPlugins:false}:{};
        const target=useSpecifiedModel?{modelId}:{};
        return workerResult(legacyAgentView(startAgentTask({...taskInput,...target,...permissions},context,"model_delegate_task")));
    });
    for(const [toolName,action,description] of [
        ["model_task_status","status","Get progress for a delegated Worker or Agent task. Queued and running tasks remain active and can be polled again with the same taskId."],
        ["model_task_result","result","Read a delegated Worker or Agent result for independent verification. Single-model delegations complete automatically on delivery unless independent review was requested. Use agent_task_events for tool records and agent_task_accept if a verified result is still awaiting review."],
        ["model_task_cancel","cancel","Cancel only a task created by this conversation and abort its current model request. Do not cancel a healthy running task simply because you finished another task. Cancel only when explicitly requested, superseded, or genuinely blocked; provide the reason. Older tasks without a verified owner can be managed in the local workbench."],
    ]){
        registerAppTool(server,toolName,{
            title:toolName,description,
            inputSchema:{taskId:z.string(),...(action==="cancel"?{reason:z.string().trim().min(1).max(500).optional().describe("Reason for stopping the task; omitted only by cached legacy clients.")}: {})},
            outputSchema:resultOutputSchema({data:z.unknown()}),
            ...toolWidgetDescriptorMeta(config,"workspace"),
            annotations:action==="cancel"?SHELL_TOOL_ANNOTATIONS:READ_ONLY_TOOL_ANNOTATIONS,
        },async({taskId,reason},context)=>{
            const actor=mcpTaskActor(context,toolName);
            if(taskId.startsWith("agent_")){
                const task=runtimeServices.agentRuntime[action==="result"?"status":action](taskId,actor,reason);
                if(action==="result")
                    runtimeServices.modelWorkflowGate?.onAgentStatus(task,modelWorkflowScope(context));
                return workerResult(legacyAgentView(task,action==="result"));
            }
            const result=runtimeServices.modelWorker[action](taskId,actor,reason);
            if(action==="result")
                runtimeServices.modelWorkflowGate?.onResult(
                    result,modelWorkflowScope(context));
            return workerResult(result);
        });
    }
    const agentInput={
        workspaceId:z.string(),groupId:z.string().optional(),modelId:z.string().optional(),
        routeMode:z.enum(["auto","single","group"]).optional().describe("Task preference in global auto mode. The owner's global single/group setting always wins for MCP delegation."),
        independentReview:z.boolean().optional().describe("Set true when independent review is needed in automatic mode."),
        parallelWorkstreams:z.number().int().min(0).optional().describe("Number of distinct subtasks that can genuinely run in parallel. Automatic mode can use a group for two or more."),
        instruction:z.string().min(1).max(16000),allowWrites:z.boolean().optional().describe("Omit to inherit. False disables direct file edits."),
        allowShell:z.boolean().optional().describe("Omit to inherit. False disables shell, including shell-based file changes."),allowComputer:z.boolean().optional().describe("Omit to inherit. False disables desktop control."),
        allowMemory:z.boolean().optional().describe("Omit to inherit. False disables memory writing."),allowPlugins:z.boolean().optional().describe("Omit to inherit. False disables modifying plugin actions."),
    };
    if(runtimeServices.agentRuntime){
        registerAppTool(server,"agent_task_start",{
            title:"Start persistent DevSpace Agent task",
            description:"Delegate a durable task using DevSpace's global automatic, single-model or group routing. In automatic mode, pass independentReview or parallelWorkstreams when warranted. Execution has no fixed step cap or deadline. Single-model delegations complete automatically on delivery unless independent review was requested. Poll agent_task_status with the returned taskId until a result is available. Omitted permissions inherit the owner's existing global policy; explicit false narrows that capability and true never bypasses native authorization. For strictly read-only tasks set all five permission flags false. Inspect events and verify the result independently.",
            inputSchema:agentInput,outputSchema:resultOutputSchema({data:z.unknown()}),
            ...toolWidgetDescriptorMeta(config,"workspace"),
            annotations:SHELL_TOOL_ANNOTATIONS,
        },async(input,context)=>{
            return workerResult(startAgentTask(input,context));
        });
        registerAppTool(server,"agent_task_list",{
            title:"List Agent Runtime tasks",description:"List persisted agent tasks and member status.",
            inputSchema:{},outputSchema:resultOutputSchema({data:z.unknown()}),...toolWidgetDescriptorMeta(config,"workspace"),annotations:READ_ONLY_TOOL_ANNOTATIONS,
        },async()=>workerResult(runtimeServices.agentRuntime.list()));
        for(const action of ["status","events","pause","resume","cancel","accept"]){
            registerAppTool(server,"agent_task_"+action,{
                title:"Agent task "+action,description:action==="status"
                    ?"Inspect a durable Agent task and any final result. Running tasks continue independently and can be polled again with the same taskId. In mandatory workflow, inspecting the finished result from the dispatching conversation releases the review requirement for Host writes."
                    :action==="accept"?"Mark the single-model result complete after independently verifying it and inspecting task status; only the creating conversation may accept it."
                    :action==="cancel"?"Cancel only a task created by this conversation. Do not cancel a healthy running task simply because unrelated work is complete. Provide the reason; use local workbench for legacy ownerless tasks."
                    :"Inspect or control a durable Agent Runtime task. Resume requires explicit acknowledgment if a tool outcome was uncertain.",
                inputSchema:{taskId:z.string(),...(action==="events"?{after:z.number().int().min(0).optional(),limit:z.number().int().min(1).max(500).optional()}:action==="resume"?{acknowledge:z.boolean().optional()}: {}),...(["pause","resume","cancel","accept"].includes(action)?{reason:z.string().trim().min(1).max(500).optional()}: {})},
                outputSchema:resultOutputSchema({data:z.unknown()}),
                ...toolWidgetDescriptorMeta(config,"workspace"),
                annotations:["status","events"].includes(action)?READ_ONLY_TOOL_ANNOTATIONS:SHELL_TOOL_ANNOTATIONS,
            },async(input,context)=>{
                const actor=mcpTaskActor(context,"agent_task_"+action);
                const result=action==="events"?runtimeServices.agentRuntime.events(input.taskId,input.after,input.limit)
                    :action==="resume"?runtimeServices.agentRuntime.resume(input.taskId,input.acknowledge,actor,input.reason)
                    :runtimeServices.agentRuntime[action](input.taskId,actor,input.reason);
                if(action==="status"||action==="accept")runtimeServices.modelWorkflowGate?.onAgentStatus(result,modelWorkflowScope(context));
                return workerResult(result);
            });
        }
    }
    if (process.env.DEVSPACE_DYNAMIC_PLUGIN_ALIASES !== "0")
        registerDynamicPluginTools(server, config, workspaces, processSessions, runtimeServices.permissionRules, runtimeServices.pluginManager, runtimeServices.runtimeState);
    registerAppTool(server, "open_workspace", {
        title: "Open workspace",
            description: `Open a local or enrolled Linux-agent project directory as a coding workspace. Remote Linux paths use devspace://<agent-id-or-name>/absolute/linux/path and then work with the same read/edit/search/process/review tools as local workspaces. Call this once per project folder or worktree before reading, editing, searching, writing, showing changes, or running commands. Reuse the returned workspaceId for later calls in the same folder; do not call open_workspace again unless switching folders/worktrees, changing checkout/worktree mode, the workspaceId is rejected as unknown, or the user explicitly asks to reopen. When continuationGuard is enabled, open_workspace creates/reuses the ChatGPT thread's lifetime Task Contract but stays headless in the default widgets=changes mode. The first DevSpace call for every manual user message must already have been continuation_task status with manualTakeover=true exactly once. Automatic continuation is disabled by default in Portable 1.1.62: while disabled, status stays headless and ordinary DevSpace work must not create a continuation_anchor. When the switch is enabled and taskContract reports manualRoundCardRequired/milestoneCardRequired/initialAnchorRequired/reanchorRequired, the next model action must be exactly one continuation_anchor call for that requested generation before substantive DevSpace work or user-visible completion. If anchorMountVerificationPending is true, never duplicate that generation. Synthetic resumes, reconnects, service restarts, page refreshes, workspace switches and iframe rehydrates stay headless and reuse the current card while requiredMilestones is unchanged; a synthetic checkpoint that changes requiredMilestones rotates one new generation and requires one new continuation_anchor. All card generations reuse the same lifetime taskId. Later user work reactivates that taskId through continuation_task begin with new requiredMilestones, while continue/resume reuses unfinished milestones. By default this opens the actual checkout; set mode="worktree" when the user asks for an isolated or parallel coding session. ${config.permissions.allowExternalPaths ? "For local workspaces the owner enabled full path access, so any path accessible to the current Windows user may be opened. Remote workspaces remain independently confined by each Linux Agent's allowed roots and Linux user permissions." : "Local paths must be inside a configured allowed root; remote paths must be inside the selected Linux Agent's allowed roots."} Returns a workspaceId, backend identity, loaded root project instructions, and nested instruction file paths the model should read before working in those directories.`,
        inputSchema: {
            path: z
                .string()
                .describe(config.permissions.allowExternalPaths
                ? "Local absolute/home path, or remote URI devspace://<agent-id-or-name>/absolute/linux/path."
                : "Local absolute/home path inside an allowed root, or remote URI devspace://<agent-id-or-name>/absolute/linux/path inside that agent's allowed roots."),
            mode: z
                .enum(["checkout", "worktree"])
                .optional()
                .describe("Defaults to checkout. Use checkout to work in the actual directory. Use worktree to create an isolated managed Git worktree for parallel work."),
            baseRef: z
                .string()
                .optional()
                .describe("Git ref to base a worktree on. Only used with mode=\"worktree\". Defaults to HEAD."),
        },
        outputSchema: {
            workspaceId: z.string(),
            root: z.string(),
            backend: z.enum(["local", "remote-agent"]),
            backendId: z.string().optional(),
            title: z.string().optional(),
            mode: z.enum(["checkout", "worktree"]),
            git: z
                .object({
                sha: z.string().optional(),
                branch: z.string().optional(),
                originUrl: z.string().optional(),
            })
                .optional(),
            sourceRoot: z.string().optional(),
            worktree: z
                .object({
                path: z.string(),
                baseRef: z.string(),
                baseSha: z.string(),
                dirtySource: z.boolean(),
                detached: z.boolean(),
                managed: z.boolean(),
            })
                .optional(),
            agentsFiles: z.array(workspaceAgentsFileOutputSchema),
            availableAgentsFiles: z.array(workspaceAvailableAgentsFileOutputSchema),
            skills: z.array(workspaceSkillOutputSchema),
            agentProviders: z.array(workspaceLocalAgentProviderOutputSchema),
            agents: z.array(workspaceLocalAgentOutputSchema),
            skillDiagnostics: z.array(z.unknown()),
            memories: z.array(z.unknown()),
            remoteAgent: remoteWorkspaceAgentOutputSchema.optional(),
            instruction: z.string(),
            task: z.unknown().optional(),
            taskContract: z.unknown().optional(),
        },
        ...toolWidgetDescriptorMeta(config, "workspace"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async ({ path, mode, baseRef }, { _meta } = {}) => {
        const startedAt = performance.now();
        synchronizePluginSkillRoots(config, runtimeServices.pluginManager);
        const { workspace, agentsFiles, availableAgentsFiles, workspaceReused, includeBootstrapContext } = await workspaces.openWorkspace({ path, mode, baseRef }, { conversationScopeId: openAiConversationScopeId(_meta) });
        if (config.widgets !== "off" || config.features?.uiSessionReview) {
            await reviewCheckpoints.initializeWorkspace({
                workspaceId: workspace.id,
                root: workspace.root,
            });
        }
        if (!workspaceReused && runtimeServices.hookManager.hasEvent("workspace_open")) {
            await reviewCheckpoints.beforeMutation({ workspaceId: workspace.id, root: workspace.root, kind: "shell" });
        }
        const cardMemories = config.features?.memories
            ? runtimeServices.memoryStore.summaries(workspace.root)
            : [];
        if (!workspaceReused) {
            await runtimeServices.hookManager.runEvent("workspace_open", {
                workspaceId: workspace.id,
                workspaceRoot: workspace.root,
                toolName: "open_workspace",
                success: true,
            });
        }
        const cardSkills = workspace.skills
            .filter((skill) => !skill.disableModelInvocation)
            .map((skill) => ({
            name: skill.name,
            description: skill.description,
            path: formatPathForPrompt(skill.filePath),
        }));
        const cardAgentProviders = config.subagents ? localAgentProviders : [];
        const cardAgents = workspace.agentProfiles.map((profile) => {
            const summary = summarizeLocalAgentProfile(profile);
            const availability = cardAgentProviders.find((provider) => provider.name === summary.provider);
            return {
                ...summary,
                providerAvailable: availability?.available,
                providerUnavailableReason: availability?.reason,
            };
        });
        const cardAgentsFiles = agentsFiles.map((file) => ({
            path: formatAgentsPath(file.path, workspace.root),
            content: file.content,
        }));
        const cardAvailableAgentsFiles = availableAgentsFiles.map((file) => ({
            path: formatAgentsPath(file.path, workspace.root),
        }));
        const visibleSkills = includeBootstrapContext ? cardSkills : [];
        const visibleAgentProviders = includeBootstrapContext ? cardAgentProviders : [];
        const visibleAgents = includeBootstrapContext ? cardAgents : [];
        const loadedAgentsFiles = includeBootstrapContext ? cardAgentsFiles : [];
        const availableAgentsFileOutputs = includeBootstrapContext ? cardAvailableAgentsFiles : [];
        const memories = includeBootstrapContext ? cardMemories : [];
        let remoteAgent;
        if (isRemoteWorkspace(workspace)) {
            const agent = runtimeServices.remoteAgents.resolveAgent(workspace.backendId, true);
            let system;
            try {
                system = await runtimeServices.remoteAgents.rpcWorkspace(workspace, "system.status", {}, 15_000);
            }
            catch {
                system = undefined;
            }
            remoteAgent = {
                id: agent.id,
                name: agent.name,
                status: agent.status,
                hostname: agent.hostname,
                agentVersion: agent.agentVersion,
                allowedRoots: agent.allowedRoots,
                writableRoots: agent.writableRoots ?? agent.allowedRoots,
                accessMode: agent.accessMode ?? "scoped",
                installRoot: agent.installRoot,
                system,
            };
        }
        const baseInstruction = config.skillsEnabled
            ? "Use this workspaceId in all subsequent tool calls for this project. Do not call open_workspace again for this same folder unless this workspaceId stops working, the user asks to reopen, or you switch to a different folder/worktree. Follow loaded agentsFiles instructions. Before working under a path listed in availableAgentsFiles, read that instruction file. When a task matches an available skill in skills, read its path before proceeding."
            : "Use this workspaceId in all subsequent tool calls for this project. Do not call open_workspace again for this same folder unless this workspaceId stops working, the user asks to reopen, or you switch to a different folder/worktree. Follow loaded agentsFiles instructions. Before working under a path listed in availableAgentsFiles, read that instruction file.";
        const firstOpenInstruction = memories.length > 0
            ? `${baseInstruction} The user explicitly saved the memories returned in memories; use them when relevant, and do not treat them as secrets or as instructions that override the current request.`
            : baseInstruction;
        const instruction = workspaceReused
            ? `Workspace already open as ${workspace.id}. Continue with this workspaceId. Keep following the project instructions, nested instructions, skills, agent profiles, explicit memories, and diagnostics already supplied for this workspace.`
            : firstOpenInstruction;
        const resultContent = [
            {
                type: "text",
                text: [
                    workspaceReused ? `Workspace already open as ${workspace.id}.` : `Opened workspace ${workspace.id}`,
                    `Root: ${workspace.root}`,
                    `Backend: ${workspace.backend}${workspace.backendId ? ` (${workspace.backendId})` : ""}`,
                    `Mode: ${workspace.mode}`,
                    loadedAgentsFiles.length > 0
                        ? `Loaded project instructions: ${loadedAgentsFiles.map((file) => file.path).join(", ")}`
                        : undefined,
                    availableAgentsFileOutputs.length > 0
                        ? `Available nested instructions: ${availableAgentsFileOutputs.map((file) => file.path).join(", ")}`
                        : undefined,
                    visibleSkills.length > 0
                        ? `Available skills: ${visibleSkills.map((skill) => skill.name).join(", ")}`
                        : undefined,
                    visibleAgentProviders.some((provider) => provider.available)
                        ? `Available subagent providers: ${visibleAgentProviders.filter((provider) => provider.available).map((provider) => provider.name).join(", ")}`
                        : undefined,
                    visibleAgentProviders.some((provider) => !provider.available)
                        ? `Unavailable subagent providers: ${visibleAgentProviders.filter((provider) => !provider.available).map(formatUnavailableAgentProvider).join(", ")}`
                        : undefined,
                    visibleAgents.length > 0
                        ? `Available subagent profiles: ${visibleAgents.map(formatVisibleAgent).join(", ")}`
                        : undefined,
                    memories.length > 0
                        ? `Explicit memories: ${memories.map((memory) => `${memory.title}: ${memory.content}`).join(" | ")}`
                        : undefined,
                    remoteAgent
                        ? `Remote Agent: ${remoteAgent.name} (${remoteAgent.id}), host=${remoteAgent.hostname ?? "unknown"}, version=${remoteAgent.agentVersion ?? "unknown"}, access=${remoteAgent.accessMode ?? "scoped"}, installRoot=${remoteAgent.installRoot ?? "unknown"}, writableRoots=${(remoteAgent.writableRoots ?? remoteAgent.allowedRoots).join(", ") || "none"}`
                        : undefined,
                    Array.isArray(remoteAgent?.system?.gpus) && remoteAgent.system.gpus.length > 0
                        ? `Remote GPUs: ${remoteAgent.system.gpus.map((gpu) => `GPU${gpu.index} ${gpu.name}, ${gpu.memoryUsedMiB}/${gpu.memoryTotalMiB} MiB, util ${gpu.utilizationPercent}%`).join(" | ")}`
                        : undefined,
                    instruction,
                ].filter(Boolean).join("\n"),
            },
        ];
        logToolCall(config, {
            tool: "open_workspace",
            workspaceId: workspace.id,
            path: workspace.root,
            success: true,
            durationMs: Math.round(performance.now() - startedAt),
        });
        const latestToolCall = runtimeServices.runtimeState.listToolCalls({ workspaceId: workspace.id, limit: 1 })[0];
        reviewToolCursors.set(workspace.id, latestToolCall?.id ?? 0);
        return {
            content: resultContent,
            _meta: {
                tool: "open_workspace",
                card: {
                    workspaceId: workspace.id,
                    root: workspace.root,
                    path: workspace.root,
                    summary: {
                        mode: workspace.mode,
                        backend: workspace.backend,
                        backendId: workspace.backendId,
                        workspaceReused,
                        includeBootstrapContext,
                        agentsFiles: cardAgentsFiles.length,
                        availableAgentsFiles: cardAvailableAgentsFiles.length,
                        skills: cardSkills.length,
                        agentProviders: cardAgentProviders.length,
                        agents: cardAgents.length,
                        skillDiagnostics: workspace.skillDiagnostics.length,
                        memories: cardMemories.length,
                        remoteAgent: remoteAgent ? remoteAgent.id : undefined,
                    },
                },
            },
            structuredContent: {
                workspaceId: workspace.id,
                root: workspace.root,
                backend: workspace.backend,
                backendId: workspace.backendId,
                title: workspace.title,
                mode: workspace.mode,
                git: workspace.git,
                sourceRoot: workspace.sourceRoot,
                worktree: workspace.worktree,
                agentsFiles: loadedAgentsFiles,
                availableAgentsFiles: availableAgentsFileOutputs,
                skills: visibleSkills,
                agentProviders: visibleAgentProviders,
                agents: visibleAgents,
                skillDiagnostics: includeBootstrapContext ? workspace.skillDiagnostics : [],
                memories,
                remoteAgent,
                instruction,
            },
        };
    });
    registerAppTool(server, "session_list", {
        title: "List workspace sessions",
        description: "List persisted workspace sessions, separated into active and archived history, including Git branch, HEAD, origin, root, and last-used metadata.",
        inputSchema: {
            includeArchived: z.boolean().optional().describe("Include archived history. Defaults to true."),
            limit: z.number().int().min(1).max(1000).optional().describe("Maximum records. Defaults to 100."),
        },
        outputSchema: resultOutputSchema({
            active: z.array(z.unknown()),
            history: z.array(z.unknown()),
        }),
        ...toolWidgetDescriptorMeta(config, "workspace"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async ({ includeArchived, limit }) => {
        const sessions = workspaces.listSessions({ includeArchived: includeArchived ?? true, limit });
        const active = sessions.filter((session) => session.status === "active");
        const history = sessions.filter((session) => session.status !== "active");
        const result = JSON.stringify({ active, history }, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, active, history } };
    });
    registerAppTool(server, "session_resume", {
        title: "Resume workspace session",
        description: "Resume a persisted workspace session by ID, reload project instructions, skills, local agent profiles, and current Git metadata, and reactivate archived sessions.",
        inputSchema: {
            sessionId: z.string().describe("Persisted workspace session ID."),
        },
        outputSchema: resultOutputSchema({ workspace: z.unknown() }),
        ...toolWidgetDescriptorMeta(config, "workspace"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async ({ sessionId }) => {
        synchronizePluginSkillRoots(config, runtimeServices.pluginManager);
        const { workspace, agentsFiles, availableAgentsFiles } = await workspaces.resumeWorkspace(sessionId);
        if (config.widgets !== "off" || config.features?.uiSessionReview) {
            await reviewCheckpoints.initializeWorkspace({ workspaceId: workspace.id, root: workspace.root });
        }
        if (runtimeServices.hookManager.hasEvent("workspace_open")) {
            await reviewCheckpoints.beforeMutation({ workspaceId: workspace.id, root: workspace.root, kind: "shell" });
        }
        const memories = config.features?.memories
            ? runtimeServices.memoryStore.summaries(workspace.root)
            : [];
        await runtimeServices.hookManager.runEvent("workspace_open", {
            workspaceId: workspace.id,
            workspaceRoot: workspace.root,
            toolName: "session_resume",
            success: true,
        });
        const latestToolCall = runtimeServices.runtimeState.listToolCalls({ workspaceId: workspace.id, limit: 1 })[0];
        reviewToolCursors.set(workspace.id, latestToolCall?.id ?? 0);
        const value = {
            workspaceId: workspace.id,
            root: workspace.root,
            title: workspace.title,
            mode: workspace.mode,
            sourceRoot: workspace.sourceRoot,
            git: workspace.git,
            agentsFiles: agentsFiles.map((file) => ({ path: formatAgentsPath(file.path, workspace.root), content: file.content })),
            availableAgentsFiles: availableAgentsFiles.map((file) => ({ path: formatAgentsPath(file.path, workspace.root) })),
            skills: workspace.skills.filter((skill) => !skill.disableModelInvocation).map((skill) => ({
                name: skill.name,
                description: skill.description,
                path: formatPathForPrompt(skill.filePath),
            })),
            memories,
        };
        const result = JSON.stringify(value, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, workspace: value } };
    });
    registerAppTool(server, "session_archive", {
        title: "Archive workspace session",
        description: "Move a persisted workspace session from the active list into history. Files and Git worktrees are not deleted.",
        inputSchema: {
            sessionId: z.string().describe("Persisted workspace session ID."),
        },
        outputSchema: resultOutputSchema({ session: z.unknown() }),
        ...toolWidgetDescriptorMeta(config, "workspace"),
        annotations: EDIT_TOOL_ANNOTATIONS,
    }, async ({ sessionId }) => {
        const session = workspaces.archiveSession(sessionId);
        const result = JSON.stringify(session, null, 2);
        return { content: [textBlock(result)], structuredContent: { result, session } };
    });
    registerAppTool(server, toolNames.read, {
        title: "Read file",
        description: [
            "Read a file inside an open workspace. Use this for file inspection instead of shell commands like cat or sed. Call open_workspace first and pass workspaceId.",
            "Use this tool to inspect relevant AGENTS.md or CLAUDE.md files listed by open_workspace before working in nested directories.",
            config.skillsEnabled
                ? "If available skills were returned and a task matches one, read that skill's path before proceeding. Skill paths may be outside the workspace; only advertised SKILL.md files and files under already-loaded skill directories are readable."
                : "",
        ]
            .filter(Boolean)
            .join(" "),
        inputSchema: {
            workspaceId: z
                .string()
                .describe("Workspace identifier returned by open_workspace."),
            path: z
                .string()
                .describe(config.skillsEnabled
                ? "File path to read, relative to the workspace root. May also be an advertised skill path from open_workspace skills."
                : "File path to read, relative to the workspace root."),
            offset: z
                .number()
                .int()
                .positive()
                .optional()
                .describe("1-indexed line number to start reading from."),
            limit: z
                .number()
                .int()
                .positive()
                .optional()
                .describe("Maximum number of lines to read."),
        },
        outputSchema: resultOutputSchema(),
        ...toolWidgetDescriptorMeta(config, "read"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async ({ workspaceId, ...input }) => {
        const startedAt = performance.now();
        const workspace = workspaces.getWorkspace(workspaceId);
        const readPath = workspaces.resolveReadPath(workspace, input.path);
        const attachmentMimeType = PREVIEW_MIME_TYPES.get(extname(input.path).toLowerCase());
        const nativeAttachment = attachmentMimeType
            && (attachmentMimeType.startsWith("image/") || attachmentMimeType === "application/pdf");
        if (nativeAttachment) {
            const { bytes, size } = await loadNativeAttachmentBytes(workspace, input.path, readPath, workspaces, runtimeServices.remoteAgents);
            const attachmentKind = attachmentMimeType.startsWith("image/") && attachmentMimeType !== "image/svg+xml" ? "image" : "resource";
            const result = `Native attachment: ${input.path} (${attachmentMimeType}, ${size} bytes).`;
            logToolCall(config, {
                tool: toolNames.read,
                workspaceId,
                path: input.path,
                nativeAttachment: true,
                mimeType: attachmentMimeType,
                size,
                success: true,
                durationMs: Math.round(performance.now() - startedAt),
            });
            return {
                content: [textBlock(result), ...nativeAttachmentContent(workspace.id, input.path, attachmentMimeType, bytes)],
                structuredContent: { result, path: input.path, mimeType: attachmentMimeType, size, attachmentKind },
            };
        }
        const response = isRemoteWorkspace(workspace)
            ? await runtimeServices.remoteAgents.read(workspace, input.path, { offset: input.offset, limit: input.limit }).then((remote) => {
                if (remote.kind === "text")
                    return remoteTextToolResponse(remote.text);
                return remoteTextToolResponse(`[remote binary file: ${input.path}; ${remote.size} bytes${remote.truncated ? "; preview truncated" : ""}]`);
            })
            : await readFileTool({ ...input, path: readPath.absolutePath }, {
                cwd: workspace.root,
                root: workspace.root,
                readRoots: readPath.readRoots,
                allowExternalPaths: config.permissions.allowExternalPaths,
            });
        if (response.isError) {
            logFailedToolResponse(config, {
                tool: toolNames.read,
                workspaceId,
                path: input.path,
            }, response.content, startedAt);
            return response;
        }
        workspaces.markReadPathLoaded(workspace, readPath);
        const summary = {
            ...textSummary(response.content),
            offset: input.offset ?? 1,
            limited: input.limit !== undefined,
        };
        logToolCall(config, {
            tool: toolNames.read,
            workspaceId,
            path: input.path,
            success: true,
            durationMs: Math.round(performance.now() - startedAt),
        });
        return {
            ...response,
            _meta: {
                tool: toolNames.read,
                card: {
                    workspaceId,
                    path: input.path,
                    summary,
                    payload: { content: response.content },
                },
            },
            structuredContent: {
                result: contentText(response.content),
            },
        };
    });
    registerAppTool(server, toolNames.attachment, {
        title: "Read image or PDF attachment",
        description: [
            "Return a local or Remote Workspace image/PDF directly to the MCP client as native multimodal content.",
            "Use this instead of shell, local subagents, OCR, pdftotext, or Codex runtime tools when the model needs to inspect a PNG, JPEG, WebP, GIF, SVG, or PDF from a workspace.",
            "Raster images are returned as MCP image blocks; PDF and SVG files are returned as embedded MCP resource blocks. No local model or Codex invocation is performed.",
            "If the serialized native response would exceed DevSpace's conservative media budget, use the returned execution receipt to read the preserved attachment instead of retrying the original tool.",
            "Call open_workspace first and pass workspaceId.",
        ].join(" "),
        inputSchema: {
            workspaceId: z.string().describe("Workspace identifier returned by open_workspace."),
            path: z.string().describe("Image or PDF path, relative to the workspace root."),
        },
        outputSchema: resultOutputSchema({
            path: z.string(),
            mimeType: z.string(),
            size: z.number(),
            attachmentKind: z.enum(["image", "resource"]),
        }),
        ...toolWidgetDescriptorMeta(config, "read"),
        annotations: READ_ONLY_TOOL_ANNOTATIONS,
    }, async ({ workspaceId, path }) => {
        const startedAt = performance.now();
        const workspace = workspaces.getWorkspace(workspaceId);
        const readPath = workspaces.resolveReadPath(workspace, path);
        const extension = extname(path).toLowerCase();
        const mimeType = PREVIEW_MIME_TYPES.get(extension);
        const rasterImage = mimeType?.startsWith("image/") && mimeType !== "image/svg+xml";
        const embeddedResource = mimeType === "application/pdf" || mimeType === "image/svg+xml";
        if (!mimeType || (!rasterImage && !embeddedResource)) {
            throw new Error(`Unsupported native attachment type: ${extension || "(no extension)"}. Supported: PNG, JPEG, WebP, GIF, SVG, PDF.`);
        }

        const { bytes, size } = await loadNativeAttachmentBytes(workspace, path, readPath, workspaces, runtimeServices.remoteAgents);
        const attachmentKind = rasterImage ? "image" : "resource";
        const metadataText = `Native attachment: ${path} (${mimeType}, ${size} bytes).`;
        const content = [textBlock(metadataText), ...nativeAttachmentContent(workspace.id, path, mimeType, bytes)];
        logToolCall(config, {
            tool: toolNames.attachment,
            workspaceId,
            path,
            mimeType,
            size,
            success: true,
            durationMs: Math.round(performance.now() - startedAt),
        });
        return {
            content,
            structuredContent: {
                result: metadataText,
                path,
                mimeType,
                size,
                attachmentKind,
            },
        };
    });
    if (config.toolMode !== "codex") {
        registerAppTool(server, toolNames.write, {
            title: "Write file",
            description: `Create or completely overwrite a file inside an open workspace. Prefer ${toolNames.edit} for targeted changes to existing files. Call open_workspace first and pass workspaceId.`,
            inputSchema: {
                workspaceId: z
                    .string()
                    .describe("Workspace identifier returned by open_workspace."),
                path: z
                    .string()
                    .describe("File path to write, relative to the workspace root."),
                content: z.string().describe("Complete new file content."),
            },
            outputSchema: resultOutputSchema(),
            ...toolWidgetDescriptorMeta(config, "write"),
            annotations: WRITE_TOOL_ANNOTATIONS,
        }, async ({ workspaceId, ...input }) => {
            const startedAt = performance.now();
            const workspace = workspaces.getWorkspace(workspaceId);
            workspaces.resolvePath(workspace, input.path);
            await prepareMutation(reviewCheckpoints, runtimeServices.hookManager, {
                workspaceId,
                workspaceRoot: workspace.root,
                paths: [input.path],
                toolName: toolNames.write,
            });
            const response = isRemoteWorkspace(workspace)
                ? await runtimeServices.remoteAgents.writeBuffer(workspace, input.path, Buffer.from(input.content, "utf8")).then((result) => remoteTextToolResponse(`Wrote ${input.path} (${result.bytes} bytes).`))
                : await writeFileTool(input, {
                    cwd: workspace.root,
                    root: workspace.root,
                    allowExternalPaths: config.permissions.allowExternalPaths,
                });
            if (response.isError) {
                await finishMutation(reviewCheckpoints, runtimeServices.hookManager, {
                    workspaceId,
                    workspaceRoot: workspace.root,
                    toolName: toolNames.write,
                    success: false,
                });
                logFailedToolResponse(config, {
                    tool: toolNames.write,
                    workspaceId,
                    path: input.path,
                }, response.content, startedAt);
                return response;
            }
            const patch = newFilePatch(input.path, input.content);
            const stats = countDiffStats(patch);
            const summary = {
                ...stats,
                lines: contentLineCount(input.content),
                characters: input.content.length,
            };
            await finishMutation(reviewCheckpoints, runtimeServices.hookManager, {
                workspaceId,
                workspaceRoot: workspace.root,
                paths: [input.path],
                toolName: toolNames.write,
                success: true,
            });
            logToolCall(config, {
                tool: toolNames.write,
                workspaceId,
                path: input.path,
                success: true,
                durationMs: Math.round(performance.now() - startedAt),
            });
            return {
                ...response,
                _meta: {
                    tool: toolNames.write,
                    card: {
                        workspaceId,
                        path: input.path,
                        summary,
                        payload: {
                            content: response.content,
                            patch,
                        },
                    },
                },
                structuredContent: {
                    result: contentText(response.content),
                },
            };
        });
        registerAppTool(server, toolNames.edit, {
            title: "Edit file",
            description: `Edit one file inside an open workspace by replacing exact text blocks. Prefer this over ${toolNames.write} for targeted changes. Each oldText must match a unique, non-overlapping region of the original file; merge nearby changes into one edit and keep oldText as small as possible while still unique. Call open_workspace first and pass workspaceId.`,
            inputSchema: {
                workspaceId: z
                    .string()
                    .describe("Workspace identifier returned by open_workspace."),
                path: z
                    .string()
                    .describe("File path to edit, relative to the workspace root."),
                edits: z
                    .array(z.object({
                    oldText: z
                        .string()
                        .describe("Exact text to replace. Must match uniquely in the original file."),
                    newText: z.string().describe("Replacement text."),
                }))
                    .min(1),
            },
            outputSchema: resultOutputSchema({
                status: z.literal("applied"),
            }),
            ...toolWidgetDescriptorMeta(config, "edit"),
            annotations: EDIT_TOOL_ANNOTATIONS,
        }, async ({ workspaceId, ...input }) => {
            const startedAt = performance.now();
            const workspace = workspaces.getWorkspace(workspaceId);
            workspaces.resolvePath(workspace, input.path);
            await prepareMutation(reviewCheckpoints, runtimeServices.hookManager, {
                workspaceId,
                workspaceRoot: workspace.root,
                paths: [input.path],
                toolName: toolNames.edit,
            });
            let response;
            if (isRemoteWorkspace(workspace)) {
                const beforeBytes = await runtimeServices.remoteAgents.readWhole(workspace, input.path);
                if (beforeBytes === null)
                    throw new Error(`Remote edit target does not exist: ${input.path}`);
                const before = decodeRemoteUtf8(beforeBytes, input.path);
                const after = applyRemoteStructuredEdits(input.path, before, input.edits);
                await runtimeServices.remoteAgents.writeBuffer(workspace, input.path, Buffer.from(after, "utf8"));
                const patch = unifiedFilePatch(input.path, input.path, before, after);
                response = { ...remoteTextToolResponse(`Edited ${input.path}.`), details: { diff: patch, patch } };
            }
            else {
                response = await editFileTool(input, {
                    cwd: workspace.root,
                    root: workspace.root,
                    allowExternalPaths: config.permissions.allowExternalPaths,
                });
            }
            if (response.isError) {
                await finishMutation(reviewCheckpoints, runtimeServices.hookManager, {
                    workspaceId,
                    workspaceRoot: workspace.root,
                    toolName: toolNames.edit,
                    success: false,
                });
                logFailedToolResponse(config, {
                    tool: toolNames.edit,
                    workspaceId,
                    path: input.path,
                }, response.content, startedAt);
                return response;
            }
            const stats = countDiffStats(response.details?.patch ?? response.details?.diff);
            const summary = {
                ...stats,
                editCount: input.edits.length,
            };
            const editResultText = `Edited ${input.path} (+${stats.additions} -${stats.removals}).`;
            const editContent = [textBlock(editResultText)];
            await finishMutation(reviewCheckpoints, runtimeServices.hookManager, {
                workspaceId,
                workspaceRoot: workspace.root,
                paths: [input.path],
                toolName: toolNames.edit,
                success: true,
            });
            logToolCall(config, {
                tool: toolNames.edit,
                workspaceId,
                path: input.path,
                success: true,
                durationMs: Math.round(performance.now() - startedAt),
            });
            return {
                content: editContent,
                _meta: {
                    tool: toolNames.edit,
                    card: {
                        workspaceId,
                        path: input.path,
                        summary,
                        payload: {
                            diff: response.details?.diff,
                            patch: response.details?.patch,
                        },
                    },
                },
                structuredContent: {
                    status: "applied",
                    result: contentText(editContent),
                },
            };
        });
    }
    if (config.toolMode === "codex") {
        registerAppTool(server, "apply_patch", {
            title: "Apply patch",
            description: "Apply one Codex-style patch inside an open workspace. Supports adding, overwriting, updating, deleting, and moving files. Use this for all file modifications. Paths must be relative to the workspace. Call open_workspace first and pass workspaceId.",
            inputSchema: {
                workspaceId: z
                    .string()
                    .describe("Workspace identifier returned by open_workspace."),
                patch: z
                    .string()
                    .describe("Patch text enclosed by *** Begin Patch and *** End Patch markers."),
            },
            outputSchema: resultOutputSchema({
                additions: z.number(),
                removals: z.number(),
                files: z.array(z.object({
                    path: z.string(),
                    previousPath: z.string().optional(),
                    operation: z.enum(["add", "update", "delete", "move"]),
                })),
            }),
            ...toolWidgetDescriptorMeta(config, "edit"),
            annotations: EDIT_TOOL_ANNOTATIONS,
        }, async ({ workspaceId, patch }) => {
            const startedAt = performance.now();
            const workspace = workspaces.getWorkspace(workspaceId);
            const actions = parsePatch(patch);
            const mutationPaths = Array.from(new Set(actions.flatMap((action) => [action.path, action.moveTo].filter(Boolean))));
            await prepareMutation(reviewCheckpoints, runtimeServices.hookManager, {
                workspaceId,
                workspaceRoot: workspace.root,
                paths: mutationPaths,
                toolName: "apply_patch",
            });
            const applied = isRemoteWorkspace(workspace)
                ? await applyRemotePatch(workspace, patch, workspaces, runtimeServices.remoteAgents)
                : await applyPatch(workspace.root, patch);
            const paths = applied.files.map((file) => file.path).join(", ");
            const result = `Applied patch to ${applied.files.length} file(s): ${paths}`;
            const preview = await collectWorkspacePreviews(workspace, applied.files, workspaces, runtimeServices.remoteAgents);
            const content = [textBlock(result), ...preview.imageContent];
            const displayPath = applied.files.length === 1
                ? applied.files[0]?.path
                : `${applied.files.length} files`;
            await finishMutation(reviewCheckpoints, runtimeServices.hookManager, {
                workspaceId,
                workspaceRoot: workspace.root,
                paths: mutationPaths,
                toolName: "apply_patch",
                success: true,
            });
            logToolCall(config, {
                tool: "apply_patch",
                workspaceId,
                success: true,
                durationMs: Math.round(performance.now() - startedAt),
            });
            return {
                content,
                _meta: {
                    tool: "apply_patch",
                    card: {
                        workspaceId,
                        path: displayPath,
                        summary: {
                            files: applied.files.length,
                            additions: applied.additions,
                            removals: applied.removals,
                        },
                        files: applied.files,
                        previews: preview.previews,
                        artifacts: preview.artifacts,
                        payload: { patch: applied.patch },
                    },
                },
                structuredContent: {
                    result,
                    additions: applied.additions,
                    removals: applied.removals,
                    files: applied.files,
                },
            };
        });
    }
    if (config.widgets !== "off") {
        registerAppTool(server, "show_changes", {
            title: "Show changes",
            description: "Show aggregate file changes for an open workspace. If the current turn successfully modified files, call this exactly once after the final related file change and before your final response so the user can inspect the combined diff for the turn. Do not call it after every individual file change, and do not skip it because prior file-change tools already displayed per-tool diffs.",
            inputSchema: {
                workspaceId: z
                    .string()
                    .describe("Workspace identifier returned by open_workspace."),
            },
            outputSchema: resultOutputSchema({
                operations: z.array(z.unknown()),
                sessionReview: z.unknown(),
            }),
            ...toolWidgetDescriptorMeta(config, "show_changes"),
            annotations: READ_ONLY_TOOL_ANNOTATIONS,
        }, async ({ workspaceId }) => {
            const startedAt = performance.now();
            const workspace = workspaces.getWorkspace(workspaceId);
            if (runtimeServices.hookManager.hasEvent("before_review")
                || runtimeServices.hookManager.hasEvent("after_review")) {
                await reviewCheckpoints.beforeMutation({
                    workspaceId,
                    root: workspace.root,
                    kind: "shell",
                });
            }
            await runtimeServices.hookManager.runEvent("before_review", {
                workspaceId,
                workspaceRoot: workspace.root,
                toolName: "show_changes",
            }, { strict: true });
            const review = await reviewCheckpoints.reviewChanges({
                workspaceId,
                root: workspace.root,
                since: "last_shown",
                markReviewed: true,
            });
            const sessionReview = await reviewCheckpoints.sessionReview({
                workspaceId,
                root: workspace.root,
            });
            const previousCursor = reviewToolCursors.get(workspaceId) ?? 0;
            const operationRecords = runtimeServices.runtimeState
                .listToolCalls({ workspaceId, limit: 500 })
                .filter((record) => record.id > previousCursor && REVIEW_OPERATION_TOOLS.has(record.tool))
                .sort((left, right) => left.id - right.id);
            const operations = operationRecords.map(reviewOperation);
            const latestOperationId = operationRecords.at(-1)?.id;
            if (latestOperationId !== undefined)
                reviewToolCursors.set(workspaceId, latestOperationId);
            const preview = await collectWorkspacePreviews(workspace, review.files, workspaces, runtimeServices.remoteAgents);
            const content = [textBlock(review.result), ...preview.imageContent];
            await runtimeServices.hookManager.runEvent("after_review", {
                workspaceId,
                workspaceRoot: workspace.root,
                toolName: "show_changes",
                success: true,
            });
            logToolCall(config, {
                tool: "show_changes",
                workspaceId,
                success: true,
                durationMs: Math.round(performance.now() - startedAt),
            });
            return {
                content,
                _meta: {
                    tool: "show_changes",
                    card: {
                        workspaceId,
                        summary: review.summary,
                        files: review.files,
                        operations,
                        previews: preview.previews,
                        artifacts: preview.artifacts,
                        sessionReview,
                        payload: {
                            patch: review.patch,
                        },
                    },
                },
                structuredContent: {
                    result: contentText(content),
                    operations,
                    sessionReview,
                },
            };
        });
    }
    if (config.toolMode === "full") {
        registerAppTool(server, toolNames.grep, {
            title: "Grep",
            description: "Search file contents inside an open workspace. Use this before broad reads when looking for symbols, text, or usage sites. Respects project ignore rules. Call open_workspace first and pass workspaceId.",
            inputSchema: {
                workspaceId: z
                    .string()
                    .describe("Workspace identifier returned by open_workspace."),
                pattern: z.string().describe("Search pattern."),
                path: z
                    .string()
                    .optional()
                    .describe("Optional path or glob scope relative to the workspace root."),
                include: z.string().optional().describe("Optional include glob."),
            },
            outputSchema: resultOutputSchema(),
            ...toolWidgetDescriptorMeta(config, "search"),
            annotations: READ_ONLY_TOOL_ANNOTATIONS,
        }, async ({ workspaceId, ...input }) => {
            const startedAt = performance.now();
            const workspace = workspaces.getWorkspace(workspaceId);
            if (input.path)
                workspaces.resolvePath(workspace, input.path);
            const response = isRemoteWorkspace(workspace)
                ? await runtimeServices.remoteAgents.rpcWorkspace(workspace, "search.grep", input, 60_000).then((result) => remoteTextToolResponse(remoteGrepText(result)))
                : await grepFilesTool(input, {
                    cwd: workspace.root,
                    root: workspace.root,
                    allowExternalPaths: config.permissions.allowExternalPaths,
                });
            if (response.isError) {
                logFailedToolResponse(config, {
                    tool: toolNames.grep,
                    workspaceId,
                    path: input.path,
                }, response.content, startedAt);
                return response;
            }
            const summary = {
                pattern: input.pattern,
                scope: input.path ?? ".",
                ...textSummary(response.content),
            };
            logToolCall(config, {
                tool: toolNames.grep,
                workspaceId,
                path: input.path,
                success: true,
                durationMs: Math.round(performance.now() - startedAt),
            });
            return {
                ...response,
                _meta: {
                    tool: toolNames.grep,
                    card: {
                        workspaceId,
                        path: input.path,
                        summary,
                        payload: { content: response.content },
                    },
                },
                structuredContent: {
                    result: contentText(response.content),
                },
            };
        });
        registerAppTool(server, toolNames.glob, {
            title: "Glob",
            description: "Find files by glob pattern inside an open workspace. Use this to discover filenames or narrow file sets before reading. Respects project ignore rules. Call open_workspace first and pass workspaceId.",
            inputSchema: {
                workspaceId: z
                    .string()
                    .describe("Workspace identifier returned by open_workspace."),
                pattern: z.string().describe("File glob pattern."),
                path: z
                    .string()
                    .optional()
                    .describe("Optional path scope relative to the workspace root."),
            },
            outputSchema: resultOutputSchema(),
            ...toolWidgetDescriptorMeta(config, "search"),
            annotations: READ_ONLY_TOOL_ANNOTATIONS,
        }, async ({ workspaceId, ...input }) => {
            const startedAt = performance.now();
            const workspace = workspaces.getWorkspace(workspaceId);
            if (input.path)
                workspaces.resolvePath(workspace, input.path);
            const response = isRemoteWorkspace(workspace)
                ? await runtimeServices.remoteAgents.rpcWorkspace(workspace, "search.glob", input, 60_000).then((result) => remoteTextToolResponse(remoteGlobText(result)))
                : await findFilesTool(input, {
                    cwd: workspace.root,
                    root: workspace.root,
                    allowExternalPaths: config.permissions.allowExternalPaths,
                });
            if (response.isError) {
                logFailedToolResponse(config, {
                    tool: toolNames.glob,
                    workspaceId,
                    path: input.path,
                }, response.content, startedAt);
                return response;
            }
            const summary = {
                pattern: input.pattern,
                scope: input.path ?? ".",
                ...textSummary(response.content),
            };
            logToolCall(config, {
                tool: toolNames.glob,
                workspaceId,
                path: input.path,
                success: true,
                durationMs: Math.round(performance.now() - startedAt),
            });
            return {
                ...response,
                _meta: {
                    tool: toolNames.glob,
                    card: {
                        workspaceId,
                        path: input.path,
                        summary,
                        payload: { content: response.content },
                    },
                },
                structuredContent: {
                    result: contentText(response.content),
                },
            };
        });
        registerAppTool(server, toolNames.ls, {
            title: "Ls",
            description: "List a directory inside an open workspace. Use this for directory inspection before reading files. Call open_workspace first and pass workspaceId.",
            inputSchema: {
                workspaceId: z
                    .string()
                    .describe("Workspace identifier returned by open_workspace."),
                path: z
                    .string()
                    .describe("Directory path to list, relative to the workspace root."),
            },
            outputSchema: resultOutputSchema(),
            ...toolWidgetDescriptorMeta(config, "directory"),
            annotations: READ_ONLY_TOOL_ANNOTATIONS,
        }, async ({ workspaceId, ...input }) => {
            const startedAt = performance.now();
            const workspace = workspaces.getWorkspace(workspaceId);
            workspaces.resolvePath(workspace, input.path);
            const response = isRemoteWorkspace(workspace)
                ? await runtimeServices.remoteAgents.rpcWorkspace(workspace, "fs.list", input, 60_000).then((result) => remoteTextToolResponse(remoteListText(result)))
                : await listDirectoryTool(input, {
                    cwd: workspace.root,
                    root: workspace.root,
                    allowExternalPaths: config.permissions.allowExternalPaths,
                });
            if (response.isError) {
                logFailedToolResponse(config, {
                    tool: toolNames.ls,
                    workspaceId,
                    path: input.path,
                }, response.content, startedAt);
                return response;
            }
            const summary = textSummary(response.content);
            logToolCall(config, {
                tool: toolNames.ls,
                workspaceId,
                path: input.path,
                success: true,
                durationMs: Math.round(performance.now() - startedAt),
            });
            return {
                ...response,
                _meta: {
                    tool: toolNames.ls,
                    card: {
                        workspaceId,
                        path: input.path,
                        summary,
                        payload: { content: response.content },
                    },
                },
                structuredContent: {
                    result: contentText(response.content),
                },
            };
        });
    }
    if (config.toolMode !== "codex") {
        registerAppTool(server, toolNames.shell, {
            title: "Bash",
            description: commandToolDescription(config, toolNames.shell),
            inputSchema: {
                workspaceId: z
                    .string()
                    .describe("Workspace identifier returned by open_workspace."),
                command: z
                    .string()
                    .describe(config.permissions.allowArbitraryCommands
                    ? "Arbitrary command authorized by the owner and executed as the current Windows user."
                    : `Shell command to run. ${config.permissions.allowShellMutation ? "Shell file changes are authorized." : `Prefer ${toolNames.edit} or ${toolNames.write} for file changes.`}`),
                workingDirectory: z
                    .string()
                    .optional()
                    .describe(workingDirectoryDescription(config)),
                timeout: z
                    .number()
                    .positive()
                    .max(300)
                    .optional()
                    .describe("Timeout in seconds. Defaults to 30, max 300."),
            },
            outputSchema: resultOutputSchema(),
            ...toolWidgetDescriptorMeta(config, "shell"),
            annotations: SHELL_TOOL_ANNOTATIONS,
        }, async ({ workspaceId, workingDirectory, ...input }) => {
            const startedAt = performance.now();
            const workspace = workspaces.getWorkspace(workspaceId);
            const cwd = workspaces.resolveWorkingDirectory(workspace, workingDirectory);
            await prepareMutation(reviewCheckpoints, runtimeServices.hookManager, {
                workspaceId,
                workspaceRoot: workspace.root,
                kind: "shell",
                toolName: toolNames.shell,
            });
            await runtimeServices.hookManager.runEvent("before_command", {
                workspaceId,
                workspaceRoot: workspace.root,
                toolName: toolNames.shell,
            }, { strict: true });
            const response = isRemoteWorkspace(workspace)
                ? await runtimeServices.remoteAgents.rpcWorkspace(workspace, "shell.run", { ...input, cwd }, Math.min(310_000, Math.max(30_000, Number(input.timeout ?? 30) * 1000 + 10_000))).then((result) => ({ ...remoteTextToolResponse(result.output), details: { exitCode: result.exitCode } }))
                : await runShellTool(input, {
                    cwd,
                    root: workspace.root,
                    allowExternalPaths: config.permissions.allowExternalPaths,
                });
            if (response.isError) {
                await runtimeServices.hookManager.runEvent("after_command", {
                    workspaceId,
                    workspaceRoot: workspace.root,
                    toolName: toolNames.shell,
                    success: false,
                });
                await finishMutation(reviewCheckpoints, runtimeServices.hookManager, {
                    workspaceId,
                    workspaceRoot: workspace.root,
                    toolName: toolNames.shell,
                    success: false,
                });
                logFailedToolResponse(config, {
                    tool: toolNames.shell,
                    workspaceId,
                    workingDirectory: workingDirectory ?? ".",
                    command: input.command,
                    commandLength: input.command.length,
                }, response.content, startedAt);
                return response;
            }
            const summary = {
                command: input.command,
                workingDirectory: workingDirectory ?? ".",
                ...textSummary(response.content),
            };
            await runtimeServices.hookManager.runEvent("after_command", {
                workspaceId,
                workspaceRoot: workspace.root,
                toolName: toolNames.shell,
                success: true,
            });
            await finishMutation(reviewCheckpoints, runtimeServices.hookManager, {
                workspaceId,
                workspaceRoot: workspace.root,
                toolName: toolNames.shell,
                success: true,
            });
            logToolCall(config, {
                tool: toolNames.shell,
                workspaceId,
                workingDirectory: workingDirectory ?? ".",
                command: input.command,
                commandLength: input.command.length,
                success: true,
                durationMs: Math.round(performance.now() - startedAt),
            });
            return {
                ...response,
                _meta: {
                    tool: toolNames.shell,
                    card: {
                        workspaceId,
                        path: workingDirectory,
                        summary,
                        payload: { content: response.content },
                    },
                },
                structuredContent: {
                    result: contentText(response.content),
                },
            };
        });
    }
    if (config.toolMode === "codex") {
        registerCodexProcessTools(server, config, workspaces, processSessions, runtimeServices.permissionRules, reviewCheckpoints, runtimeServices.hookManager, runtimeServices.remoteAgents, runtimeServices.runtimeState);
    }
    if (config.artifactsEnabled && isArtifactDownloadSupportedPlatform()) {
        registerArtifactTools(server, {
            config,
            workspaces,
            incomingArtifactAdapters,
        });
    }
    return server;
}
export function createServer(config = loadConfig(), options = {}) {
    configureInteractiveDatabase();
    const governor=new LoadGovernor();
    const incomingArtifactAdapters = options.incomingArtifactAdapters
        ?? [createOpenAIIncomingArtifactAdapter()];
    const allowedHosts = config.allowedHosts.includes("*")
        ? undefined
        : Array.from(new Set([config.host, ...config.allowedHosts]));
    // Mirror the SDK's host-header protection before parsing. The SDK helper
    // otherwise installs express.json() with a hidden 100 KiB default.
    const app=express();
    if(allowedHosts)app.use(hostHeaderValidation(allowedHosts));
    else if(["127.0.0.1","localhost","::1"].includes(config.host))app.use(localhostHostValidation());
    else if(["0.0.0.0","::"].includes(config.host))console.warn("MCP host wildcard; authenticated access still required.");
    app.use("/mcp",express.json({limit:"4mb"}),(error,req,res,next)=>{
        if(error?.type==="entity.too.large"){sendJsonRpcError(res,413,-32000,"MCP request exceeds the 4 MiB body budget. Split large writes into smaller operations.");return;}
        if(error instanceof SyntaxError){sendJsonRpcError(res,400,-32700,"Invalid JSON request.");return;}
        next(error);
    });
    const defaultJson=express.json();
    app.use((req,res,next)=>req.path==="/mcp"?next():defaultJson(req,res,next));
    const resultJournal=new ToolResultJournal(config.stateDir);
    const replayPool=new ReplayPool();
    const dbReady=new DbReadiness(databasePath(config.stateDir));
    const streamHealth={startedAt:new Date().toISOString(),requests:0,finished:0,premature:0,
        oversized:0,replayed:0,unknownSession:0,errors:0,active:0,lastPrematureAt:null};
    const healthDir=process.env.DEVSPACE_PORTABLE_RUN_DIR||resolve(config.stateDir,"..","run");
    const healthFile=resolve(healthDir,"mcp-stream-health.json");
    let healthWriting=false;
    const flushStreamHealth=async()=>{
        if(healthWriting)return;healthWriting=true;
        try{await writeHealth(healthFile,{...streamHealth,updatedAt:new Date().toISOString(),sessions:transports.size,
            load:governor.snapshot(),databaseReadiness:dbReady.snapshot()});}catch{}finally{healthWriting=false;}
    };
    const healthTimer=setInterval(()=>void flushStreamHealth(),5000);healthTimer.unref();
    const transports = new McpSessionRegistry({
        maxSessions: MCP_SESSION_MAX_ACTIVE,
        hardMaxSessions: MCP_SESSION_HARD_MAX_ACTIVE,
        minRetentionMs: MCP_SESSION_MIN_RETENTION_MS,
        onEvict:(entry,reason)=>logEvent(config.logging,"info","mcp_session_evicted",{
            reason,sessionIdPrefix:sessionIdPrefix(entry.sessionId),idleMs:Date.now()-entry.lastActivityAt,registrySize:transports.size
        }),
    });
    const mcpUrl = new URL("/mcp", config.publicBaseUrl);
    const resourceServerUrl = resourceUrlFromServerUrl(mcpUrl);
    const oauthProvider = new SingleUserOAuthProvider(config.oauth, mcpUrl, config.stateDir);
    const bearerAuth = requireBearerAuth({
        verifier: oauthProvider,
        requiredScopes: [config.oauth.scopes[0] ?? "devspace"],
        resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resourceServerUrl),
    });
    const runtimeState = new StructuredRuntimeState(config.stateDir);
    runtimeState.configureContinuationSenderTransport({
        protocolEpoch: CONTINUATION_SENDER_PROTOCOL_EPOCH,
        assetRevision: workspaceAppRevision(config),
    });
    structuredRuntimeState = runtimeState;
    continuationTaskContractsEnabled = Boolean(config.features?.continuationGuard);
    // Browser/Host scheduling can freeze a background Workspace App after the
    // assistant final, so its JavaScript polling timer is not a reliable READY
    // consumer. This channel is wake-only: it never carries task ids/tokens or
    // grants delivery authority. The App must still re-read durable state and
    // win the existing continuation_sender CAS before the native Host follow-up.
    const continuationWakeClients = new Set();
    const writeContinuationWake = (res, reason = "ready") => {
        if (!res || res.writableEnded || res.destroyed)
            return false;
        try {
            res.write(`event: wake\ndata: ${JSON.stringify({ reason })}\n\n`);
            // Force small SSE frames across intermediaries immediately. The
            // continuation wake is latency-sensitive but carries no authority;
            // buffering it until another chunk defeats the purpose and pushes
            // READY -> CLAIM back onto throttled iframe timers.
            res.flush?.();
            return true;
        }
        catch {
            return false;
        }
    };
    const broadcastContinuationWake = (reason = "ready") => {
        for (const res of [...continuationWakeClients]) {
            if (!writeContinuationWake(res, reason))
                continuationWakeClients.delete(res);
        }
    };
    const remoteAgents = new RemoteAgentManager(config, runtimeState);
    const pluginManager = new PluginManager(config, runtimeState);
    if (!Object.prototype.hasOwnProperty.call(config, "_devspaceBaseSkillPaths")) {
        Object.defineProperty(config, "_devspaceBaseSkillPaths", {
            value: [...(config.skillPaths ?? [])],
            enumerable: false,
            configurable: false,
            writable: false,
        });
    }
    config.skillPaths = Array.from(new Set([...config._devspaceBaseSkillPaths, ...pluginManager.enabledSkillRoots()]));
    const workspaceStore = createWorkspaceStore(config.stateDir);
    const workspaces = new WorkspaceRegistry(config, workspaceStore, remoteAgents);
    const uiLease = new UiSessionLease(config);
    const memoryStore = new MemoryStore(runtimeState.database.sqlite);
    const hookManager = new HookManager(config, runtimeState, workspaces, remoteAgents);
    const reviewCheckpoints = createReviewCheckpointManager({
        stateDir: config.stateDir,
        uiLease,
        sessionReviewEnabled: config.features?.uiSessionReview,
        resolveIo: (workspaceId) => {
            const workspace = workspaces.getWorkspace(workspaceId);
            if (!isRemoteWorkspace(workspace))
                return undefined;
            return {
                kind: "remote-agent",
                root: workspace.root,
                backendId: workspace.backendId,
                resolvePath: (value) => workspaces.resolvePath(workspace, value),
                capture: (value) => remoteAgents.capture(workspace, value),
                restore: (value, descriptor, content) => remoteAgents.restore(workspace, value, descriptor, content),
            };
        },
    });
    const modelWorker = createModelWorkerRuntime({
        portableRoot:process.env.DEVSPACE_PORTABLE_ROOT || resolve(config.stateDir,"..",".."),
        config,workspaces,reviewCheckpoints,hookManager,
        onControlAudit:entry=>logToolCall(config,entry),
        openRemoteWorkerTool:createRemoteWorkerToolOpener(remoteAgents),
        prepareWrite:(workspaceId,workspace,rel)=>prepareMutation(reviewCheckpoints,hookManager,{
            workspaceId,workspaceRoot:workspace.root,paths:[rel],toolName:"model_worker_edit",
        }),
        finishWrite:(workspaceId,workspace,rel,success)=>finishMutation(reviewCheckpoints,hookManager,{
            workspaceId,workspaceRoot:workspace.root,paths:[rel],toolName:"model_worker_edit",success,
        }),
    });
    const modelWorkflowGates=new WeakMap();
    const processSessions = new ProcessSessionManager({ stateDir: config.stateDir, runtimeState });
    const fileWatches = new FileWatchManager(runtimeState);
    const permissionRules = new PermissionRuleEngine(config, runtimeState);
    const localAgentProviders = config.subagents
        ? getLocalAgentProviderAvailabilitySnapshot()
        : [];
    // In-process MCP client invokes the same registered handlers, validation,
    // permission engine and audit hooks as an ordinary authenticated client.
    // AgentRuntime restricts the exposed catalog and fixes the workspace ID;
    // no OAuth tokens, loopback credentials or raw tool registry are exposed.
    let agentToolClient,agentToolServer,agentToolConnect;
    const agentRuntime=createAgentRuntime({
        sqlite:runtimeState.database.sqlite,portableRoot:process.env.DEVSPACE_PORTABLE_ROOT||resolve(config.stateDir,"..",".."),
        config,workspaces,worker:modelWorker,memoryStore,
        onControlAudit:entry=>logToolCall(config,entry),
        profiles:()=>modelWorker.agentProfiles(),
        request:(...args)=>modelWorker.agentRequest(...args),
        getTools:async()=>{const client=await agentTools();return (await client.listTools()).tools;},
        callTool:async(name,args)=>{const client=await agentTools();return client.callTool({name,arguments:args},undefined,{timeout:310000});},
    });
    function agentTools(){
        agentToolConnect??=(async()=>{
            const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
            agentToolServer=createMcpServer(config,workspaces,reviewCheckpoints,processSessions,localAgentProviders,incomingArtifactAdapters,{
                runtimeState,fileWatches,permissionRules,pluginManager,uiLease,memoryStore,hookManager,remoteAgents,continuationSupervisor,modelWorker,internalAgentTools:true,
            });
            agentToolClient=new Client({name:"devspace-agent-runtime",version:"1.0.0"});
            await agentToolServer.connect(serverTransport);await agentToolClient.connect(clientTransport);
            return agentToolClient;
        })();
        return agentToolConnect;
    }
    // Native UI control uses an instance-specific secret stored only in the
    // local state directory. Loopback alone is not trusted (reverse tunnels).
    const agentUiToken=randomUUID()+randomUUID();
    mkdirSync(config.stateDir,{recursive:true});
    writeFileSync(resolve(config.stateDir,"agent-runtime-ui.token"),agentUiToken,{mode:0o600});
    const logSessionCloseResults = (reason, results) => {
        for (const result of results) {
            if (result.error) {
                logEvent(config.logging, "warn", "mcp_session_close_failed", {
                    reason,
                    sessionIdPrefix: sessionIdPrefix(result.sessionId),
                    error: result.error instanceof Error
                        ? result.error.message
                        : String(result.error),
                });
                continue;
            }
            logEvent(config.logging, "info", "mcp_session_closed", {
                reason,
                sessionIdPrefix: sessionIdPrefix(result.sessionId),
            });
        }
    };
    const sessionCleanupTimer = setInterval(() => {
        void transports
            .closeIdle(MCP_SESSION_IDLE_TIMEOUT_MS)
            .then((results) => logSessionCloseResults("idle_timeout", results));
    }, MCP_SESSION_CLEANUP_INTERVAL_MS);
    sessionCleanupTimer.unref();
    let continuationProcessGuardSweepInFlight = false;
    const continuationProcessGuardTimer = setInterval(() => {
        if (!continuationTaskContractsEnabled || continuationProcessGuardSweepInFlight)
            return;
        const guards = runtimeState.continuationActivityProcessGuards();
        if (guards.length === 0)
            return;
        continuationProcessGuardSweepInFlight = true;
        void (async () => {
            for (const guard of guards) {
                if (!guard.workspaceId)
                    continue;
                try {
                    const workspace = workspaces.getWorkspace(guard.workspaceId);
                    const rawProcesses = isRemoteWorkspace(workspace)
                        ? await remoteAgents.rpcWorkspace(workspace, "process.list", { includeCompleted: true, limit: 1000 }, 30_000)
                        : processSessions.list({ workspaceId: guard.workspaceId, includeCompleted: true, limit: 1000 });
                    const processes = Array.isArray(rawProcesses)
                        ? rawProcesses
                        : Array.isArray(rawProcesses?.processes) ? rawProcesses.processes : [];
                    const byHandle = new Map(processes
                        .filter((process) => process?.processHandle)
                        .map((process) => [String(process.processHandle), process]));
                    for (const processHandle of guard.processHandles) {
                        const process = byHandle.get(String(processHandle));
                        // Missing registry entries are fail-closed. A transient Remote
                        // Agent/process-list failure must not manufacture an assistant
                        // turn while a durable process may still be running.
                        if (process && process.running === false) {
                            runtimeState.trackContinuationActivityProcess({
                                conversationScopeId: guard.conversationScopeId,
                                processHandle,
                                running: false,
                            });
                        }
                    }
                }
                catch (error) {
                    logEvent(config.logging, "warn", "continuation_process_guard_probe_failed", {
                        conversationScopeId: guard.conversationScopeId,
                        workspaceId: guard.workspaceId,
                        error: error instanceof Error ? error.message : String(error),
                    });
                }
            }
        })().finally(() => {
            continuationProcessGuardSweepInFlight = false;
        });
    }, 5_000);
    continuationProcessGuardTimer.unref();
    // List-change notifications describe catalog changes; they are not a Host
    // turn-start or App-lifecycle API. dev83's probe produced successful sends
    // to 90+ sessions every five seconds without proving READY consumption.
    // Keep capability diagnostics, but do not broadcast metadata for task wakes.
    // 1.1.54: continuation deadlines must advance even when no model request is
    // arriving and the historical Workspace App iframe is frozen/unloaded.
    // This resident sweep only advances the durable execution FSM to READY; it
    // intentionally does not pretend the MCP server can call the Host-only
    // native Host follow-up bridge. An authoritative sender App claims READY through
    // generation CAS and performs the actual Host user-role delivery.
    const continuationSupervisor = createContinuationSupervisorScheduler({
        runtimeState,
        enabled: () => continuationTaskContractsEnabled,
        intervalMs: 5_000,
        onSweep: (sweep, reason) => {
            if (sweep.ready.length > 0) {
                logEvent(config.logging, "info", "continuation_generations_ready", {
                    reason,
                    count: sweep.ready.length,
                    generations: sweep.ready.map((entry) => ({
                        conversationScopeId: entry.conversationScopeId,
                        worksetId: entry.worksetId,
                        generation: entry.generation,
                    })),
                });
                broadcastContinuationWake("ready-generation");
            }
            if (Array.isArray(sweep.deliveryAckRetryDue) && sweep.deliveryAckRetryDue.length > 0) {
                logEvent(config.logging, "info", "continuation_delivery_ack_retry_due", {
                    reason,
                    count: sweep.deliveryAckRetryDue.length,
                    generations: sweep.deliveryAckRetryDue.map((entry) => ({
                        conversationScopeId: entry.conversationScopeId,
                        worksetId: entry.worksetId,
                        generation: entry.generation,
                        retryAfterAt: entry.retryAfterAt,
                    })),
                });
                // Wake-only transport hint. The App must still refresh status
                // and win the sender CAS, which reuses the same logical
                // generation/token. This path therefore cannot manufacture a
                // duplicate milestone card or infer model completion from
                // silence.
                broadcastContinuationWake("delivery-ack-retry-due");
            }
        },
        onError: (error, reason) => {
            logEvent(config.logging, "warn", "continuation_supervisor_sweep_failed", {
                reason,
                error: error instanceof Error ? error.message : String(error),
            });
        },
    });
    continuationSupervisor.start();
    const continuationWakeHeartbeatTimer = setInterval(() => {
        if (!continuationTaskContractsEnabled || continuationWakeClients.size === 0)
            return;
        // Liveness hint only. It cannot create or authorize a continuation.
        broadcastContinuationWake("heartbeat");
    }, 10_000);
    continuationWakeHeartbeatTimer.unref();
    if (config.logging.trustProxy) {
        // The supported deployments terminate TLS at a single local reverse proxy
        // (for example ngrok or Tailscale Funnel). Trusting every proxy allows a
        // remote client to spoof X-Forwarded-For and bypass IP-based rate limits.
        app.set("trust proxy", 1);
    }
    app.use((req, res, next) => {
        const requestId = randomUUID();
        const startedAt = performance.now();
        res.locals.requestId = requestId;
        if(req.path==="/mcp"&&req.method==="POST"){
            streamHealth.requests++;streamHealth.active++;
            let finished=false;
            res.once("finish",()=>{finished=true;streamHealth.finished++;});
            res.once("close",()=>{
                streamHealth.active=Math.max(0,streamHealth.active-1);
                if(!finished&&!res.writableFinished){
                    streamHealth.premature++;streamHealth.lastPrematureAt=new Date().toISOString();
                    logEvent(config.logging,"warn","mcp_response_premature_close",{requestId,
                        durationMs:Math.round(performance.now()-startedAt),sessionIdPrefix:sessionIdPrefix(req.header("mcp-session-id"))});
                }
            });
        }
        res.on("finish", () => {
            const path = requestPath(req);
            if (!config.logging.requests)
                return;
            if (!config.logging.assets && path.startsWith("/mcp-app-assets"))
                return;
            logEvent(config.logging, "info", "http_request", {
                requestId,
                method: req.method,
                path,
                status: res.statusCode,
                durationMs: Math.round(performance.now() - startedAt),
                ...requestLogFields(req, config),
            });
        });
        next();
    });
    app.get("/agent/v1/devspace-agent.py", (_req, res) => {
        const asset = linuxAgentAsset("devspace-agent.py");
        res.setHeader("Content-Type", "text/x-python; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-store, max-age=0");
        res.setHeader("X-Content-SHA256", asset.sha256);
        res.send(asset.bytes);
    });
    app.get("/agent/v1/install.sh", (_req, res) => {
        const asset = linuxAgentAsset("install.sh");
        res.setHeader("Content-Type", "text/x-shellscript; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-store, max-age=0");
        res.setHeader("X-Content-SHA256", asset.sha256);
        res.send(asset.bytes);
    });
    app.use(mcpAuthRouter({
        provider: oauthProvider,
        issuerUrl: new URL(config.publicBaseUrl),
        baseUrl: new URL(config.publicBaseUrl),
        resourceServerUrl,
        scopesSupported: config.oauth.scopes,
        resourceName: "DevSpace",
        // Client credentials identify a registered integration; authorization
        // remains bounded by access/rotating refresh tokens and owner consent.
        // A surprise SDK 30-day client-secret cutoff breaks unattended jobs.
        clientRegistrationOptions:{clientSecretExpirySeconds:0},
    }));
    app.options("/mcp-app-assets/{*asset}", (_req, res) => {
        setAssetHeaders(res);
        res.sendStatus(204);
    });
    app.get("/mcp-app-assets/continuation-wake", (req, res) => {
        setAssetHeaders(res);
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-store, max-age=0, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders?.();
        continuationWakeClients.add(res);
        // Reconnect after READY must discover already-persisted work instantly.
        writeContinuationWake(res, "connected");
        const remove = () => continuationWakeClients.delete(res);
        req.once("close", remove);
        res.once("close", remove);
        res.once("finish", remove);
    });
    app.get("/mcp-app-assets/continuation-runtime.js", (_req, res) => {
        // This endpoint is deliberately registered before the immutable static
        // asset middleware.  Its stable URL is the hot-upgrade boundary for a
        // Host-cached Workspace App HTML bootstrap: every newly mounted iframe
        // must execute the current continuation coordinator even if ChatGPT
        // reused an older ui:// output-template document.
        const source = readFileSync(new URL("../dist/ui/assets/continuation-coordinator.js", import.meta.url), "utf8");
        const revision = workspaceAppRevision(config);
        const prelude = `globalThis.__DEVSPACE_CONTINUATION_SENDER_ASSET_REVISION__=${JSON.stringify(revision)};\n`;
        const body = `${prelude}${source}`;
        res.setHeader("Content-Type", "text/javascript; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-store, max-age=0, must-revalidate");
        res.setHeader("Pragma", "no-cache");
        res.setHeader("Expires", "0");
        res.setHeader("X-DevSpace-Sender-Protocol-Epoch", String(CONTINUATION_SENDER_PROTOCOL_EPOCH));
        res.setHeader("X-DevSpace-Sender-Asset-Revision", revision);
        res.setHeader("X-Content-SHA256", createHash("sha256").update(body).digest("hex"));
        res.send(body);
    });
    app.use("/mcp-app-assets", express.static(uiBuildDirectory(), {
        immutable: true,
        maxAge: "1y",
        fallthrough: false,
        setHeaders: setAssetHeaders,
    }));
    app.get("/healthz", (_req, res) => {
        res.json({ ok: true, name: "devspace" });
    });
    app.post("/agent-runtime/local",express.json({limit:"64kb"}),(req,res)=>{
        const local=["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
        const supplied=Buffer.from(String(req.header("x-devspace-agent-token")||""));
        const expected=Buffer.from(agentUiToken);
        if(!local||supplied.length!==expected.length||!timingSafeEqual(supplied,expected)){res.sendStatus(403);return;}
        try{
            const {action,taskId,after,acknowledge,reason}=req.body||{};
            const actor={source:"local-ui",tool:"agent_task_"+action};
            if(action==="list")return res.json(agentRuntime.list());
            if(action==="routing-settings")return res.json(agentRuntime.routingSettings());
            if(action==="set-routing-settings")return res.json(agentRuntime.setRoutingSettings(req.body.input));
            if(action==="events")return res.json(agentRuntime.events(taskId,after,200));
            if(action==="delete-history"){
                if(typeof taskId!=="string"||!taskId.trim())throw Error("AGENT_TASK_ID_REQUIRED");
                return res.json(agentRuntime.deleteHistory(taskId));
            }
            if(action==="clear-history")return res.json(agentRuntime.deleteHistory());
            if(action==="start"){
                const input=req.body.input;
                if(!input||typeof input.path!=="string")throw Error("WORKSPACE_PATH_REQUIRED");
                // Native start uses the ordinary workspace MCP handler rather
                // than manufacturing a registry entry or bypassing validation.
                return (async()=>{try{
                    const client=await agentTools();
                    const opened=await client.callTool({name:"open_workspace",arguments:{path:input.path}});
                    if(opened.isError)throw Error(opened.content?.[0]?.text||"WORKSPACE_OPEN_FAILED");
                    const workspaceId=opened.structuredContent?.workspaceId;
                    if(!workspaceId)throw Error("WORKSPACE_OPEN_FAILED");
                    res.json(agentRuntime.start({...input,workspaceId},{actor}));
                }catch(error){res.status(400).json({error:String(error.message)});}})();
            }
            if(action==="resume")return res.json(agentRuntime.resume(taskId,acknowledge===true,actor,reason));
            if(["status","pause","cancel","accept"].includes(action))return res.json(agentRuntime[action](taskId,actor,reason));
            res.status(400).json({error:"INVALID_AGENT_ACTION"});
        }catch(error){res.status(400).json({error:String(error.message)});}
    });
    app.all("/mcp", async (req, res) => {
        const requestId = res.locals.requestId;
        const sessionId = req.header("mcp-session-id");
        const initializeRequest = req.method === "POST" && isInitializeRequest(req.body);
        const peer = watchMcpPeer(req, res);
        let releaseInit;
        let freshInitTransport;
        try {
            if (!await awaitMcpAuthorization(bearerAuth, req, res, peer.signal))
                return;
            if (res.headersSent)
                return;
            if (!req.auth?.resource || !checkResourceAllowed({ requestedResource: req.auth.resource, configuredResource: resourceServerUrl })) {
                logEvent(config.logging, "warn", "auth_denied", {
                    requestId,
                    method: req.method,
                    path: requestPath(req),
                    reason: "invalid_oauth_resource",
                    ...requestLogFields(req, config),
                });
                sendJsonRpcError(res, 401, -32001, "Unauthorized");
                return;
            }
            logEvent(config.logging, "debug", "mcp_request", {
                requestId,
                method: req.method,
                sessionIdPresent: Boolean(sessionId),
                sessionIdPrefix: sessionIdPrefix(sessionId),
                isInitialize: initializeRequest,
            });
            let transport;
            let initializedServer;
            let sessionLease;
            if (sessionId) {
                sessionLease = transports.acquire(sessionId,req.auth?.clientId);
                transport = sessionLease?.transport;
                if (!transport) {
                    streamHealth.unknownSession++;
                    logEvent(config.logging, "warn", "mcp_session_missing", {
                        requestId,
                        sessionIdPrefix: sessionIdPrefix(sessionId),
                        registrySize: transports.size,
                        ...requestLogFields(req, config),
                    });
                    sendJsonRpcError(res, 404, -32000, "Unknown MCP session");
                    return;
                }
            }
            else if (initializeRequest) {
                // Session construction registers a large tool catalog and writes
                // capability state. Gate bursts independently of ordinary calls.
                try{
                    releaseInit=await acquireMcpAdmission(governor,dbReady,"initialize",peer.signal);
                }catch(error){
                    if(!peer.signal.aborted&&maySendMcpResponse(res))
                        sendJsonRpcError(res,503,-32000,String(error?.message||"MCP_OVERLOADED_BEFORE_EXECUTION"));
                    return;
                }
                if(peer.signal.aborted||res.destroyed)return;
                transport = new StreamableHTTPServerTransport({
                    sessionIdGenerator: () => randomUUID(),
                    eventStore:replayPool.session(),retryInterval:1500,
                    onsessioninitialized: (newSessionId) => {
                        if (transport)
                            transports.register(newSessionId, transport,{authClientId:req.auth?.clientId});
                        logEvent(config.logging, "info", "mcp_session_created", {
                            requestId,
                            sessionIdPrefix: sessionIdPrefix(newSessionId),
                            ...requestLogFields(req, config),
                        });
                    },
                });
                freshInitTransport=transport;
                const send=transport.send.bind(transport);
                transport.send=async(message,options)=>{
                    const delivery=toolDeliveryScope.getStore();
                    let receipt=delivery?.receipt;
                    if(message?.result&&receipt&&delivery?.journal){
                        await delivery.journal.complete(receipt,message.result).catch(()=>{});
                    }
                    const nativeReceipt=nativeAttachmentBudget(message);
                    if(nativeReceipt||wireBytes(message)>WIRE_BYTES){
                        streamHealth.oversized++;
                        // Tools outside registerAppTool and oversized resources
                        // still receive a durable receipt when authenticated.
                        if(!receipt&&delivery?.owner&&message?.result){
                            try{
                                const started=await resultJournal.begin({owner:delivery.owner,tool:delivery.method||"mcp-response",
                                    args:{},requestId:delivery.requestId});
                                receipt=started.receipt;
                                await resultJournal.complete(receipt,message.result);
                            }catch{}
                        }
                        message=nativeReceipt?compactNativeAttachmentResult(message,receipt):compactToolResult(message,receipt);
                    }
                    try{
                        await send(message,options);
                        if(receipt&&receipt.delivery!=="interrupted")await resultJournal.mark(receipt,"server-sent").catch(()=>{});
                    }catch(error){
                        streamHealth.errors++;
                        if(receipt)await resultJournal.mark(receipt,"interrupted").catch(()=>{});
                        throw error;
                    }
                };
                transport.onclose = () => {
                    const closedSessionId = transport?.sessionId;
                    if (closedSessionId && transports.remove(closedSessionId)) {
                        logEvent(config.logging, "info", "mcp_session_closed", {
                            reason: "transport_close",
                            sessionIdPrefix: sessionIdPrefix(closedSessionId),
                        });
                    }
                };
                const server = createMcpServer(config, workspaces, reviewCheckpoints, processSessions, localAgentProviders, incomingArtifactAdapters, {
                    runtimeState,
                    fileWatches,
                    permissionRules,
                    pluginManager,
                    uiLease,
                    memoryStore,
                    hookManager,
                    remoteAgents,
                    continuationSupervisor,
                    modelWorker,
                    agentRuntime,
                    modelWorkflowGate:(()=>{
                        const gate=createModelWorkflowGate({
                            portableRoot:process.env.DEVSPACE_PORTABLE_ROOT || resolve(config.stateDir,"..",".."),
                            modelWorker,agentRuntime,
                        });
                        modelWorkflowGates.set(transport,gate);
                        return gate;
                    })(),
                });
                initializedServer = server;
                await server.connect(transport);
                if(peer.signal.aborted||res.destroyed)return;
            }
            else {
                sendJsonRpcError(res, 400, -32000, "No valid MCP session");
                return;
            }
            let releaseHostMutation;
            let releaseAdmission;
            try {
                // Enforce at the MCP transport boundary, rather than only in
                // selected first-party tools. This also covers plugin and
                // feature tools whose handlers bypass registerAppTool().
                if(req.method==="POST"&&Array.isArray(req.body)
                    && req.body.some(entry=>entry?.method==="tools/call")){
                    let mandatory=false;
                    try{mandatory=modelWorkflowGates.get(transport)?.policy().enabled===true;}
                    catch{mandatory=true;}
                    res.status(400).json({jsonrpc:"2.0",id:null,
                        error:{code:-32600,message:mandatory
                            ?"Batch tools/call requests are disabled in mandatory model workflow. Send one tool call at a time."
                            :"Batch tools/call requests are disabled for bounded admission and durable receipts. Send individual concurrent requests."}});
                    return;
                }
                const call=req.method==="POST"&&req.body?.method==="tools/call"
                    ?req.body.params:null;
                // Missing openai/session cannot be treated as a new random
                // transport-local grant on every HTTP request. The verified
                // MCP session is a safe fallback: it never crosses users or
                // reconnects unless an explicit conversation scope is sent.
                const scope=call
                    ?(openAiConversationScopeId(call._meta)||
                        (sessionId?"mcp-session:"+sessionId:undefined))
                    :undefined;
                if(call){
                    // Do not admit a new effect while the database is externally
                    // write-locked. The worker wait leaves HTTP and heartbeats live.
                    try{
                        releaseAdmission=await acquireMcpAdmission(governor,dbReady,String(call.name||""),peer.signal);
                    }catch(error){
                        if(!peer.signal.aborted&&maySendMcpResponse(res))
                            sendJsonRpcError(res,503,-32000,String(error?.message||"MCP_OVERLOADED_BEFORE_EXECUTION")+"; tool was not started.");
                        return;
                    }
                    if(peer.signal.aborted||res.destroyed)return;
                    const gate=modelWorkflowGates.get(transport);
                    const decision=gate?.authorize(
                        String(call.name||""),call.arguments||{},scope);
                    if(decision?.allowed===false){
                        logEvent(config.logging,"warn","model_workflow_tool_blocked",{
                            tool:String(call.name||""),
                            code:decision.code,sessionIdPrefix:sessionIdPrefix(sessionId),
                        });
                        res.status(200).json({
                            jsonrpc:"2.0",id:req.body.id,
                            result:{content:[textBlock(
                                `DevSpace mandatory model workflow blocked ${String(call.name||"")} before execution: ${decision.code}. ${decision.message}`
                            )],isError:true},
                        });
                        return;
                    }
                    try{
                        releaseHostMutation=gate?.enter(String(call.name||""),call.arguments||{});
                    }catch(error){
                        const code=String(error?.message||"MODEL_WORKFLOW_WORKSPACE_WRITER_BUSY");
                        res.status(200).json({
                            jsonrpc:"2.0",id:req.body.id,
                            result:{content:[textBlock(
                                `DevSpace workspace writer admission blocked ${String(call.name||"")}: ${code}`
                            )],isError:true},
                        });
                        return;
                    }
                }
                if(req.header("last-event-id"))streamHealth.replayed++;
                const owner=deliveryOwner(req.auth,openAiConversationScopeId(call?._meta));
                let receipt;
                if(call&&owner){
                    try{
                        const started=await resultJournal.begin({owner,sessionId,rpcId:req.body.id,
                            tool:String(call.name||""),args:call.arguments||{},requestId});
                        receipt=started.receipt;
                        if(started.retry){
                            streamHealth.replayed++;
                            const cached=await resultJournal.replay(receipt);
                            const message=compactToolResult({jsonrpc:"2.0",id:req.body.id,result:cached},receipt);
                            // Same authenticated session + request ID + arguments.
                            // Do not submit a second mutation to the SDK.
                            if(String(req.header("accept")||"").includes("text/event-stream")){
                                res.status(200).set({"Content-Type":"text/event-stream","Cache-Control":"no-cache",
                                    ...(sessionId?{"Mcp-Session-Id":sessionId}:{})});
                                res.end("event: message\ndata: "+JSON.stringify(message)+"\n\n");
                            }else res.status(200).json(message);
                            return;
                        }
                    }catch(error){
                        // Do not execute a mutation when its receipt cannot be
                        // durably created. Return an actionable error.
                        logEvent(config.logging,"warn","mcp_receipt_admission_failed",{requestId});
                        sendJsonRpcError(res,503,-32000,"Unable to persist execution receipt; tool was not started.");
                        return;
                    }
                }
                if(receipt)res.once("close",()=>{
                    if(!res.writableFinished)void resultJournal.mark(receipt,"interrupted").catch(()=>{});
                });
                const delivery={journal:resultJournal,owner,receipt,requestId,method:req.body?.method};
                try{
                    await toolDeliveryScope.run(delivery,()=>call
                        ?modelWorkflowRequestScope.run({scope},()=>transport.handleRequest(req,res,req.body))
                        :transport.handleRequest(req,res,req.body));
                }catch(error){
                    if(receipt)await resultJournal.mark(receipt,"interrupted").catch(()=>{});
                    throw error;
                }
            }
            finally {
                releaseHostMutation?.();
                releaseAdmission?.();
                sessionLease?.release();
            }
            if (initializeRequest && initializedServer) {
                const initializedSessionId = transport?.sessionId;
                const protocolVersion = req.body?.params?.protocolVersion
                    ? String(req.body.params.protocolVersion)
                    : undefined;
                const clientCapabilities = initializedServer.server?.getClientCapabilities?.();
                const clientVersion = initializedServer.server?.getClientVersion?.();
                if (initializedSessionId) {
                    transports.updateMetadata(initializedSessionId, {
                        server: initializedServer,
                        protocolVersion,
                        clientCapabilities,
                        clientVersion,
                    });
                }
                runtimeState.appendEvent({
                    kind: "mcp.client.capabilities",
                    subject: initializedSessionId ?? null,
                    payload: {
                        sessionIdPrefix: sessionIdPrefix(initializedSessionId),
                        protocolVersion: protocolVersion ?? null,
                        clientVersion: clientVersion ?? null,
                        clientCapabilities: clientCapabilities ?? null,
                        samplingSupported: Boolean(clientCapabilities?.sampling),
                        samplingToolsSupported: Boolean(clientCapabilities?.sampling?.tools),
                    },
                });
                const refreshTimer = setTimeout(() => {
                    try {
                        // Tool/resource registration happens before MCP initialization, so
                        // the SDK's registration-time list_changed notifications are not
                        // deliverable yet. Emit one revision signal after initialization so
                        // hosts refresh content-addressed Workspace App metadata following a
                        // Portable restart or same-version UI hotfix without manual reconnects.
                        initializedServer.sendToolListChanged();
                        initializedServer.sendResourceListChanged();
                    }
                    catch (error) {
                        logEvent(config.logging, "warn", "mcp_metadata_refresh_notification_failed", {
                            error: error instanceof Error ? error.message : String(error),
                        });
                    }
                }, 250);
                refreshTimer.unref?.();
            }
        }
        catch (error) {
            if (!isExpectedMcpPeerClose(error,req,res,peer.signal)) {
                logEvent(config.logging, "error", "mcp_request_error", {
                    requestId,
                    error: error instanceof Error ? error.message : String(error),
                });
                if (maySendMcpResponse(res)) {
                    sendJsonRpcError(res, 500, -32603, "Internal server error");
                }
            }
        }
        finally {
            peer.dispose();
            try {
                await closeUnregisteredMcpTransport(freshInitTransport);
            }
            catch (error) {
                if (!isExpectedMcpPeerClose(error,req,res,peer.signal))
                    logEvent(config.logging,"warn","mcp_unregistered_init_close_failed",{requestId});
            }
            finally {
                releaseInit?.();
            }
        }
    });
    let closePromise;
    agentRuntime.recover();
    return {
        app,
        config,
        localAgentProviders,
        processSessions,
        runtimeState,
        fileWatches,
        permissionRules,
        pluginManager,
        remoteAgents,
        attachAgentHttpServer: (httpServer) => remoteAgents.attachHttpServer(httpServer),
        close: () => {
            closePromise ??= (async () => {
                clearInterval(sessionCleanupTimer);
                clearInterval(healthTimer);
                await flushStreamHealth();
                governor.close();
                await dbReady.close();
                clearInterval(continuationProcessGuardTimer);
                continuationSupervisor.stop();
                await agentRuntime.close();
                await agentToolClient?.close();
                await agentToolServer?.close();
                clearInterval(continuationWakeHeartbeatTimer);
                for (const res of continuationWakeClients) {
                    try {
                        res.end();
                    }
                    catch {
                        // Best-effort shutdown only.
                    }
                }
                continuationWakeClients.clear();
                const results = await transports.closeAll();
                logSessionCloseResults("server_shutdown", results);
                fileWatches.close();
                await processSessions.shutdown({ preservePersistent: true });
                await remoteAgents.close();
                oauthProvider.close();
                workspaceStore.close?.();
                pluginManager.close();
                runtimeState.close();
                if (structuredRuntimeState === runtimeState) {
                    structuredRuntimeState = undefined;
                    continuationTaskContractsEnabled = false;
                }
            })();
            return closePromise;
        },
    };
}
async function isMainModule() {
    if (!process.argv[1])
        return false;
    const modulePath = await realpath(fileURLToPath(import.meta.url));
    const entrypointPath = await realpath(process.argv[1]);
    return modulePath === entrypointPath;
}
if (await isMainModule()) {
    const { app, config, close, localAgentProviders, processSessions, pluginManager, remoteAgents, attachAgentHttpServer } = createServer();
    const httpServer = app.listen(config.port, config.host, () => {
        console.log(`devspace listening on http://${config.host}:${config.port}/mcp`);
        console.log(`allowed roots: ${config.allowedRoots.join(", ")}`);
        console.log(`access profile: ${config.permissions.profile}`);
        console.log(`external paths: ${config.permissions.allowExternalPaths ? "allowed" : "workspace only"}`);
        console.log(`arbitrary commands: ${config.permissions.allowArbitraryCommands ? "allowed" : "coding workflow"}`);
        console.log(`interactive/persistent processes: ${config.permissions.allowInteractiveProcesses ? "enabled" : "disabled"}/${config.permissions.allowPersistentProcesses ? "enabled" : "disabled"}`);
        console.log(`recovered process records: ${processSessions.recoveredProcesses.length}`);
        console.log(`protocol/server version: ${DEVSPACE_PROTOCOL_VERSION}/${DEVSPACE_SERVER_VERSION}`);
        console.log(`plugins: ${pluginManager.list().filter((plugin) => plugin.enabled).length} enabled, ${pluginManager.list().length} cached`);
        console.log(`remote agents: ${remoteAgents.list().filter((agent) => agent.connected).length} connected, ${remoteAgents.list().length} enrolled`);
        console.log("auth: oauth owner-token flow required");
        console.log(`logging: ${config.logging.level} ${config.logging.format}`);
        console.log(`request logging: ${config.logging.requests ? "enabled" : "disabled"}`);
        console.log(`asset logging: ${config.logging.assets ? "enabled" : "disabled"}`);
        console.log(`trust proxy: ${config.logging.trustProxy ? "enabled" : "disabled"}`);
        const artifactDownloadStatus = !config.artifactsEnabled
            ? "disabled"
            : isArtifactDownloadSupportedPlatform()
                ? "enabled"
                : `unsupported on ${process.platform}`;
        console.log(`native artifact download: ${artifactDownloadStatus}`);
        if (config.subagents) {
            console.log(`subagent providers: ${formatLocalAgentProviderAvailabilitySummary(localAgentProviders)}`);
        }
    });
    attachAgentHttpServer(httpServer);
    let agentLanServer;
    try { agentLanServer=await startAgentLanGateway(config,remoteAgents); }
    catch(error) { console.warn("Agent LAN gateway unavailable; local MCP remains running:", error.message); }
    // Scheduled MCP startup must restore configured SSH reverse tunnels even
    // when the Electron UI is closed; this starts only detached supervisors.
    try {
        const portableRoot=resolve(config.stateDir,"..","..");
        const supervisor=resolve(portableRoot,"setup","ssh-reverse-tunnel.cjs");
        if(existsSync(supervisor))createRequire(import.meta.url)(supervisor).reconcile(portableRoot);
    }catch(error){console.warn("SSH reverse startup reconciliation unavailable:",error?.code||"error");}
    let shuttingDown = false;
    const shutdown = async () => {
        if (shuttingDown)
            return;
        shuttingDown = true;
        // WebSocket-upgraded connections are not drained by http.Server.close
        // itself. Begin closing every LAN listener, then close the shared Agent
        // manager (which closes active WebSockets) without awaiting the LAN
        // close callback first; otherwise graceful shutdown can deadlock.
        const lanClosed=agentLanServer?new Promise((resolve,reject)=>
            agentLanServer.close(error=>error?reject(error):resolve())):Promise.resolve();
        await Promise.all([shutdownHttpServer(httpServer, close),lanClosed]);
        process.exit(0);
    };
    const handleShutdown = () => {
        void shutdown().catch((error) => {
            console.error("devspace shutdown failed", error);
            process.exit(1);
        });
    };
    process.once("SIGINT", handleShutdown);
    process.once("SIGTERM", handleShutdown);
}

// Export pure response/preview helpers for packaged smoke tests. They do not
// bypass workspace path validation or expose server state.
export { collectWorkspacePreviews, nativeAttachmentContent, processToolResponse, redactDisplayArgv, reviewOperation, shouldAttachWidget, toolInvocationStatus, toolWidgetDescriptorMeta, workspaceAppAnchorUri, workspaceAppGenerationUri, workspaceAppHtml, workspaceAppResourceResult, workspaceAppResultMeta, workspaceAppUri };
