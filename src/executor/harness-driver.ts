import { redactSensitiveText } from '../utils/redact-sensitive-text.js';
import type { ExecutorAffordanceId } from '../routing/types.js';
import type { HarnessExecutionProtocolId } from '../configuration/types.js';

export interface HarnessProbeResult {
  available: boolean;
  detail?: string;
}

export interface HarnessResultInput {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  streamedOutput?: string | null;
}

export interface HarnessProgressLineInput {
  stream: 'stdout' | 'stderr';
  line: string;
}

export interface HarnessProgressEvent {
  kind: 'status' | 'log' | 'skill';
  text: string;
}

export interface HarnessUsageCounter {
  /**
   * `model_tokens` for Provider calls. A billed third-party tool (for example a
   * search API the Executor invoked) reports its own metered resource and unit;
   * the metering normalizer validates the resource against `USAGE_RESOURCES`.
   */
  readonly resource: 'model_tokens' | 'search' | 'tool_request';
  readonly metric: string;
  readonly unit: 'token' | 'request';
  readonly kind: 'delta' | 'cumulative';
  readonly value: string;
  readonly subsetOf?: string;
}

export interface HarnessUsageEvent {
  /** Adapter observation time, not a claimed Provider timestamp. */
  readonly occurredAtUtc?: string;
  readonly providerResponseId?: string | null;
  readonly sourceEventKey: string;
  readonly callId: string;
  readonly agentClassRef?: string | null;
  readonly providerRef?: string | null;
  readonly modelId?: string | null;
  readonly counters: readonly HarnessUsageCounter[];
  readonly missing?: readonly {
    readonly resource: 'model_tokens';
    readonly metric: string;
    readonly unit: 'token';
  }[];
}

export interface HarnessActivitySignal {
  type: 'operation_started' | 'operation_finished' | 'operation_progress';
  operationId: string;
  checkpoint?: string;
}

export interface HarnessResultStreamSnapshot {
  output: string | null;
  provisional: boolean;
  diagnostics: {
    lastEventKind: string | null;
    turnIndex: number | null;
    assistantStreamOpen: boolean;
    safeTextBytes: number;
  };
}

export interface HarnessResultStreamTracker {
  observe(input: HarnessProgressLineInput): void;
  snapshot(): HarnessResultStreamSnapshot;
}

export type HarnessExecutorResult =
  | { success: true; output: string }
  | {
      success: false;
      output: string;
      error: string;
      /** Harness stderr tail kept for passthrough; never a replacement for `error`. */
      errorDetail?: string;
    };

export interface HarnessLaunchInput {
  prompt: string;
  cwd: string;
  runtimeHomePath: string;
  providerRef?: string;
  modelId?: string;
  responseOnly?: boolean;
  /** Workspace capability exposed to the harness. */
  workspaceAccess?: 'read' | 'execute' | 'write';
  /** Business input is read-only; cwd is an attempt-owned writable scratch. */
  writableScratch?: boolean;
  /** Executor-owned affordances used to register the Harness tool surface. */
  executorAffordances?: readonly ExecutorAffordanceId[];
  requiredCapabilities?: readonly string[];
  executionTarget?: 'host';
}

export interface HarnessLaunchSpec {
  command: string;
  args: string[];
  cwd: string;
  environment: Record<string, string>;
}

export interface RuntimeHomeInput {
  attemptId: string;
  revisionId: string;
  agentClassId: string;
  executorAffordances?: readonly ExecutorAffordanceId[];
  evidenceToolsAvailable?: boolean;
  bindingFingerprint: string;
  attemptsRoot: string;
  environment: Record<string, string>;
  /** Attempt model binding. Pi drivers seed it into the copied home settings:
   *  the vendored Planner CLI denies `--provider`/`--model` client flags. */
  providerRef?: string;
  modelId?: string;
  /**
   * Skill 包物化清单。每个条目被拷贝到 `<homePath>/.pi/agent/skills/<name>/`。
   *
   * 落在 Pi 的 user scope（`<PI_CODING_AGENT_DIR>/skills`，默认
   * `~/.pi/agent/skills`）而不是项目 scope：user scope 不需要 project trust
   */
  skillPackages?: readonly { name: string; rootPath: string }[];
}

export interface MaterializedRuntimeHome {
  homePath: string;
  environment: Record<string, string>;
}

export type ProbeCommandRunner = (
  command: string,
  args: readonly string[],
) => Promise<{ code: number; stdout: string; stderr: string }>;

export interface HarnessDriver {
  readonly id: string;
  readonly executionProtocols: readonly HarnessExecutionProtocolId[];
  readonly supportsContinuation?: boolean;
  readonly supportsResponseOnly?: boolean;
  /** Can consume the attempt-scoped evidence and upstream-result service. */
  readonly supportsEvidenceTools?: boolean;
  probe(): Promise<HarnessProbeResult>;
  materializeHome(input: RuntimeHomeInput): Promise<MaterializedRuntimeHome>;
  buildLaunch(input: HarnessLaunchInput): HarnessLaunchSpec;
  parseResult(input: HarnessResultInput): HarnessExecutorResult;
  createResultStreamTracker?(): HarnessResultStreamTracker;
  parseResultLine?(input: HarnessProgressLineInput): string | null;
  parseProgressLine?(input: HarnessProgressLineInput): HarnessProgressEvent | null;
  /**
   * Parse only provider-reported usage records. Display/progress events are
   * deliberately not usage evidence.
   */
  parseUsageLine?(input: HarnessProgressLineInput): HarnessUsageEvent | null;
  parseActivityLine?(input: HarnessProgressLineInput): HarnessActivitySignal | null;
}

/** Whitelists the host variables an Executor child process may inherit. */
export function safeHostEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const allowed = [
    'COMSPEC',
    'LANG',
    'LC_ALL',
    'PATH',
    'PATHEXT',
    'SystemRoot',
    'TEMP',
    'TMP',
    'TMPDIR',
    // Embedded Python helpers must not create mutable __pycache__ files in
    // the signed Desktop payload after launch.
    'PYTHONDONTWRITEBYTECODE',
    // Windows toolchains locate global config and install roots through these;
    // without them git and npm silently misbehave inside Executor attempts.
    'ALLUSERSPROFILE',
    'APPDATA',
    'HOMEDRIVE',
    'HOMEPATH',
    'LOCALAPPDATA',
    'PROGRAMFILES',
    'USERPROFILE',
  ] as const;
  return Object.fromEntries(allowed.flatMap(key => {
    const value = environment[key];
    return value ? [[key, value]] : [];
  }));
}

export function emptyToUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function normalizeHarnessResult(input: HarnessResultInput): HarnessExecutorResult {
  const output = input.streamedOutput?.trim() || input.stdout.trim();
  if (input.exitCode === 0) return { success: true, output };
  const stderr = input.stderr.trim();
  return {
    success: false,
    output: input.streamedOutput?.trim() ?? '',
    error: redactSensitiveText(stderr || `process exited with code ${input.exitCode ?? 'unknown'}`),
    ...(stderr ? { errorDetail: redactSensitiveText(stderr) } : {}),
  };
}

/**
 * Extracts the harness's own structured failure message from a JSONL stream.
 *
 * Codex reports the real cause (`turn.failed` / stream `error` events, e.g. a
 * provider 403 with the account balance) on stdout, while stderr only carries
 * startup notices. Reading the stream keeps the passthrough faithful.
 */
export function structuredStreamFailure(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const events = parseJsonLines(raw);
  for (const event of [...events].reverse()) {
    if (event.type !== 'turn.failed') continue;
    const message = (event.error as { message?: unknown } | undefined)?.message;
    if (typeof message === 'string' && message.trim()) return redactSensitiveText(message.trim());
  }
  for (const event of [...events].reverse()) {
    if (event.type !== 'error') continue;
    if (typeof event.message === 'string' && event.message.trim()) {
      return redactSensitiveText(event.message.trim());
    }
  }
  return undefined;
}

export function parseJsonLine(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export function parseJsonLines(value: string): Record<string, unknown>[] {
  return value.split(/\r?\n/u)
    .map(parseJsonLine)
    .filter((entry): entry is Record<string, unknown> => entry !== null);
}

export function safeHarnessName(value: unknown): string {
  const normalized = typeof value === 'string'
    ? value.trim().replace(/[^A-Za-z0-9_.:-]+/gu, '_')
    : '';
  return normalized.slice(0, 120) || 'unknown';
}

export function assistantMessageText(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const message = value as Record<string, unknown>;
  if (message.role !== 'assistant') return null;
  if (typeof message.text === 'string' && message.text.trim()) return message.text.trim();
  if (!Array.isArray(message.content)) return null;
  const text = message.content
    .filter((item): item is Record<string, unknown> => (
      Boolean(item) && typeof item === 'object' && !Array.isArray(item)
    ))
    .filter(item => item.type === 'text' && typeof item.text === 'string')
    .map(item => String(item.text))
    .join('\n')
    .trim();
  return text || null;
}
