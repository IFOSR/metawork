// Normalizes executor errors and progress lines by filtering internal noise and classifying recoverable failures.
import { kernelFailure, type ControlFailure, type ControlFailureActor, type ControlFailureOrigin } from '../core/kernel-failure.js';
import { redactSensitiveText } from '../utils/redact-sensitive-text.js';
import { truncateText } from '../utils/truncate-text.js';
const EXECUTOR_NOISE_PATTERNS = [
  /^OpenAI Codex\b/i,
  /^Claude\b/i,
  /^Reading additional input from stdin/i,
  /^-+$/,
  /^workdir:/i,
  /^model:/i,
  /^provider:/i,
  /^approval:/i,
  /^sandbox:/i,
  /^reasoning effort:/i,
  /^reasoning summaries:/i,
  /^session id:/i,
  /^user$/i,
  /^\[Metaclaw 执行上下文\]$/,
  /^\[系统边界\]/,
  /^模式：/,
  /^任务：/,
  /^目标：/,
  /^当前状态：/,
  /^用户指令：/,
  /^执行要求：/,
  /^- 使用与用户相同的语言回复$/,
];

const EXECUTOR_WARNING_PATTERNS = [
  /^WARNING:\s*failed to clean up stale arg0 temp dirs:/i,
];

function isRejectedReasoningEffort(raw: string): boolean {
  return /\b(?:400|BadRequestError)\b/iu.test(raw)
    && (/\b(?:unexpected|unsupported|invalid)\s+(?:value\s*(?:for|:)\s*)?['"]?reasoning[_. ]effort\b/iu.test(raw)
      || /\breasoning[_. ]effort\b['"]?\s+(?:is not supported|does not support|must be)\b/iu.test(raw));
}

export function formatExecutorError(raw?: string): string | undefined {
  if (!raw) return undefined;

  const normalized = raw.trim();
  if (!normalized) return undefined;

  if (isNullByteFailure(normalized)) {
    return '图片任务包含无效的二进制输入，请重新选择图片附件';
  }

  if (isRejectedReasoningEffort(normalized)) {
    return '模型服务不支持当前推理等级';
  }

  if (isProviderQuotaFailure(normalized)) {
    return '模型服务额度不足（provider 拒绝计费），请充值或切换模型后重试';
  }

  if (isUpstreamResponseStreamInterrupted(normalized)) {
    return '上游模型响应流中断，未收到可用结果；系统会按恢复策略重试，若仍失败请检查网络和 Provider 服务状态';
  }

  if (isNetworkFailure(normalized)) {
    return '执行器网络连接失败，请检查网络或代理配置';
  }

  if (/executor idle timeout/i.test(normalized)) {
    return '执行器空闲超时，长时间无输出或状态变化，请检查执行器是否卡住';
  }

  if (/executor max duration exceeded/i.test(normalized)) {
    return '执行器历史总时长超限，请升级执行器配置并重试';
  }

  if (/(timed out|timeout)/i.test(normalized)) {
    return '执行器调用超时';
  }

  const lines = normalized
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  const meaningfulLine = lines.find(line =>
    !EXECUTOR_NOISE_PATTERNS.some(pattern => pattern.test(line))
    && !EXECUTOR_WARNING_PATTERNS.some(pattern => pattern.test(line)),
  );

  if (meaningfulLine) {
    if (isPermissionFailure(meaningfulLine)) {
      return '执行器权限受限，请确认已授予所需目录访问权限后重试';
    }
    return meaningfulLine;
  }

  if (lines.some(line => isPermissionFailure(line))) {
    return '执行器权限受限，请确认已授予所需目录访问权限后重试';
  }

  return normalized.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? undefined;
}

export function isRecoverableExecutorFailure(raw?: string): boolean {
  if (!raw) return false;
  return isUpstreamResponseStreamInterrupted(raw)
    || isNetworkFailure(raw)
    || /(executor idle timeout|executor max duration exceeded|timed out|timeout|执行器调用超时|执行器空闲超时|执行器历史总时长超限)/i.test(raw)
    || isPermissionFailure(raw);
}

export interface ExecutorFailureContext {
  /** Raw harness tail (e.g. stderr) preserved alongside the summary. */
  detail?: string;
  origin?: ControlFailureOrigin;
  stage?: string;
  actor?: ControlFailureActor;
  step?: string;
}

/** Optional passthrough facts layered onto the classified failure. */
type FailurePassthrough = Pick<
  ControlFailure,
  'label' | 'detail' | 'origin' | 'stage' | 'actor' | 'step' | 'provider'
>;

/** Adapter-boundary normalization. Runtime and Kernel never parse error text. */
export function normalizeExecutorFailure(
  raw?: string,
  interrupted = false,
  context: ExecutorFailureContext = {},
): ControlFailure {
  const rawText = raw?.trim() ?? '';
  // Passthrough: `summary` stays the upstream text. A localized headline is
  // attached as `label` instead of replacing what actually happened.
  const summary = firstMeaningfulRawLine(rawText) ?? (rawText || 'unknown executor failure');
  const label = formatExecutorError(rawText);
  const detail = context.detail?.trim() || rawText;
  const passthrough: FailurePassthrough = {
    ...(label && label !== summary ? { label } : {}),
    ...(detail ? { detail } : {}),
    ...(context.origin ? { origin: context.origin } : {}),
    ...(context.stage ? { stage: context.stage } : {}),
    ...(context.actor ? { actor: context.actor } : {}),
    ...(context.step ? { step: context.step } : {}),
    ...providerFacts(rawText),
  };
  if (interrupted) {
    return kernelFailure({ kind: 'cancelled', scope: 'attempt', code: 'execution_interrupted', summary, ...passthrough });
  }
  if (rawText && isNullByteFailure(rawText)) {
    return kernelFailure({ kind: 'configuration', scope: 'task', code: 'invalid_task_input', summary, ...passthrough });
  }
  if (isRejectedReasoningEffort(rawText)) {
    return kernelFailure({
      kind: 'configuration', scope: 'attempt', code: 'unsupported_reasoning_effort',
      summary, ...passthrough, retryable: false,
      userAction: '请在「模型服务」中选择该模型支持的推理等级或「跟随服务端默认值」，保存并激活后重新提交任务。',
    });
  }
  if (rawText && isUpstreamResponseStreamInterrupted(rawText)) {
    return kernelFailure({
      kind: 'network',
      scope: 'attempt',
      code: 'upstream_stream_interrupted',
      summary,
      label: '上游模型响应流中断，未收到可用结果',
      retryable: true,
      attemptStarted: true,
      externalSideEffect: 'unknown',
      userAction: '系统会自动重试一次；若仍失败，请检查网络、Provider 服务状态和模型额度后再恢复任务。',
      ...passthrough,
    });
  }
  if (rawText && isNetworkFailure(rawText)) {
    return kernelFailure({ kind: 'network', scope: 'agent_class', code: 'network_failure', summary, ...passthrough });
  }
  if (/executor idle timeout|timed out|timeout/i.test(rawText)) {
    return kernelFailure({ kind: 'timeout', scope: 'agent_class', code: 'executor_timeout', summary, ...passthrough });
  }
  if (/executor max duration exceeded|resource exhausted|out of memory/i.test(rawText)) {
    return kernelFailure({ kind: 'infrastructure', scope: 'agent_class', code: 'executor_infrastructure_failure', summary, ...passthrough });
  }
  if (rawText && isPermissionFailure(rawText)) {
    return kernelFailure({ kind: 'permission', scope: 'task', code: 'permission_denied', summary, ...passthrough });
  }
  // Provider entitlement failures are distinct from a bad credential: the key
  // is valid, the account cannot pay for the request.
  if (isProviderQuotaFailure(rawText)) {
    return kernelFailure({ kind: 'provider_quota', scope: 'agent_class', code: 'provider_quota_exceeded', summary, ...passthrough });
  }
  if (/refusing to import workspace source into itself|workspace source into itself|subdirectory of self|into itself/i.test(rawText)) {
    return kernelFailure({
      kind: 'configuration',
      scope: 'task',
      code: 'workspace_contains_runtime_root',
      // Keep the workspace service's exact diagnostic in `summary`. The
      // localized explanation is an optional label and must not hide the
      // paths that tell the user which directories conflict.
      summary,
      label: 'Workspace 配置无效',
      stage: 'workspace_preflight',
      ...passthrough,
    });
  }
  if (/has no workspace source|dispatch payload is missing its workspacePath/i.test(rawText)) {
    return kernelFailure({
      kind: 'configuration',
      scope: 'task',
      code: 'workspace_binding_missing',
      summary,
      label: 'Workspace 配置缺失',
      stage: 'workspace_preflight',
      ...passthrough,
    });
  }
  if (/unauthenticated|authentication|invalid api key|unauthorized/i.test(rawText)) {
    return kernelFailure({ kind: 'authentication', scope: 'agent_class', code: 'authentication_failed', summary, ...passthrough });
  }
  if (/command not found|enoent|not recognized|configuration|config/i.test(rawText)) {
    return kernelFailure({ kind: 'configuration', scope: 'agent_class', code: 'executor_configuration_failed', summary, ...passthrough });
  }
  if (/adapter|unsupported executor|binding/i.test(rawText)) {
    return kernelFailure({ kind: 'adapter', scope: 'agent_class', code: 'executor_adapter_failed', summary, ...passthrough });
  }
  if (/\bStream ended without finish_reason\b/i.test(rawText)) {
    // The protocol failure is known; its transport cause and prior tool effects are not.
    return kernelFailure({
      kind: 'unknown', scope: 'attempt', code: 'model_response_incomplete', summary,
      ...passthrough,
      label: '模型响应流未完整结束，本次执行失败；可显式请求安全恢复',
    });
  }
  return kernelFailure({ kind: 'unknown', scope: 'attempt', code: 'unknown_executor_failure', summary, ...passthrough });
}

/**
 * True when the provider reports an entitlement/payment problem rather than a
 * bad credential. Deliberately narrower than a bare `403`, which can also be a
 * proxy or permission decision.
 */
export function isProviderQuotaFailure(raw: string): boolean {
  return /(insufficient\s+(?:balance|quota|credit|credits|funds)|quota\s+exceeded|exceeded\s+your\s+(?:current\s+)?quota|out\s+of\s+credit|no\s+credit|payment\s+required|额度不足|余额不足|余额不够|欠费|配额不足|\b402\b)/iu.test(raw);
}

function firstMeaningfulRawLine(raw: string): string | undefined {
  if (!raw) return undefined;
  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return lines.find(line =>
    !EXECUTOR_NOISE_PATTERNS.some(pattern => pattern.test(line))
    && !EXECUTOR_WARNING_PATTERNS.some(pattern => pattern.test(line)),
  ) ?? lines[0];
}

/** Provider facts parsed from the passthrough text, for operator diagnosis. */
function providerFacts(raw: string): Pick<ControlFailure, 'provider'> {
  if (!raw) return {};
  const status = /\b(?:status\s+)?(4\d{2}|5\d{2})\b[^\n]*?(?:forbidden|unauthorized|too\s+many|payment|quota|balance|额度|余额)/iu.exec(raw)
    ?? /\bstatus\s+(4\d{2}|5\d{2})\b/iu.exec(raw)
    ?? /^\s*(4\d{2}|5\d{2})\s*:\s*\{/mu.exec(raw);
  const requestId = /request\s+id[:\s]+([A-Za-z0-9_-]{6,})/iu.exec(raw);
  const provider = {
    ...(status?.[1] ? { httpStatus: Number(status[1]) } : {}),
    ...(requestId?.[1] ? { requestId: requestId[1] } : {}),
  };
  return Object.keys(provider).length > 0 ? { provider } : {};
}

function isNullByteFailure(raw: string): boolean {
  return /(without null bytes?|null bytes?|\bNUL\b)/iu.test(raw);
}

export type DependencyMaterializationFailureCode =
  | 'dependency_publication_pending'
  | 'dependency_handoff_missing'
  | 'dependency_result_object_missing'
  | 'dependency_result_reference_unauthorized'
  | 'dependency_identity_mismatch'
  | 'dependency_workspace_missing';

export interface DependencyMaterializationFailure {
  code: DependencyMaterializationFailureCode;
  retryable: boolean;
  summary: string;
  sourceSubtaskId: string | null;
  targetSubtaskId: string | null;
  referenceId: string | null;
}

export function normalizeDependencyMaterializationFailure(
  error: unknown,
  input: {
    sourceSubtaskId?: string | null;
    targetSubtaskId?: string | null;
    referenceId?: string | null;
  } = {},
): DependencyMaterializationFailure {
  const raw = error instanceof Error ? error.message : String(error);
  const normalized = raw.toLowerCase();
  const identity = {
    sourceSubtaskId: input.sourceSubtaskId ?? null,
    targetSubtaskId: input.targetSubtaskId ?? null,
    referenceId: input.referenceId ?? null,
  };
  if (normalized.includes('pending') || normalized.includes('awaiting_integration')) {
    return {
      ...identity,
      code: 'dependency_publication_pending',
      retryable: true,
      summary: 'Upstream publication is still pending; downstream execution will wait.',
    };
  }
  if (normalized.includes('incoming_handoff_missing') || normalized.includes('handoff')) {
    return {
      ...identity,
      code: 'dependency_handoff_missing',
      retryable: true,
      summary: 'The authorized dependency handoff is not available yet.',
    };
  }
  if (normalized.includes('result object not found')) {
    return {
      ...identity,
      code: 'dependency_result_object_missing',
      retryable: true,
      summary: 'The published dependency Result Object is not available.',
    };
  }
  if (normalized.includes('not authorized') || normalized.includes('unauthorized')) {
    return {
      ...identity,
      code: 'dependency_result_reference_unauthorized',
      retryable: false,
      summary: 'The dependency Result Reference is not authorized for this Subtask.',
    };
  }
  if (normalized.includes('identity mismatch') || normalized.includes(' target ')) {
    return {
      ...identity,
      code: 'dependency_identity_mismatch',
      retryable: false,
      summary: 'The dependency publication identity does not match the authorized edge.',
    };
  }
  if (normalized.includes('workspace')) {
    return {
      ...identity,
      code: 'dependency_workspace_missing',
      retryable: true,
      summary: 'The dependency workspace state is not available yet.',
    };
  }
  return {
    ...identity,
    code: 'dependency_handoff_missing',
    retryable: true,
    summary: 'The authorized dependency materialization could not be read.',
  };
}

export function formatExecutorProgress(raw?: string): string | undefined {
  if (!raw) return undefined;

  const normalized = stripExecutorLogPrefix(raw.trim());
  if (!normalized) return undefined;

  if (EXECUTOR_NOISE_PATTERNS.some(pattern => pattern.test(normalized))) {
    return undefined;
  }

  if (EXECUTOR_WARNING_PATTERNS.some(pattern => pattern.test(normalized))) {
    return undefined;
  }

  const isStructuredExecutorActivity = /^Executor (?:started|completed|failed)\b/iu.test(normalized);
  if (!isStructuredExecutorActivity && isInternalExecutorProgressNoise(normalized)) {
    return undefined;
  }

  if (/^(thinking|reasoning|analyzing|chain of thought)/i.test(normalized)) {
    return '执行器正在分析问题';
  }

  if (isNetworkFailure(normalized)) {
    return '执行器网络连接异常，正在重试';
  }

  // Preserve the actual command and tool return text. This is deliberately
  // bounded, but must remain detailed enough for a user to see what ran and
  // what it returned while the attempt is still in progress.
  return truncateText(redactSensitiveText(normalized), isStructuredExecutorActivity ? 1800 : 500);
}

function stripExecutorLogPrefix(raw: string): string {
  return raw.replace(/^\[[^\]]+\]\s*/, '').trim();
}

function isInternalExecutorProgressNoise(raw: string): boolean {
  return [
    /^exec$/i,
    /^succeeded in \d+(?:\.\d+)?(?:ms|s):?$/i,
    /^failed in \d+(?:\.\d+)?(?:ms|s):?$/i,
    /^\/(?:home|tmp|var|opt|usr|mnt|Volumes)\b/,
    /^[A-Za-z]:\\/,
    /^\/bin\/(?:bash|sh)\b/i,
    /(?:^|\s)(?:find|rg|grep|ls|cat|sed|awk)\s+\/(?:home|tmp|var|opt|usr|mnt|Volumes)\b/i,
    /\bmetaclaw-tasks\/task_[A-Za-z0-9_-]+/,
  ].some(pattern => pattern.test(raw));
}

function isNetworkFailure(raw: string): boolean {
  return /failed to lookup address information|failed to connect to websocket|reconnecting\.\.\.|network is unreachable|temporary failure in name resolution|connection error|connection refused|connection lost|fetch failed|socket hang up|econnreset|执行器网络连接失败/i.test(raw);
}

/**
 * A provider can terminate a response stream after the Executor has started
 * without emitting a conventional network error. Keep this distinct from a
 * merely incomplete model response: this wording identifies a transport
 * interruption and is safe for the bounded retry policy.
 */
function isUpstreamResponseStreamInterrupted(raw: string): boolean {
  return /(?:upstream\s+)?response\s+stream\s+(?:was\s+)?interrupted|upstream[^\n]{0,80}\bstream\b[^\n]{0,40}\binterrupted\b/i.test(raw);
}

export function isPermissionFailure(raw: string): boolean {
  return /permission denied|operation not permitted|access is denied|not authorized|执行器权限受限/i.test(raw);
}
