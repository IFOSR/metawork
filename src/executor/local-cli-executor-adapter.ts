import { verifyExecutorRuntimeHome } from './runtime-binding-verification.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { OperationActivityMonitor, type OperationHealth } from './operation-activity-monitor.js';
import type { RuntimePrivateConfigurationBinding } from '../configuration/types.js';
import { authorizedExecutorBindingFingerprint, type AuthorizedExecutorBinding } from '../core/authorized-executor-binding.js';
import type { ExecutorResult } from '../core/types.js';
import type { ExecutorAdapter, ExecutorInput, ExecutorProbeResult } from './adapter.js';
import { normalizeExecutorFailure, type ExecutorFailureContext } from './error-utils.js';
import { readCapturedWorkspacePaths } from '../execution/workspace-capture-spool.js';
import {
  processGroupOwnershipNow,
  reapProcessGroup,
  type ProcessGroupReapResult,
} from '../execution/process-group-reaper.js';
import type {
  HarnessActivitySignal,
  HarnessDriver,
  HarnessLaunchSpec,
} from './harness-driver.js';
import { safeHostEnvironment } from './harness-driver.js';
import { buildExecutorContextPrompt } from './prompt-builder.js';
import { readFileSync } from 'node:fs';
import { kernelFailure } from '../core/kernel-failure.js';
import {
  ToolStallFuse,
  TOOL_STALL_FACTS_FILE,
  describeToolStall,
  parseToolStallFact,
  toolStallFailureMessage,
  toolStallUnrecoverableMessage,
  type ToolStallFact,
} from './tool-stall-core.js';
import type { ExecutorAffordanceId } from '../routing/types.js';

const MAX_CAPTURE_BYTES = 16 * 1024 * 1024;
const DEFAULT_EXECUTOR_IDLE_TIMEOUT_MS = 300_000;
const DEFAULT_TERMINATION_GRACE_MS = 5_000;
/** Short grace for reaping what a settled Attempt left in its process group. */
const DEFAULT_RESIDUAL_GRACE_MS = 1_000;

export interface LocalCliChildProcessInput extends HarnessLaunchSpec {
  attemptId: string;
  executionBinding?: ExecutorInput['executionBinding'];
  idleTimeoutMs?: number;
  onLine?: (
    line: string,
    stream: 'stdout' | 'stderr',
  ) => HarnessActivitySignal | null | void;
  onHealth?: (observation: OperationHealth) => void;
  onRawChunk?: (chunk: Buffer | string, stream: 'stdout' | 'stderr') => void;
  /** Tool-call stall facts the Harness guard recorded during this Attempt. */
  onToolStall?: (fact: ToolStallFact) => void;
}

export interface LocalCliChildProcessResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  diagnostics?: LocalCliProcessDiagnostics;
}

export interface LocalCliProcessDiagnostics {
  startedAt: string;
  completedAt: string;
  lastStdoutAt: string | null;
  lastStderrAt: string | null;
  stdoutBytes: number;
  stderrBytes: number;
  terminationSource: 'process_exit' | 'process_error' | 'idle_watchdog' | 'abort';
  sigtermSentAt: string | null;
  sigkillSentAt: string | null;
  exitCode: number | null;
  /**
   * Processes the Attempt left running after its CLI exited, and what Runtime
   * did about them. Absent when the group was already empty (the normal case).
   */
  residualGroup?: ProcessGroupReapResult | null;
}

export interface LocalCliChildProcessRunner {
  run(input: LocalCliChildProcessInput): Promise<LocalCliChildProcessResult>;
  abort(attemptId?: string): void;
}

export interface LocalCliExecutorAdapterDependencies {
  agentClassId: string;
  driver: HarnessDriver;
  runtimeBinding: RuntimePrivateConfigurationBinding;
  authorizedBinding: AuthorizedExecutorBinding;
  modelId: string;
  executorAffordances?: readonly ExecutorAffordanceId[];
  attemptsRoot: string;
  idleTimeoutMs?: number;
  processRunner?: LocalCliChildProcessRunner;
}

type LocalCliSpawn = (
  command: string,
  args: string[],
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    stdio: ['ignore', 'pipe', 'pipe'];
    detached: boolean;
    windowsHide: boolean;
  },
) => ChildProcess;

export interface SpawnLocalCliChildProcessRunnerDependencies {
  spawnProcess?: LocalCliSpawn;
  hostEnvironment?: NodeJS.ProcessEnv;
  signalProcess?: (pid: number, signal: NodeJS.Signals) => void;
  terminationGraceMs?: number;
  /** Grace before SIGKILL when reaping processes an Attempt left behind. */
  residualGraceMs?: number;
  processGroupExists?: (pid: number) => boolean;
  probeOperation?: (pid: number, operationId: string) => Promise<{ state: 'active' | 'unknown' | 'unresponsive' | 'exited'; evidence: string }>;
}

export class LocalCliExecutorAdapter implements ExecutorAdapter {
  readonly name: string;
  readonly supportsContinuation = false;
  private readonly driver: HarnessDriver;
  private readonly runtimeBinding: RuntimePrivateConfigurationBinding;
  private readonly authorizedBinding: AuthorizedExecutorBinding;
  private readonly modelId: string;
  private readonly executorAffordances?: readonly ExecutorAffordanceId[];
  private readonly attemptsRoot: string;
  private readonly idleTimeoutMs: number;
  private readonly processRunner: LocalCliChildProcessRunner;
  private readonly activeAttempts = new Map<string, { cancelled: boolean }>();

  constructor(dependencies: LocalCliExecutorAdapterDependencies) {
    this.name = dependencies.agentClassId;
    this.driver = dependencies.driver;
    this.runtimeBinding = dependencies.runtimeBinding;
    this.authorizedBinding = dependencies.authorizedBinding;
    this.modelId = dependencies.modelId;
    this.executorAffordances = dependencies.executorAffordances;
    this.attemptsRoot = dependencies.attemptsRoot;
    this.idleTimeoutMs = dependencies.idleTimeoutMs ?? DEFAULT_EXECUTOR_IDLE_TIMEOUT_MS;
    this.processRunner = dependencies.processRunner ?? new SpawnLocalCliChildProcessRunner();
  }

  async execute(input: ExecutorInput): Promise<ExecutorResult> {
    const startedAt = Date.now();
    const executionBinding = input.executionBinding;
    if (!executionBinding) {
      return configurationFailure(
        'execution binding is required',
        'execution_binding_missing',
        startedAt,
      );
    }

    const fingerprint = authorizedExecutorBindingFingerprint(this.authorizedBinding);
    if (this.runtimeBinding.bindingFingerprint !== fingerprint
      || this.runtimeBinding.revisionId !== this.authorizedBinding.configurationRevision
      || this.name !== this.authorizedBinding.agentClassRef
      || (executionBinding.authorization && (
        executionBinding.authorization.bindingFingerprint !== fingerprint
        || authorizedExecutorBindingFingerprint({ ...executionBinding.authorization, permissionProfileRef: executionBinding.authorization.permissionProfileRef ?? '' }) !== fingerprint
      ))) {
      return configurationFailure('Executor authorization binding mismatch', 'executor_binding_mismatch', startedAt);
    }

    const cancellation = { cancelled: false };
    this.activeAttempts.set(executionBinding.attemptId, cancellation);
    // 技能硬约束在执行层落地：工序单声明的必需 Skill 必须真的在这个 attempt
    // 的物化清单里。绑定期的名字（准入期用的同一份事实）与 attempt 时刻解析
    // 出来的包可能不同 —— 包被删、被改名或解析失败时，Executor 会带着
    // 「名义技能」去跑一个「必须用该技能」的工序，只能靠自己编答案。
    // 这里 fail closed：绑定不成立，attempt 不启动，Router 换下一个候选。
    const requiredSkills = input.context.currentSubtask.requiredSkills ?? [];
    const carriedSkillNames = new Set((this.runtimeBinding.skillPackages ?? []).map(pkg => pkg.name));
    const missingSkills = requiredSkills.filter(skill => !carriedSkillNames.has(skill));
    if (missingSkills.length > 0) {
      this.activeAttempts.delete(executionBinding.attemptId);
      // scope 是 attempt 而不是 agent_class：这个 Executor 本身仍然可用，只是
      // 此刻拿不到某个技能包。把它按角色级故障下线会连累不需要该技能的子任务；
      // 绑定被排除后 Router 会换一个候选，最终失败也带着明确原因。
      return configurationFailure(
        `required skill package(s) are not available for this Executor: ${missingSkills.join(', ')}`,
        'skill_package_unavailable',
        startedAt,
        'attempt',
      );
    }
    try {
      const runtimeHome = await this.driver.materializeHome({
        attemptId: executionBinding.attemptId,
        revisionId: this.runtimeBinding.revisionId,
        agentClassId: this.name,
        bindingFingerprint: this.runtimeBinding.bindingFingerprint,
        attemptsRoot: this.attemptsRoot,
        environment: this.runtimeBinding.environment ?? {},
        evidenceToolsAvailable: Boolean(input.context.evidenceTools.binding),
        providerRef: this.authorizedBinding.providerRef,
        modelId: this.modelId,
        ...(this.runtimeBinding.skillPackages?.length
          ? { skillPackages: this.runtimeBinding.skillPackages }
          : {}),
        ...(this.executorAffordances
          ? { executorAffordances: this.executorAffordances }
          : {}),
      });
      if (cancellation.cancelled) return cancelledResult(startedAt);
      const sharedRead = input.context.workspaceContext.executionMode === 'conversation_git'
        && input.context.workspaceContext.accessMode === 'read';
      const scratchEnvironment: Record<string, string> = {};
      if (sharedRead) {
        for (const [key, directory] of [['TMPDIR', 'tmp'], ['XDG_CACHE_HOME', 'cache'], ['npm_config_cache', 'npm-cache'], ['PIP_CACHE_DIR', 'pip-cache']] as const) {
          const path = join(executionBinding.workspacePath, directory);
          await mkdir(path, {recursive: true});
          scratchEnvironment[key] = path;
        }
      }
      const launch = this.driver.buildLaunch({
        // 技能清单随 attempt 上下文一起下发：Executor 必须先知道这个角色带着
        // 哪些技能，才可能在该用技能的地方用它，而不是照着工序单去读工作区副本。
        prompt: buildExecutorContextPrompt(input, this.runtimeBinding.skillPackages ?? []),
        cwd: !sharedRead && input.context.workspaceContext.accessMode !== 'write'
          && input.context.workspaceContext.readOnlySourcePath
          ? input.context.workspaceContext.readOnlySourcePath
          : executionBinding.workspacePath,
        runtimeHomePath: runtimeHome.homePath,
        executionTarget: 'host',
        // A normal Attempt is always a full Harness execution. The Runtime's
        // access mode remains a filesystem/prompt boundary; it must not remove
        // the Harness shell tool before the Executor can inspect or run the
        // target. Response-only correction has its own explicit entrypoint.
        responseOnly: false,
        workspaceAccess: input.context.workspaceContext.accessMode,
        writableScratch: sharedRead,
        ...(this.executorAffordances
          ? { executorAffordances: this.executorAffordances }
          : {}),
        providerRef: this.authorizedBinding.providerRef,
        modelId: this.modelId,
        ...(input.context.currentSubtask.requiredCapabilities.length > 0
          ? { requiredCapabilities: input.context.currentSubtask.requiredCapabilities }
          : {}),
      });
      await this.verifyRuntimeHome(runtimeHome.homePath);
      if ((input.context.workspaceContext.accessMode === 'write' && launch.cwd !== executionBinding.workspacePath)
        || input.context.identity.attemptId !== executionBinding.attemptId
        || input.context.workspaceContext.workingDirectory !== executionBinding.workspacePath) {
        return configurationFailure('Executor workspace or attempt binding mismatch', 'executor_workspace_mismatch', startedAt);
      }
      if (this.runtimeBinding.manifest) {
        const probe = await this.driver.probe();
        if (!probe.available) return configurationFailure('Executor program verification failed', 'executor_program_unavailable', startedAt);
        const manifest = {
          attemptId: executionBinding.attemptId, bindingFingerprint: fingerprint,
          configurationRevision: this.runtimeBinding.revisionId,
          ...this.runtimeBinding.manifest, program: launch.command, version: probe.detail ?? null,
          tools: this.executorAffordances ?? [], workspacePath: launch.cwd, inputsPath: executionBinding.inputsPath,
          requiredCapabilities: input.context.currentSubtask.requiredCapabilities,
          sourcePath: executionBinding.sourcePath, handoffsPath: executionBinding.handoffsPath,
          networkBoundary: executionBinding.controlNetwork,
          contextHash: createHash('sha256').update(JSON.stringify(input.context)).digest('hex'),
          environmentKeys: Object.keys(this.runtimeBinding.environment ?? {}).sort(),
        };
        await writeFile(join(dirname(runtimeHome.homePath), 'runtime-manifest.json'),
          JSON.stringify(manifest, null, 2), { mode: 0o600 });
      }
      if (cancellation.cancelled) return cancelledResult(startedAt);
      let streamedOutput: string | null = null;
      let lastStep: string | undefined;
      const stallFuse = new ToolStallFuse();
      const toolStallFacts: ToolStallFact[] = [];
      /** Set once a stall proved unrecoverable inside this Attempt. */
      let stallFailure: string | null = null;
      const operationCheckpoints = new Map<string, string>();
      const streamTracker = this.driver.createResultStreamTracker?.();
      const rawResult = await this.processRunner.run({
        attemptId: executionBinding.attemptId,
        executionBinding,
        command: launch.command,
        args: [...launch.args],
        cwd: launch.cwd,
        idleTimeoutMs: this.idleTimeoutMs,
        environment: {
          ...this.runtimeBinding.environment,
          ...runtimeHome.environment,
          ...launch.environment,
          ...scratchEnvironment,
          METACLAW_ATTEMPT_ID: executionBinding.attemptId,
          METACLAW_CAPABILITY_MCP_URL: executionBinding.capabilityBinding?.mcpUrl ?? '',
          METACLAW_CAPABILITY_URL: executionBinding.capabilityBinding?.jsonUrl ?? '',
          METACLAW_CAPABILITY_USE_URL: executionBinding.capabilityBinding?.useUrl ?? '',
          METACLAW_CAPABILITY_TOKEN: executionBinding.capabilityBinding?.bearerToken ?? '',
          METACLAW_EVIDENCE_MCP_URL: input.context.evidenceTools.binding?.mcpUrl ?? '',
          METACLAW_EVIDENCE_JSON_URL: input.context.evidenceTools.binding?.jsonUrl ?? '',
          METACLAW_EVIDENCE_TOKEN: input.context.evidenceTools.binding?.bearerToken ?? '',
          METACLAW_INPUTS_PATH: executionBinding.inputsPath,
          ...(input.context.workspaceContext.accessMode !== 'write' && input.context.workspaceContext.readOnlySourcePath
            ? { METACLAW_READ_ONLY_WORKSPACE: input.context.workspaceContext.readOnlySourcePath }
            : {}),
          METACLAW_IMAGE_OPERATION: input.context.currentSubtask.requiredCapabilities.includes('image-editing')
            ? 'editing'
            : 'generation',
        },
        onLine: (line, stream) => {
          streamTracker?.observe({ line, stream });
          const resultLine = this.driver.parseResultLine?.({ line, stream });
          if (resultLine !== null && resultLine !== undefined) {
            streamedOutput = resultLine;
          }
          const activity = this.driver.parseActivityLine?.({ line, stream });
          const repeated = activity?.type === 'operation_progress' && activity.checkpoint !== undefined
            && operationCheckpoints.get(activity.operationId) === activity.checkpoint;
          if (activity?.type === 'operation_finished') operationCheckpoints.delete(activity.operationId);
          else if (activity?.checkpoint !== undefined) operationCheckpoints.set(activity.operationId, activity.checkpoint);
          const progress = repeated ? null : this.driver.parseProgressLine?.({ line, stream });
          if (progress) {
            // Keep the last reported step so a failure can name where it happened.
            const excerpt = progress.text.replace(/\s+/gu, ' ').trim();
            if (excerpt) lastStep = excerpt.slice(0, 200);
            input.onProgress?.(progress);
          }
          const usage = this.driver.parseUsageLine?.({ line, stream });
          if (usage) input.onUsage?.({
            ...usage,
            agentClassRef: this.name,
            providerRef: this.authorizedBinding.providerRef,
            modelId: this.modelId,
          });
          return this.driver.parseActivityLine
            ? activity
            : (progress ? { type: 'operation_progress' as const, operationId: 'process',
              checkpoint: createHash('sha256').update(line).digest('hex') } : null);
        },
        onHealth: observation => input.onProgress?.({
          kind: 'status', operationHealth: observation,
          text: operationHealthText(observation),
        }),
        onToolStall: fact => {
          toolStallFacts.push(fact);
          // Attribution is a durable progress fact, not a health observation:
          // users must be able to see which call stalled and what was done.
          input.onProgress?.({ kind: 'status', text: describeToolStall(fact) });
          if (stallFailure) return;
          if (fact.event === 'stalled') {
            // The call owns no provable process group, so it cannot be
            // interrupted. Waiting longer would hang the Attempt silently.
            stallFailure = toolStallUnrecoverableMessage(fact);
            this.processRunner.abort(executionBinding.attemptId);
            return;
          }
          const decision = stallFuse.record();
          if (!decision.tripped) return;
          stallFailure = toolStallFailureMessage({ interruptions: decision.count, last: fact });
          this.processRunner.abort(executionBinding.attemptId);
        },
        onRawChunk: (chunk, stream) => input.onRawOutput?.(Buffer.from(chunk), stream),
      });
      const streamSnapshot = streamTracker?.snapshot();
      if (streamSnapshot?.output) streamedOutput = streamSnapshot.output;
      const parsedResult = this.driver.parseResult(streamedOutput === null
        ? rawResult
        : { ...rawResult, streamedOutput });
      const result = streamSnapshot?.provisional && parsedResult.success
        ? {
            success: false as const,
            output: streamSnapshot.output ?? '',
            error: 'Harness adapter assistant response stream ended before completion',
          }
        : parsedResult;
      const exitCode = rawResult.exitCode ?? (result.success ? 0 : 1);
      // File-tool capture channel: the Pi extension writes beside the attempt
      // home, so the Runtime can attribute Executor writes even without Git.
      const workspaceCaptures = await readCapturedWorkspacePaths(
        join(runtimeHome.environment.HOME ?? '', '.metaclaw-workspace-captures.jsonl'),
        launch.cwd,
      ).catch(() => []);
      const diagnostics = {
        providerRef: this.authorizedBinding.providerRef,
        modelId: this.modelId,
        process: rawResult.diagnostics ?? null,
        harness: streamSnapshot?.diagnostics ?? null,
        provisionalOutput: streamSnapshot?.provisional ?? false,
        workspaceCaptures,
        ...(toolStallFacts.length > 0 ? { toolStalls: toolStallFacts } : {}),
      };
      if (stallFailure) {
        // The Attempt stopped because its own tool calls kept stalling. That is
        // an honest failure the user re-runs, not a cancellation.
        return {
          success: false,
          output: result.output,
          error: stallFailure,
          failure: normalizeExecutorFailure(stallFailure, false, this.failurePassthrough(input)),
          exitCode: rawResult.exitCode ?? 1,
          durationMs: Date.now() - startedAt,
          diagnostics,
        };
      }
      if (cancellation.cancelled) {
        return { ...cancelledResult(startedAt), output: result.output, diagnostics };
      }
      if (result.success) {
        return {
          success: true,
          output: result.output,
          exitCode,
          durationMs: Date.now() - startedAt,
          diagnostics,
        };
      }
      return {
        success: false,
        output: result.output,
        error: result.error,
        failure: normalizeExecutorFailure(result.error, false, this.failurePassthrough(input, {
          ...(!result.success && result.errorDetail ? { detail: result.errorDetail } : {}),
          ...(lastStep ? { step: lastStep } : {}),
        })),
        exitCode,
        durationMs: Date.now() - startedAt,
        diagnostics,
      };
    } catch (error) {
      if (cancellation.cancelled) return cancelledResult(startedAt);
      const message = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        output: '',
        error: message,
        failure: normalizeExecutorFailure(message, false, this.failurePassthrough(input)),
        exitCode: 1,
        durationMs: Date.now() - startedAt,
      };
    } finally {
      this.activeAttempts.delete(executionBinding.attemptId);
    }
  }

  /**
   * Passthrough facts attached to every Executor failure: which Executor,
   * provider and step produced it. Raw text stays in `summary`/`detail`.
   */
  private failurePassthrough(
    input: ExecutorInput,
    extra: { detail?: string; step?: string } = {},
  ): ExecutorFailureContext {
    return {
      ...(extra.detail ? { detail: extra.detail } : {}),
      ...(extra.step ? { step: extra.step } : {}),
      origin: 'executor',
      stage: 'attempt',
      actor: {
        agentClassRef: this.authorizedBinding.agentClassRef,
        harnessRef: this.authorizedBinding.harnessRef,
        providerRef: this.authorizedBinding.providerRef,
        modelRef: this.authorizedBinding.modelRef,
        attemptId: input.context.identity.attemptId,
        subtaskId: input.context.identity.subtaskId,
      },
    };
  }

  private async verifyRuntimeHome(homePath: string): Promise<void> {
    await verifyExecutorRuntimeHome({ runtimeBinding: this.runtimeBinding, authorizedBinding: this.authorizedBinding,
      driverId: this.driver.id, modelId: this.modelId, homePath });
  }

  async executeResponseOnly(input: {
    attemptId?: string;
    prompt: string;
    maxBytes: number;
  }): Promise<ExecutorResult> {
    const startedAt = Date.now();
    if (!this.driver.supportsResponseOnly) {
      return configurationFailure(
        'Harness driver does not support response-only correction',
        'response_only_unsupported',
        startedAt,
      );
    }

    const attemptId = input.attemptId ?? `response-only-${randomUUID()}`;
    try {
      const runtimeHome = await this.driver.materializeHome({
        attemptId,
        revisionId: this.runtimeBinding.revisionId,
        agentClassId: this.name,
        bindingFingerprint: this.runtimeBinding.bindingFingerprint,
        attemptsRoot: this.attemptsRoot,
        environment: this.runtimeBinding.environment ?? {},
        providerRef: this.authorizedBinding.providerRef,
        modelId: this.modelId,
        ...(this.runtimeBinding.skillPackages?.length
          ? { skillPackages: this.runtimeBinding.skillPackages }
          : {}),
      });
      const launch = this.driver.buildLaunch({
        prompt: input.prompt,
        cwd: runtimeHome.homePath,
        runtimeHomePath: runtimeHome.homePath,
        executionTarget: 'host',
        providerRef: this.authorizedBinding.providerRef,
        modelId: this.modelId,
        responseOnly: true,
        workspaceAccess: 'read',
      });
      await this.verifyRuntimeHome(runtimeHome.homePath);
      const rawResult = await this.processRunner.run({
        attemptId,
        command: launch.command,
        args: [...launch.args],
        cwd: launch.cwd,
        idleTimeoutMs: this.idleTimeoutMs,
        environment: {
          ...this.runtimeBinding.environment,
          ...runtimeHome.environment,
          ...launch.environment,
        },
      });
      const parsed = this.driver.parseResult(rawResult);
      const exitCode = rawResult.exitCode ?? (parsed.success ? 0 : 1);
      if (Buffer.byteLength(parsed.output, 'utf8') > input.maxBytes) {
        const message = `response-only correction exceeded ${input.maxBytes} bytes`;
        return {
          success: false,
          output: '',
          error: message,
          failure: normalizeExecutorFailure(message),
          exitCode,
          durationMs: Date.now() - startedAt,
        };
      }
      return {
        ...parsed,
        exitCode,
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        output: '',
        error: message,
        failure: normalizeExecutorFailure(message),
        exitCode: 1,
        durationMs: Date.now() - startedAt,
      };
    }
  }

  async probe(): Promise<ExecutorProbeResult> {
    try {
      const result = await this.driver.probe();
      if (result.available) return { available: true, failure: null };
      const summary = result.detail?.trim() || `Harness driver is unavailable: ${this.driver.id}`;
      return {
        available: false,
        failure: kernelFailure({ kind: 'configuration', scope: 'agent_class',
          code: 'executor_program_unavailable', summary }),
      };
    } catch (error) {
      const summary = error instanceof Error ? error.message : String(error);
      return {
        available: false,
        failure: normalizeExecutorFailure(summary),
      };
    }
  }

  abort(attemptId?: string): void {
    for (const [id, state] of this.activeAttempts) {
      if (!attemptId || id === attemptId) state.cancelled = true;
    }
    this.processRunner.abort(attemptId);
  }
}

export class SpawnLocalCliChildProcessRunner implements LocalCliChildProcessRunner {
  private readonly activeProcesses = new Map<string, {
    child: ChildProcess;
    abort(): void;
  }>();
  private readonly spawnProcess: LocalCliSpawn;
  private readonly hostEnvironment: NodeJS.ProcessEnv;
  private readonly signalProcess: (pid: number, signal: NodeJS.Signals) => void;
  private readonly terminationGraceMs: number;
  private readonly residualGraceMs: number;
  private readonly probeOperation: NonNullable<SpawnLocalCliChildProcessRunnerDependencies['probeOperation']>;
  private readonly processGroupExists: (pid: number) => boolean;

  constructor(dependencies: SpawnLocalCliChildProcessRunnerDependencies = {}) {
    this.spawnProcess = dependencies.spawnProcess ?? spawn;
    this.hostEnvironment = dependencies.hostEnvironment ?? process.env;
    this.signalProcess = dependencies.signalProcess ?? process.kill;
    this.terminationGraceMs = dependencies.terminationGraceMs ?? DEFAULT_TERMINATION_GRACE_MS;
    this.residualGraceMs = dependencies.residualGraceMs ?? DEFAULT_RESIDUAL_GRACE_MS;
    this.processGroupExists = dependencies.processGroupExists ?? (pid => {
      try { process.kill(-pid, 0); return true; }
      catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
    });
    this.probeOperation = dependencies.probeOperation ?? (async pid => {
      try {
        process.kill(pid, 0);
        return { state: 'unknown', evidence: 'Process exists; no operation response or progress evidence. Silence does not prove death.' };
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ESRCH'
          ? { state: 'exited', evidence: 'Operating system reports that the process no longer exists' }
          : { state: 'unknown', evidence: 'Process status could not be checked' };
      }
    });
  }

  run(input: LocalCliChildProcessInput): Promise<LocalCliChildProcessResult> {
    if (this.activeProcesses.has(input.attemptId)) {
      return Promise.reject(new Error(`local CLI attempt is already running: ${input.attemptId}`));
    }

    return new Promise(resolve => {
      // Real wall clock (not a patched timer) so ownership of the group is
      // provable even when a test framework fakes time.
      const groupCreatedAtMs = processGroupOwnershipNow();
      const child = this.spawnProcess(input.command, input.args, {
        cwd: input.cwd,
        env: {
          ...safeHostEnvironment(this.hostEnvironment),
          ...input.environment,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
      const startedAt = new Date().toISOString();
      let stdout: Buffer = Buffer.alloc(0);
      let stderr: Buffer = Buffer.alloc(0);
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let lastStdoutAt: string | null = null;
      let lastStderrAt: string | null = null;
      let stdoutLineBuffer = '';
      let stderrLineBuffer = '';
      let settled = false;
      let terminationSource: LocalCliProcessDiagnostics['terminationSource'] = 'process_exit';
      let sigtermSentAt: string | null = null;
      let sigkillSentAt: string | null = null;
      let idleTimer: NodeJS.Timeout | null = null;
      let stallTimer: NodeJS.Timeout | null = null;
      let stallFactsOffset = 0;
      let forceKillTimer: NodeJS.Timeout | null = null;
      let groupCleanupTimer: NodeJS.Timeout | null = null;
      let residualGroup: ProcessGroupReapResult | null = null;
      const monitor = new OperationActivityMonitor({
        quietMs: input.idleTimeoutMs ?? DEFAULT_EXECUTOR_IDLE_TIMEOUT_MS,
        probe: operation => child.pid ? this.probeOperation(child.pid, operation)
          : Promise.resolve({ state: 'unknown', evidence: 'Process identity unavailable' }),
        onHealth: observation => input.onHealth?.(observation),
      });
      const signalChild = (signal: NodeJS.Signals) => {
        const pid = child.pid;
        if (!pid) return;
        try {
          this.signalProcess(process.platform === 'win32' ? pid : -pid, signal);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
        }
      };
      const clearWatchdogs = () => {
        if (idleTimer) clearTimeout(idleTimer);
        if (stallTimer) clearTimeout(stallTimer);
        if (forceKillTimer) clearTimeout(forceKillTimer);
        if (groupCleanupTimer) clearInterval(groupCleanupTimer);
        idleTimer = null;
        stallTimer = null;
        forceKillTimer = null;
        groupCleanupTimer = null;
        monitor.dispose();
      };
      const finish = (exitCode: number | null) => {
        if (settled) return;
        settled = true;
        clearWatchdogs();
        if (stdoutLineBuffer.trim()) input.onLine?.(stdoutLineBuffer, 'stdout');
        if (stderrLineBuffer.trim()) input.onLine?.(stderrLineBuffer, 'stderr');
        if (this.activeProcesses.get(input.attemptId)?.child === child) {
          this.activeProcesses.delete(input.attemptId);
        }
        resolve({
          exitCode,
          stdout: decodeBoundedCapture(stdout),
          stderr: decodeBoundedCapture(stderr),
          diagnostics: {
            startedAt,
            completedAt: new Date().toISOString(),
            lastStdoutAt,
            lastStderrAt,
            stdoutBytes,
            stderrBytes,
            terminationSource,
            sigtermSentAt,
            sigkillSentAt,
            exitCode,
            ...(residualGroup ? { residualGroup } : {}),
          },
        });
      };
      const resetIdleWatchdog = () => {
        if (idleTimer || settled || terminationSource === 'abort') return;
        idleTimer = setInterval(() => monitor.tick(), Math.min(1000, input.idleTimeoutMs ?? 1000));
        idleTimer.unref();
      };
      /**
       * The Harness guard records tool-call stalls beside its home. Reading that
       * file is how the Attempt learns which call stalled, how long it was
       * silent and whether the interruption actually happened.
       */
      const pollToolStallFacts = () => {
        const factsPath = input.environment?.METACLAW_TOOL_STALL_FACTS;
        if (!factsPath) return;
        let content: string;
        try {
          content = readFileSync(factsPath, 'utf8');
        } catch {
          return;
        }
        if (content.length <= stallFactsOffset) {
          // A truncated or rewritten file restarts observation from its head.
          if (content.length < stallFactsOffset) stallFactsOffset = 0;
          else return;
        }
        const chunk = content.slice(stallFactsOffset);
        const lastBreak = chunk.lastIndexOf('\n');
        if (lastBreak < 0) return;
        stallFactsOffset += lastBreak + 1;
        for (const line of chunk.slice(0, lastBreak).split('\n')) {
          const fact = parseToolStallFact(line);
          if (fact) input.onToolStall?.(fact);
        }
      };
      const startStallWatch = () => {
        if (stallTimer || settled || !input.onToolStall) return;
        stallTimer = setInterval(pollToolStallFacts, 1_000);
        stallTimer.unref();
      };
      const emitLine = (line: string, stream: 'stdout' | 'stderr') => {
        const activity = input.onLine?.(line, stream);
        if (activity) monitor.observe(activity);
        else if (!input.onLine && line.trim()) {
          monitor.observe({ type: 'operation_progress', operationId: 'process', checkpoint: line });
        }
      };
      const appendStdout = (chunk: Buffer | string) => {
        resetIdleWatchdog();
        stdoutBytes += Buffer.byteLength(chunk);
        lastStdoutAt = new Date().toISOString();
        input.onRawChunk?.(chunk, 'stdout');
        stdout = appendBoundedTail(stdout, chunk);
        stdoutLineBuffer = emitCompleteLines(
          stdoutLineBuffer,
          chunk,
          line => emitLine(line, 'stdout'),
        );
      };
      const appendStderr = (chunk: Buffer | string) => {
        resetIdleWatchdog();
        stderrBytes += Buffer.byteLength(chunk);
        lastStderrAt = new Date().toISOString();
        input.onRawChunk?.(chunk, 'stderr');
        stderr = appendBoundedTail(stderr, chunk);
        stderrLineBuffer = emitCompleteLines(
          stderrLineBuffer,
          chunk,
          line => emitLine(line, 'stderr'),
        );
      };

      child.stdout?.on('data', appendStdout);
      child.stderr?.on('data', appendStderr);
      child.once('error', error => {
        terminationSource = 'process_error';
        appendStderr(error instanceof Error ? error.message : String(error));
        finish(null);
      });
      child.once('exit', code => {
        if (terminationSource !== 'abort' || process.platform === 'win32' || !child.pid) {
          // A settled Attempt owns its process group too: anything the Executor
          // left running (browser, watcher, dev server) would otherwise survive
          // as an orphan with no owner, no projection and an occupied port.
          if (process.platform === 'win32' || !child.pid) { finish(code); return; }
          void reapProcessGroup({
            pgid: child.pid,
            graceMs: this.residualGraceMs,
            sinceMs: groupCreatedAtMs,
          })
            .then(result => {
              if (result.signalled !== 'none' || result.members.length > 0) residualGroup = result;
            })
            .catch(() => undefined)
            .finally(() => finish(code));
          return;
        }
        const processGroupExists = () => this.processGroupExists(child.pid!);
        if (!processGroupExists()) { finish(code); return; }
        // A parent can exit on SIGTERM while a worker ignores it. Retain capacity
        // and the SIGKILL grace timer until the inherited group has really gone.
        groupCleanupTimer = setInterval(() => { if (!processGroupExists()) finish(code); }, 25);
      });
      this.activeProcesses.set(input.attemptId, {
        child,
        abort: () => {
          if (settled || terminationSource === 'abort') return;
          clearWatchdogs();
          terminationSource = 'abort';
          sigtermSentAt = new Date().toISOString();
          signalChild('SIGTERM');
          forceKillTimer = setTimeout(() => {
            sigkillSentAt = new Date().toISOString();
            signalChild('SIGKILL');
            // Keep the attempt occupied until the child exit is observed.
          }, this.terminationGraceMs);
          forceKillTimer.unref();
        },
      });
      resetIdleWatchdog();
      startStallWatch();
    });
  }

  abort(attemptId?: string): void {
    const processes = attemptId
      ? [this.activeProcesses.get(attemptId)].filter(
          (entry): entry is { child: ChildProcess; abort(): void } => Boolean(entry),
        )
      : [...this.activeProcesses.values()];
    for (const activeProcess of processes) activeProcess.abort();
  }
}

function cancelledResult(startedAt: number): ExecutorResult {
  return {
    success: false,
    interrupted: true,
    output: '',
    error: 'Executor attempt cancelled',
    exitCode: 130,
    durationMs: Date.now() - startedAt,
  };
}

function appendBoundedTail(current: Buffer, chunk: Buffer | string): Buffer {
  const incoming = Buffer.from(chunk);
  if (incoming.length >= MAX_CAPTURE_BYTES) {
    return incoming.subarray(incoming.length - MAX_CAPTURE_BYTES);
  }
  const retainedBytes = MAX_CAPTURE_BYTES - incoming.length;
  const retained = current.length > retainedBytes
    ? current.subarray(current.length - retainedBytes)
    : current;
  return Buffer.concat([retained, incoming]);
}

function decodeBoundedCapture(value: Buffer): string {
  let start = 0;
  while (start < value.length && (value[start]! & 0xc0) === 0x80) start += 1;
  return value.subarray(start).toString('utf8');
}

function emitCompleteLines(
  current: string,
  chunk: Buffer | string,
  emit: (line: string) => void,
): string {
  const combined = current + Buffer.from(chunk).toString('utf8');
  const lines = combined.split(/\r?\n/u);
  const remainder = lines.pop() ?? '';
  for (const line of lines) {
    if (line.trim()) emit(line);
  }
  return remainder;
}

function configurationFailure(
  message: string,
  code: string,
  startedAt: number,
  scope: 'attempt' | 'agent_class' = 'agent_class',
): ExecutorResult {
  return {
    success: false,
    output: '',
    error: message,
    failure: {
      kind: 'configuration',
      scope,
      code,
      summary: message,
    },
    exitCode: 1,
    durationMs: Date.now() - startedAt,
  };
}

function operationHealthText(observation: OperationHealth): string {
  const labels: Record<OperationHealth['state'], string> = {
    active: '已恢复实际活动', waiting: '暂无新进展', checking: '持续无活动，正在检查执行状态',
    unknown: '执行状态待确认：暂无可验证的工作状态；可继续等待或取消任务',
    unresponsive: '操作健康检查未响应，状态待处理', exited: '检测到执行进程退出，正在收集结果',
  };
  return `${labels[observation.state]}（${observation.operationId}）`;
}
