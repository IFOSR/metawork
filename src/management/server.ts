import type { TokenUsageManagementQuery } from './token-usage-management.js';
import { UsageRangeError } from '../metering/token-usage-timeline.js';
import type { ProviderProtocol } from '../configuration/types.js';
import { OfficialAuthorizationError } from '../authorization/types.js';
import type { DesktopSessionService } from './desktop-session.js';
import type { SkillService } from './skill-service.js';
import type { ClientNotificationPage } from '../gateway/client-notification-feed.js';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { collectNavigationDiagnostics } from '../utils/navigation-diagnostics.js';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { Socket } from 'node:net';
import { MAX_CONNECTION_OBSERVATIONS, type ConversationObservationService, type ConversationObservationHandle } from '../gateway/conversation-observation.js';
import { parseGatewayClientMessage } from '../gateway/protocol.js';
import { GATEWAY_SERVER_CAPABILITIES } from '../gateway/client-protocol.js';
import { clientConnectionEventStreamId } from '../gateway/client-connection-event-stream.js';
import type { WebGatewayAdapter } from './web-gateway-adapter.js';
import { extname, join, normalize, resolve } from 'node:path';
import { bearerTokenFromHeader, tokenMatches } from './token';
import {
  describeBindingAddress,
  isOriginAllowed,
  resolveServerBinding,
  type ServerBinding,
} from '../server/server-binding.js';
import { WebSocketConnection } from './websocket';
import type { ExecutionTimeline } from './execution-projector';
import type { WorkGraphPresentationProjection } from './work-graph-presentation-projector.js';
import {
  AttachmentInputError,
  AttachmentTypeError,
  type GatewayAttachmentStore,
} from '../gateway/attachment-store-port.js';
import type { ConfigurationRuntimeState } from '../configuration/configuration-runtime-coordinator.js';
import type { ConfigurationCompletionResult } from '../configuration/configuration-completion-service.js';
import type { OpenRouterPublicFacts } from '../configuration/openrouter-model-catalog.js';
import { AgentCapabilityDescriptionInputSchema, type AgentCapabilityDescriptionInput, type AgentCapabilityDescription } from '../configuration/agent-capability-description.js';
import type { AgentReadiness } from './agent-installation-readiness-service.js';
import type { WebAuthService } from './web-auth.js';
import type { WebLaunchContextService } from './web-launch-context.js';
import type { WorkspaceDirectoryBrowser } from './workspace-directory-browser.js';
import {
  createWorkspaceDirectory,
  WorkspaceDirectoryCreateError,
} from '../workspace/workspace-directory-creator.js';
import type { ManagementWebSessionRuntime } from './web-session-runtime-types.js';
import type { LocalAuthorizationService } from '../authorization/local-authorization-service.js';
import type { MemoryManagementQuery } from './memory-management.js';
import type {
  ArtifactDownloadResult,
  ArtifactMetadataResult,
  ArtifactPreviewResult,
  ArtifactPreviewService,
} from './artifact-preview-service.js';

export interface TaskSummary {
  id: string;
  title: string;
  status: string;
  updatedAt: string;
}

export interface ExecutionQuery {
  listTasks(): TaskSummary[];
  projectTimeline(taskId: string): ExecutionTimeline | null;
  projectWorkGraph?(taskId: string): WorkGraphPresentationProjection | null;
}

export interface ConfigSnapshotResponse {
  revisionId: string;
  runningRevisionId?: string;
  contentHash: string;
  config: unknown;
  runtime?: ConfigurationRuntimeState;
}

export interface RevisionSummary {
  revisionId: string;
  active: boolean;
}

export interface ActivateResult {
  ok: boolean;
  revisionId?: string;
  code?: string;
  activeRevisionId?: string | null;
  runningRevisionId?: string;
  restartRequired?: boolean;
  issues?: string[];
}

export interface ProviderCredentialStatus {
  configured: boolean;
  maskedApiKey: string | null;
  credentialFingerprint?: string;
}

export interface ExecutorCapabilityManualResponse {
  agentClassRef: string;
  configurationRevision: string;
  sourceFingerprint: string;
  routableCapabilities: string[];
  capabilities: Array<{
    capabilityId: string;
    support: 'supported' | 'unsupported';
    routingDisposition: 'preferred' | 'allowed' | 'avoid' | 'disabled';
    evidence: Array<{
      kind: string;
      modelRef?: string;
      detail: string;
    }>;
    unresolvedReasons: string[];
  }>;
  markdown: string;
  tags: {
    bestFit: string[];
    avoid: string[];
  };
}

export interface ExecutorManualAnalysisRequest {
  baseRevisionId: string;
  sourceText: string;
  config?: unknown;
}

export interface ExecutorManualAnalysisResponse {
  agentClassRef: string;
  configurationRevision: string;
  sourceText: string;
  analysisMode: 'semantic' | 'source-preserved';
  warning?: string;
  userProfile: unknown;
  manual: ExecutorCapabilityManualResponse;
  config: unknown;
}

export interface ExecutorManualPreviewRequest {
  baseRevisionId: string;
  config: unknown;
}

/**
 * 现场探测结果：用表单里的 BaseURL/API Key(或已存凭据)调 Provider 的
 * OpenAI 兼容 /models 接口，只返回模型 ID 与公开目录里的能力标签，不落库。
 */
export interface ProviderModelDiscoveryResponse {
  status: 'discovered' | 'unavailable';
  modelIds: string[];
  /** modelId → 内置目录登记的能力标签；目录未收录的模型为空数组。 */
  capabilities: Record<string, string[]>;
  metadata?: Record<string, {
    displayName?: string;
    description?: string;
    publicFacts?: OpenRouterPublicFacts;
    contextLimit?: number;

  }>;
  prices?: Record<string, {

  }>;
}

export interface ResponsibilitySuggestionResponse {
  sourceText: string;
  suggestedText: string;
  selectedModelRefs: string[];
  evidence: string[];
  requiresConfirmation: true;
}

export interface ConfigQuery {
  fetchManualModelInformation?(sourceUrl: string): Promise<{
    sourceUrl: string;
    title?: string;
    description: string;
  }>;
  describeAgentCapabilities?(input: AgentCapabilityDescriptionInput, refresh: boolean): Promise<AgentCapabilityDescription>;
  summarizeModelInformation?(catalogModelId: string, preferredModel?: { providerRef: string; modelId: string; baseUrl?: string }): Promise<{
    catalogModelId: string;
    routingNotes: import('../configuration/types.js').ModelRoutingNotes;
  }>;
  getExecutorManagement?(config?: unknown): Promise<import('../configuration/executor-configuration.js').ExecutorManagementView>;
  prepareExecutor?(input: { baseRevisionId: string; change: unknown; config?: unknown }): Promise<{
    baseRevisionId: string;
    config: unknown;
    summary: string[];
    createdAgentClassRef?: string;
  }>;
  getActive(): Promise<ConfigSnapshotResponse>;
  listRevisions(): Promise<RevisionSummary[]>;
  getSnapshot(revisionId: string): Promise<ConfigSnapshotResponse | null>;
  activate(
    baseRevisionId: string,
    config: unknown,
    secrets?: Record<string, string>,
    spanApiKey?: string,
  ): Promise<ActivateResult>;
  /** 查询 Span 决策模型凭据是否已配置；不返回明文或 secret 引用。 */
  getSpanCredentialStatus?(): Promise<{ configured: boolean }>;
  /** 查询各 provider 的 secret 是否已配置。 */
  getSecretStatus(providerRefs: string[]): Promise<Record<string, ProviderCredentialStatus>>;
  /**
   * 技能管理面：列出可用 Skill、读写 Skill 凭据、测试连通性。
   * 缺省时设置页的「技能」区块不可用。
   */
  skills?: SkillService;
  /** 用存储的密钥调 Provider API 验证有效性；未配置时 valid 为 null。 */
  verifySecret(
    providerRef: string,
    baseUrl?: string,
  ): Promise<{ configured: boolean; valid: boolean | null; detail?: string }>;
  getCompletion?(): Promise<ConfigurationCompletionResult>;
  /** 用表单中的 baseUrl/apiKey（或已存密钥）现场探测 Provider 模型列表；不落库。 */
  discoverProviderModels?(
    input: { baseUrl: string; apiKey?: string; providerRef?: string; protocol?: ProviderProtocol },
  ): Promise<ProviderModelDiscoveryResponse>;
  getExecutorCapabilityManual?(
    agentClassRef: string,
    revisionId?: string,
  ): Promise<ExecutorCapabilityManualResponse>;
  analyzeExecutorManual?(
    agentClassRef: string,
    input: ExecutorManualAnalysisRequest,
  ): Promise<ExecutorManualAnalysisResponse>;
  compileExecutorManual?(
    agentClassRef: string,
    input: ExecutorManualAnalysisRequest,
  ): Promise<ExecutorManualAnalysisResponse>;
  previewExecutorCapabilityManual?(
    agentClassRef: string,
    input: ExecutorManualPreviewRequest,
  ): Promise<ExecutorCapabilityManualResponse>;
  suggestAgentResponsibility?(input: {
    agentClassRef: string;
    sourceText: string;
    modelFacts?: Array<{
      modelRef: string;
      modelId: string;
      capabilities: string[];
      description?: string;
      routingNotes?: {
        summary?: string;
        strengths?: string[];
        limitations?: string[];
        preferredTaskTypes?: string[];
        avoidTaskTypes?: string[];
      };
      contextLimit?: number;

      publicFacts?: OpenRouterPublicFacts;
    }>;
    config?: unknown;
  }): Promise<ResponsibilitySuggestionResponse>;
}

export interface ConfigurationRuntimeStatusSource {
  getState(): ConfigurationRuntimeState;
  subscribe?(listener: (event: unknown) => void): () => void;
}

export type { ManagementWebSessionRuntime } from './web-session-runtime-types.js';

export interface ManagementServerDeps {
  port: number;
  /** Bind host; defaults to loopback. Non-loopback requires allowedOrigins. */
  host?: string;
  /** Origins allowed to call this server from a browser. */
  allowedOrigins?: readonly string[];
  trustProxy?: boolean;
  webDistDir: string;
  token: string;
  webAuth: WebAuthService;
  desktopSessions?: DesktopSessionService;
  clientNotifications?: { read(cursor: string | null): ClientNotificationPage };
  serviceActivity?: () => { activeTasks: number; tasks: Array<{ id: string; title: string }>; truncated: boolean };
  runningRevisionId: string;
  webSocketAuthTimeoutMs?: number;
  sessionRuntime: ManagementWebSessionRuntime;
  conversationGateway?: { accountId: string; observation: ConversationObservationService; commands: WebGatewayAdapter };
  /** 会话附件存储；未提供时上传端点返回 503。 */
  attachmentStore?: GatewayAttachmentStore;
  /** 同源 artifact 预览服务；未提供时 artifact 端点返回 503。 */
  artifactQuery?: ArtifactPreviewService;
  /** 只读目录列举；仅对浏览器 cookie 会话开放。 */
  workspaceDirectoryBrowser: WorkspaceDirectoryBrowser;
  /** 配置的工作目录根；null 表示不限制。 */
  workspaceRoot?: string | null;
  executionQuery: ExecutionQuery;
  configQuery: ConfigQuery;
  configurationRuntime?: ConfigurationRuntimeStatusSource;
  /** 启动目录提示；仅由未鉴权的 /api/auth/launch-context 读取。 */
  launchContexts: WebLaunchContextService;
  /** 本机 Agent 安装状态；缺省时保留无 Agent 检测的测试/嵌入模式。 */
  agentReadiness?: {
    getState(): readonly AgentReadiness[];
    refresh(input?: { force?: boolean }): Promise<readonly AgentReadiness[]>;
    subscribe(listener: (agents: readonly AgentReadiness[]) => void): () => void;
  };
  /** Official account authorization is owned by the Server and projected to clients. */
  officialAuthorization?: LocalAuthorizationService;
  /** 沙盒免密：一次性 et → 官方服务代签发的登录形状会话（official-server 签发，Runtime 采纳）。 */
  sandboxSessionExchange?: (et: string) => Promise<Parameters<LocalAuthorizationService['adoptSession']>[0]>;
  /** Long-term memory management view (optional capability). */
  memoryQuery?: MemoryManagementQuery;
  tokenUsageQuery?: TokenUsageManagementQuery;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export class ManagementServer {
  private server: Server | null = null;
  private binding: ServerBinding;
  private bindingError: Error | null = null;
  private readonly wsConnections = new Set<WebSocketConnection>();
  private readonly authenticatedWsConnections = new Set<WebSocketConnection>();
  private readonly wsConnectionsByClient = new Map<string, Set<WebSocketConnection>>();
  private configurationRuntimeUnsubscribe: (() => void) | null = null;
  private agentReadinessUnsubscribe: (() => void) | null = null;
  private stopping = false;
  private stopPromise: Promise<void> | null = null;

  constructor(private readonly deps: ManagementServerDeps) {
    try {
      this.binding = resolveServerBinding({
        host: this.deps.host,
        allowedOrigins: this.deps.allowedOrigins,
        trustProxy: this.deps.trustProxy,
      });
    } catch (error) {
      // Keep request handling safe (deny browser origins) while surfacing the
      // misconfiguration at start(), the only place that can open a port.
      this.bindingError = error instanceof Error ? error : new Error(String(error));
      this.binding = { host: this.deps.host ?? '127.0.0.1', loopback: false, allowedOrigins: [], trustProxy: false };
    }
  }

  async start(): Promise<void> {
    if (this.server) return;
    if (this.stopping) throw new Error('ManagementServer is stopping');
    // Fail before any port is opened: a non-loopback bind without an explicit
    // origin allow-list is a misconfiguration, not a runtime error.
    if (this.bindingError) throw this.bindingError;
    await this.deps.sessionRuntime.initialize();
    this.configurationRuntimeUnsubscribe = this.deps.configurationRuntime?.subscribe?.(
      event => this.broadcast(event),
    ) ?? null;
    this.agentReadinessUnsubscribe = this.deps.agentReadiness?.subscribe(
      agents => this.broadcast({ type: 'agent_readiness_state', agents }),
    ) ?? null;
    const server = createServer((request, response) => {
      const operation = () => this.handleRequest(request, response);
      const diagnostic = process.env.METAWORK_NAVIGATION_DIAGNOSTICS === '1'
        && /^\/api\/(?:workspaces|conversations)(?:[/?]|$)/u.test(request.url ?? '');
      const handling = diagnostic
        ? collectNavigationDiagnostics(operation).then(({ milliseconds, stages }) => {
            console.info(JSON.stringify({ event: 'navigation_diagnostics', milliseconds, stages }));
          })
        : operation();
      void handling.catch(error => {
        this.handleRequestError(request, response, error);
      });
    });
    server.on('upgrade', (request, socket) => {
      this.handleUpgrade(request, socket as Socket);
    });
    this.server = server;
    void this.deps.agentReadiness?.refresh({ force: true }).catch(error => {
      console.error('[MetaWork Web] agent readiness refresh failed', error);
    });

    await new Promise<void>((resolvePromise, reject) => {
      server.once('error', reject);
      server.listen(this.deps.port, this.binding.host, () => {
        server.off('error', reject);
        resolvePromise();
      });
    });
  }

  stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    this.stopping = true;
    const server = this.server;
    this.server = null;
    const closeServer = server
      ? new Promise<void>((resolvePromise) => {
          server.close(() => resolvePromise());
        })
      : Promise.resolve();
    for (const ws of this.wsConnections) {
      ws.close();
    }
    this.wsConnections.clear();
    this.authenticatedWsConnections.clear();
    this.wsConnectionsByClient.clear();
    this.configurationRuntimeUnsubscribe?.();
    this.configurationRuntimeUnsubscribe = null;
    this.agentReadinessUnsubscribe?.();
    this.agentReadinessUnsubscribe = null;
    this.stopPromise = Promise.all([
      closeServer,
      this.deps.sessionRuntime.dispose(),
    ]).then(() => undefined);
    return this.stopPromise;
  }

  get address(): string {
    const host = this.deps.host?.includes(':') ? `[${this.deps.host}]` : this.deps.host ?? '127.0.0.1';
    const address = this.server?.address();
    if (address && typeof address !== 'string') {
      return describeBindingAddress(this.binding, address.port);
    }
    return describeBindingAddress(this.binding, this.deps.port);
  }

  private handleUpgrade(request: IncomingMessage, socket: Socket): void {
    if (this.stopping) {
      socket.destroy();
      return;
    }
    if (request.url !== '/ws') {
      this.logWebSocketRejection(request, 'invalid_path');
      socket.destroy();
      return;
    }
    if (!this.isAllowedWebSocketOrigin(request.headers.origin, request.headers.host)) {
      this.logWebSocketRejection(request, 'forbidden_origin');
      this.rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }
    const authSession = this.deps.webAuth.getSession(request.headers.cookie);
    if (!authSession) {
      this.logWebSocketRejection(request, 'unauthorized');
      this.rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    const key = request.headers['sec-websocket-key'];
    if (!key) {
      this.logWebSocketRejection(request, 'missing_websocket_key');
      socket.destroy();
      return;
    }
    this.handleWsConnection(socket, key, authSession.clientId);
  }

  private handleWsConnection(socket: Socket, key: string, clientId: string): void {
    WebSocketConnection.accept(socket, key);

    let ws: WebSocketConnection;
    const observations = new Map<string, { handle?: ConversationObservationHandle }>();
    const gateway = this.deps.conversationGateway;
    const unsubscribeReplies = gateway?.commands.subscribe(gateway.accountId,
      clientConnectionEventStreamId(`web:${clientId}`), event => ws.send(JSON.stringify({ type: 'gateway_reply', event })));

    const unsubscribeRuntime = this.deps.sessionRuntime.subscribe(
      clientId,
      event => ws.send(JSON.stringify(event)),
    );
    ws = new WebSocketConnection(socket, {
      onMessage: text => {
        let message: {
          type?: string;
          requestId?: string;
          text?: string;
          conversationId?: string;
          turnId?: string;
          attachments?: Array<{ attachmentId?: unknown }>;
        };
        try {
          message = JSON.parse(text) as typeof message;
        } catch {
          ws.close();
          return;
        }

        if (message.type === 'close') {
          ws.close();
          return;
        }
        if (message.type === 'observe' || message.type === 'unobserve' || message.type === 'command') {
          const gateway = this.deps.conversationGateway;
          const parsed = parseGatewayClientMessage(message.type === 'observe'
            ? { ...message, connectionId: `web:${clientId}` } : message);
          if (!gateway || !parsed) {
            ws.send(JSON.stringify({ type: 'error', message: 'invalid_observation_command' })); return;
          }
          if (parsed.type === 'command') {
            void gateway.commands.submit({ ...parsed.envelope, connectionId: `web:${clientId}` })
              .then(receipt => ws.send(JSON.stringify({ type: 'receipt', receipt })))
              .catch(error => ws.send(JSON.stringify({ type: 'error', requestId: parsed.envelope.requestId,
                message: (error as Error).message })));
            return;
          }
          if (parsed.type === 'unobserve') {
            observations.get(parsed.observationId)?.handle?.close(); observations.delete(parsed.observationId); return;
          }
          if (parsed.type !== 'observe') return;
          if (!observations.has(parsed.observationId) && observations.size >= MAX_CONNECTION_OBSERVATIONS) {
            ws.send(JSON.stringify({ type: 'error', message: 'observation_limit' })); return;
          }
          observations.get(parsed.observationId)?.handle?.close();
          const entry: { handle?: ConversationObservationHandle } = {};
          observations.set(parsed.observationId, entry);
          const open = () => gateway.observation.open({ accountId: gateway.accountId, conversationId: parsed.conversationId,
            observationId: parsed.observationId, cursor: parsed.cursor,
            send: frame => {
              if (observations.get(parsed.observationId) !== entry || socket.destroyed) return false;
              if (socket.writableLength > 512 * 1024) { ws.close(); socket.destroy(); return false; }
              ws.send(JSON.stringify({ type: 'observation', frame })); return true;
            },
          });
          const opening = process.env.METAWORK_NAVIGATION_DIAGNOSTICS === '1'
            ? collectNavigationDiagnostics(open).then(({ result, milliseconds, stages }) => {
                console.info(JSON.stringify({ event: 'observation_diagnostics', milliseconds, stages })); return result;
              }) : open();
          void opening.then(handle => {
            if (observations.get(parsed.observationId) !== entry || socket.destroyed) handle.close();
            else entry.handle = handle;
          }).catch(error => {
            if (observations.get(parsed.observationId) !== entry) return;
            observations.delete(parsed.observationId);
            ws.send(JSON.stringify({ type: 'observation', frame: { kind: 'closed', observationId: parsed.observationId,
              conversationId: parsed.conversationId, reason: (error as Error).message === 'conversation_denied'
                ? 'authorization_revoked' : 'read_unavailable' } }));
          });
          return;
        }
        if (message.type === 'cancel') {
          if (typeof message.conversationId !== 'string' || !message.conversationId.trim() || typeof message.turnId !== 'string' || !message.turnId.trim()) {
            ws.send(JSON.stringify({ type: 'error', message: 'conversationId and turnId are required' }));
            return;
          }
          void this.deps.sessionRuntime
            .cancelTurn(clientId, message.conversationId, message.turnId)
            .catch(error => {
              ws.send(JSON.stringify({
                type: 'error',
                message: (error as Error).message,
              }));
            });
          return;
        }
        if (message.type === 'input' && message.text) {
          if (typeof message.conversationId !== 'string' || !message.conversationId.trim()) {
            ws.send(JSON.stringify({ type: 'error', message: 'conversationId is required' }));
            return;
          }
          const attachments = (message.attachments ?? [])
            .filter(entry => typeof entry?.attachmentId === 'string')
            .map(entry => ({ attachmentId: entry.attachmentId as string, kind: 'file' }));
          void this.deps.sessionRuntime.submit(
            clientId,
            message.conversationId,
            message.text,
            attachments,
            message.requestId,
          ).catch(error => {
            const candidate = error as { code?: unknown; agentId?: unknown };
            ws.send(JSON.stringify({
              type: 'error',
              message: (error as Error).message,
              ...(typeof message.requestId === 'string' ? { requestId: message.requestId } : {}),
              ...(typeof candidate.code === 'string' ? { code: candidate.code } : {}),
              ...(typeof candidate.agentId === 'string' ? { agentId: candidate.agentId } : {}),
            }));
          });
        }
      },
      onClose: () => {
        unsubscribeReplies?.();
        for (const observation of observations.values()) observation.handle?.close();
        observations.clear();
        unsubscribeRuntime();
        this.authenticatedWsConnections.delete(ws);
        this.wsConnections.delete(ws);
        const clientConnections = this.wsConnectionsByClient.get(clientId);
        clientConnections?.delete(ws);
        if (clientConnections?.size === 0) this.wsConnectionsByClient.delete(clientId);
      },
    });

    this.wsConnections.add(ws);
    this.authenticatedWsConnections.add(ws);
    const clientConnections = this.wsConnectionsByClient.get(clientId) ?? new Set();
    clientConnections.add(ws);
    this.wsConnectionsByClient.set(clientId, clientConnections);
    ws.send(JSON.stringify({
      type: 'hello',
      currentSessionId: this.deps.sessionRuntime.getClientState(clientId).currentSessionId,
      identity: gateway?.observation.identity,
      capabilities: gateway ? [...GATEWAY_SERVER_CAPABILITIES] : [],
    }));
    for (const event of this.deps.sessionRuntime.getReplayEvents(clientId)) {
      ws.send(JSON.stringify(event));
    }
    const agents = this.deps.agentReadiness?.getState();
    if (agents) ws.send(JSON.stringify({
      type: 'agent_readiness_state',
      agents,
    }));
  }

  private broadcast(message: unknown): void {
    const text = JSON.stringify(message);
    for (const ws of this.authenticatedWsConnections) {
      ws.send(text);
    }
  }

  private async handleAttachmentUpload(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    clientId: string,
  ): Promise<void> {
    const store = this.deps.attachmentStore;
    if (!store) {
      this.sendJson(response, 503, { error: 'attachment uploads disabled' });
      return;
    }
    const conversationId = url.searchParams.get('sessionId') ?? '';
    const name = url.searchParams.get('name') ?? '';
    if (!conversationId || !name) {
      this.sendJson(response, 400, { error: 'sessionId and name query parameters are required' });
      return;
    }
    try {
      const gateway = this.deps.conversationGateway;
      const workspaceId = gateway
        ? (await gateway.observation.metadata(gateway.accountId, conversationId))?.workspaceId
        : (await this.deps.sessionRuntime.readBrowsableSession(clientId, conversationId))?.session.workspaceId;
      if (!workspaceId) { this.sendJson(response, 403, { error: 'conversation_denied' }); return; }
      const metadata = await store.saveAttachmentStream({
        conversationId,
        workspaceId,
        name,
        source: request,
      });
      this.sendJson(response, 201, metadata);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = error instanceof AttachmentTypeError
        ? 415
        : message === 'conversation_denied' ? 403 : error instanceof AttachmentInputError ? 400 : 500;
      this.sendJson(response, status, { error: message });
    }
  }

  private async handleAttachmentDownload(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    clientId: string,
    attachmentId: string,
  ): Promise<void> {
    const store = this.deps.attachmentStore;
    const conversationId = url.searchParams.get('sessionId') ?? '';
    if (!store || !conversationId || !attachmentId) {
      this.sendJson(response, 404, { error: 'attachment_not_found' });
      return;
    }
    try {
      const gateway = this.deps.conversationGateway;
      const metadata = gateway
        ? await gateway.observation.metadata(gateway.accountId, conversationId)
        : (await this.deps.sessionRuntime.readBrowsableSession(clientId, conversationId))?.session;
      if (!metadata) {
        this.sendJson(response, 403, { error: 'conversation_denied' });
        return;
      }
      const attachment = await store.readAttachment(conversationId, attachmentId);
      if (!attachment || attachment.metadata.accountId !== (gateway?.accountId ?? attachment.metadata.accountId)
        || attachment.metadata.conversationId !== conversationId
        || attachment.metadata.status !== 'available') {
        this.sendJson(response, 404, { error: 'attachment_not_found' });
        return;
      }
      const filename = encodeURIComponent(attachment.metadata.name).replace(
        /['()]/gu,
        character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
      );
      response.writeHead(200, {
        'Content-Type': attachment.metadata.mime || 'application/octet-stream',
        'Content-Length': String(attachment.bytes.byteLength),
        'Content-Disposition': `${/^image\/(?:png|jpeg|gif|webp)$/u.test(attachment.metadata.mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${filename}`,
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(attachment.bytes);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.sendJson(response, message === 'conversation_denied' ? 403 : 404, {
        error: message === 'conversation_denied' ? message : 'attachment_not_found',
      });
    }
  }

  private isAllowedWebSocketOrigin(origin: string | undefined, requestHost?: string): boolean {
    return isOriginAllowed(origin, this.binding, requestHost);
  }

  private async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (this.stopping) {
      response.writeHead(503);
      response.end();
      return;
    }
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    // Compiled Web assets are public, including modules requested from the
    // opaque-origin document sandbox. Keep this exception outside /api/ so
    // account data still requires both an allowed origin and authentication.
    // 沙盒免密：钥匙链接的最后一步——用一次性 et 向官方服务兑换正式会话并采纳，
    // 完成后跳转工作台。et 即凭据，免 Bearer；失败时如实提示从 MetaWork 重新进入。
    if (request.method === 'GET' && url.pathname === '/_sandbox/exchange') {
      const authorization = this.deps.officialAuthorization;
      const exchange = this.deps.sandboxSessionExchange;
      response.setHeader('Cache-Control', 'no-store');
      const et = (url.searchParams.get('et') ?? '').trim();
      try {
        if (!authorization || !exchange || !et) throw new Error('sandbox login unavailable');
        await authorization.adoptSession(await exchange(et));
        // v0.1.27 的 UI 登录态按浏览器 Web 会话 cookie 判定：采纳官方会话后
        // 必须同时给浏览器种 Web 会话，否则跳转后 UI 显示"未登录官方账号"。
        const webSession = this.deps.webAuth.createSession();
        response.setHeader('Set-Cookie', this.deps.webAuth.sessionCookie(webSession.sessionToken));
        response.writeHead(302, { Location: '/' });
        response.end();
      } catch {
        this.sendJson(response, 502, { error: 'sandbox_login_unavailable' });
      }
      return;
    }
    if (!url.pathname.startsWith('/api/')
      && (request.method === 'GET' || request.method === 'HEAD')) {
      await this.handleStatic(response, url.pathname, request.method === 'HEAD');
      return;
    }
    if (url.pathname === '/api/ws/diagnostics') {
      // This endpoint exists to explain an origin rejection to the operator, so
      // it must be reachable from the mismatched origin. It is authenticated
      // and read-only.
      await this.handleApi(request, response, url);
      return;
    }
    // Browser requests must come from an allowed origin; CLI/Desktop/tests send
    // no Origin header and are authorized by their own credentials instead.
    if (!isOriginAllowed(request.headers.origin, this.binding, request.headers.host)) {
      response.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: 'origin_not_allowed' }));
      return;
    }


    if (url.pathname.startsWith('/api/')) {
      await this.handleApi(request, response, url);
      return;
    }

    response.writeHead(405, { Allow: 'GET, HEAD' });
    response.end();
  }

  private handleRequestError(
    request: IncomingMessage,
    response: ServerResponse,
    error: unknown,
  ): void {
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: string })?.code;
    if (code === 'runtime_busy' || code === 'revision_conflict') {
      this.sendJson(response, 409, { ok: false, code, error: message, issues: [message] });
      return;
    }
    if (code === 'invalid_configuration' || code === 'unsupported_change' || code === 'tool_unavailable') {
      this.sendJson(response, 422, { ok: false, code, error: message, issues: [message] });
      return;
    }
    const path = request.url ?? '/';
    console.error('[MetaWork Web] request failed', {
      method: request.method ?? 'UNKNOWN',
      path,
      message,
    });
    if (response.writableEnded) return;
    if (response.headersSent) {
      response.destroy();
      return;
    }
    if (request.method === 'POST' && path.split('?', 1)[0] === '/api/config/activate') {
      this.sendJson(response, 500, {
        ok: false,
        code: 'activation_failed',
        issues: [message],
      });
      return;
    }
    this.sendJson(response, 500, { error: message });
  }

  private async handleApi(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
  ): Promise<void> {
    if (url.pathname === '/api/auth/desktop-instance' && request.method === 'GET') {
      response.setHeader('Cache-Control', 'no-store');
      const proof = this.deps.desktopSessions?.proof(url.searchParams.get('nonce'));
      this.sendJson(response, proof ? 200 : 503, proof ? { proof } : { error: 'desktop_unavailable' });
      return;
    }
    if (url.pathname === '/api/auth/desktop-session' && request.method === 'POST') {
      response.setHeader('Cache-Control', 'no-store');
      // Desktop Main supplies the exact Server origin; absent/dev origins are rejected.
      if (request.headers.origin !== this.address
        || !['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(request.socket.remoteAddress ?? '')) {
        this.sendJson(response, 403, { error: 'forbidden_origin' });
        return;
      }
      let body: unknown;
      try { body = await readDesktopSessionBody(request); }
      catch { this.sendJson(response, 400, { error: 'invalid_request' }); return; }
      const identity = this.deps.desktopSessions?.consume(body);
      if (!identity) {
        this.sendJson(response, 401, { error: 'unauthorized' });
        return;
      }
      const previousSession = this.deps.webAuth.getSession(request.headers.cookie);
      this.deps.webAuth.revokeSession(request.headers.cookie);
      const session = this.deps.webAuth.createSession();
      response.setHeader('Set-Cookie', this.deps.webAuth.sessionCookie(session.sessionToken));
      this.sendJson(response, 200, { authenticated: true, accountId: identity.accountId, instanceId: identity.instanceId });
      if (previousSession) {
        for (const ws of this.wsConnectionsByClient.get(previousSession.clientId) ?? []) ws.close();
        await this.deps.sessionRuntime.closeClient(previousSession.clientId);
      }
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/bootstrap') {
      if (!this.isAllowedWebSocketOrigin(request.headers.origin, request.headers.host)) {
        this.sendJson(response, 403, { error: 'forbidden_origin' });
        return;
      }
      const body = await readRequestBody(request);
      const session = body.token ? this.deps.webAuth.exchange(body.token) : null;
      if (!session) {
        this.sendJson(response, 401, { error: 'unauthorized' });
        return;
      }
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': this.deps.webAuth.sessionCookie(session.sessionToken),
      });
      response.end(`${JSON.stringify({ authenticated: true })}\n`);
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/auth/launch-context') {
      if (!this.isAllowedWebSocketOrigin(request.headers.origin, request.headers.host)) {
        this.sendJson(response, 403, { error: 'forbidden_origin' });
        return;
      }
      const body = await readRequestBody(request);
      const token = typeof body.token === 'string' ? body.token.trim() : '';
      if (!token) {
        this.sendJson(response, 400, { error: 'launch token is required' });
        return;
      }
      const launch = this.deps.launchContexts.consume(token);
      if (!launch) {
        this.sendJson(response, 404, { error: 'launch_context_unavailable' });
        return;
      }
      // 只返回目录提示，绝不建立会话。
      this.sendJson(response, 200, {
        workspaceHint: launch.workspaceHint,
        ...(launch.conversationId ? { conversationId: launch.conversationId } : {}),
      });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/auth/login') {
      this.sendJson(response, 410, {
        error: 'password login removed; use the official account login in MetaWork',
      });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/auth/session') {
      // The local Web session is a transport session, not the user's account.
      // Establish it automatically so the official subscription account is the
      // only user-facing login boundary. Never cache: a cached 200 would replay
      // an old transport session that a Server restart has already discarded.
      response.setHeader('Cache-Control', 'no-store');
      const existing = this.deps.webAuth.getSession(request.headers.cookie);
      const created = existing ? null : this.deps.webAuth.createSession();
      if (created) response.setHeader('Set-Cookie', this.deps.webAuth.sessionCookie(created.sessionToken));
      this.sendJson(response, 200, {
        authenticated: true,
      });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/ws/diagnostics') {
      response.setHeader('Cache-Control', 'no-store');
      const diagnostic = this.getWebSocketDiagnostic(request);
      this.sendJson(response, diagnostic.status, {
        ok: diagnostic.ok,
        reason: diagnostic.reason,
        message: diagnostic.message,
      });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
      if (!this.isAllowedWebSocketOrigin(request.headers.origin, request.headers.host)) {
        this.sendJson(response, 403, { error: 'forbidden_origin' });
        return;
      }
      const session = this.deps.webAuth.getSession(request.headers.cookie);
      if (session) {
        for (const ws of this.wsConnectionsByClient.get(session.clientId) ?? []) ws.close();
        await this.deps.sessionRuntime.closeClient(session.clientId);
      }
      this.deps.webAuth.revokeSession(request.headers.cookie);
      response.writeHead(204, { 'Set-Cookie': this.deps.webAuth.clearSessionCookie() });
      response.end();
      return;
    }

    const provided = bearerTokenFromHeader(request.headers.authorization);
    const authSession = this.deps.webAuth.getSession(request.headers.cookie);
    const authenticated = Boolean(authSession)
      || Boolean(provided && tokenMatches(this.deps.token, provided));
    if (!authenticated) {
      this.sendJson(response, 401, { error: 'unauthorized' });
      return;
    }
    const clientId = authSession?.clientId ?? 'manual-bearer-client';

    if (url.pathname.startsWith('/api/official-auth')) {
      await this.handleOfficialAuth(request, response, url);
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/client/notifications') {
      const cursor = url.searchParams.get('cursor');
      if (cursor && cursor.length > 128) { this.sendJson(response, 400, { error: 'invalid_cursor' }); return; }
      this.sendJson(response, this.deps.clientNotifications ? 200 : 503,
        this.deps.clientNotifications?.read(cursor) ?? { error: 'unavailable' });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/api/client/service-activity') {
      this.sendJson(response, this.deps.serviceActivity ? 200 : 503,
        this.deps.serviceActivity?.() ?? { error: 'unavailable' });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/attachments') {
      await this.handleAttachmentUpload(request, response, url, clientId);
      return;
    }

    const attachmentMatch = /^\/api\/attachments\/([^/]+)$/u.exec(url.pathname);
    if (request.method === 'GET' && attachmentMatch) {
      await this.handleAttachmentDownload(
        request,
        response,
        url,
        clientId,
        decodeURIComponent(attachmentMatch[1]!),
      );
      return;
    }

    const artifactPreviewMatch = /^\/api\/artifacts\/([^/]+)\/preview$/u.exec(url.pathname);    if (request.method === 'GET' && artifactPreviewMatch) {
      await this.handleArtifactPreview(response, decodeURIComponent(artifactPreviewMatch[1]!));
      return;
    }

    const artifactImageMatch = /^\/api\/artifacts\/([^/]+)\/preview-image$/u.exec(url.pathname);
    if (request.method === 'GET' && artifactImageMatch) {
      const reference = url.searchParams.get('reference') ?? '';
      const content = reference.length <= 2048
        ? await this.deps.artifactQuery?.readReportImage(decodeURIComponent(artifactImageMatch[1]!), reference) : undefined;
      this.sendJson(response, 200, { content: content && content.length <= 3 * 1024 * 1024 ? content : null });
      return;
    }

    const artifactDownloadMatch = /^\/api\/artifacts\/([^/]+)\/download$/u.exec(url.pathname);
    if (request.method === 'GET' && artifactDownloadMatch) {
      await this.handleArtifactDownload(request, response, decodeURIComponent(artifactDownloadMatch[1]!), url.searchParams.get('format'));
      return;
    }

    const artifactMatch = /^\/api\/artifacts\/([^/]+)$/u.exec(url.pathname);
    if (request.method === 'GET' && artifactMatch) {
      await this.handleArtifactMetadata(response, decodeURIComponent(artifactMatch[1]!));
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/execution/tasks') {
      this.sendJson(response, 200, this.deps.executionQuery.listTasks());
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/agents/readiness') {
      this.sendJson(response, 200, {
        agents: this.deps.agentReadiness?.getState() ?? [],
      });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/agents/readiness/refresh') {
      const agents = await this.deps.agentReadiness?.refresh({ force: true }) ?? [];
      this.sendJson(response, 200, { agents });
      return;
    }

    const searchResource = /^\/api\/conversations\/([^/]+)\/view\/(search|locate)$/u.exec(url.pathname);
    if (request.method === 'GET' && searchResource) {
      const gateway = this.deps.conversationGateway;
      if (!gateway) { this.sendJson(response, 503, { error: 'observation_unavailable' }); return; }
      try {
        const id = decodeURIComponent(searchResource[1]!);
        const result = searchResource[2] === 'search'
          ? await gateway.observation.search(gateway.accountId, id, url.searchParams.get('q') ?? '', url.searchParams.get('cursor') ?? undefined)
          : await gateway.observation.locate(gateway.accountId, id, url.searchParams.get('turnId') ?? '', url.searchParams.get('taskId') ?? undefined);
        this.sendJson(response, 200, result);
      } catch (error) {
        const reason = (error as Error).message;
        this.sendJson(response, reason === 'conversation_denied' ? 403 : 400, { error: reason });
      }
      return;
    }

    const metadataResource = /^\/api\/conversations\/([^/]+)\/view\/metadata$/u.exec(url.pathname);
    if (request.method === 'GET' && metadataResource) {
      const gateway = this.deps.conversationGateway;
      if (!gateway) { this.sendJson(response, 503, { error: 'observation_unavailable' }); return; }
      try {
        const metadata = await gateway.observation.metadata(gateway.accountId, decodeURIComponent(metadataResource[1]!));
        this.sendJson(response, metadata ? 200 : 404, metadata ?? { error: 'conversation_not_found' });
      } catch { this.sendJson(response, 403, { error: 'conversation_denied' }); }
      return;
    }

    const activityResource = /^\/api\/conversations\/([^/]+)\/view\/activity$/u.exec(url.pathname);
    if (request.method === 'GET' && activityResource) {
      const gateway = this.deps.conversationGateway;
      if (!gateway) { this.sendJson(response, 503, { error: 'observation_unavailable' }); return; }
      try {
        const page = await gateway.observation.activity(gateway.accountId, decodeURIComponent(activityResource[1]!),
          url.searchParams.get('cursor') ?? undefined, url.searchParams.get('pendingCursor') ?? undefined);
        this.sendJson(response, 200, page);
      } catch (error) {
        const reason = (error as Error).message;
        this.sendJson(response, reason === 'conversation_denied' ? 403 : 400, { error: reason });
      }
      return;
    }

    const traceResource = /^\/api\/conversations\/([^/]+)\/view\/trace\/([^/]+)$/u.exec(url.pathname);
    if (request.method === 'GET' && traceResource) {
      const gateway = this.deps.conversationGateway;
      if (!gateway) { this.sendJson(response, 503, { error: 'observation_unavailable' }); return; }
      try {
        const conversationId = decodeURIComponent(traceResource[1]!);
        // The same account/Conversation authorization as baseline and content.
        await gateway.observation.page(gateway.accountId, conversationId);
        const page = await gateway.commands.tracePage(gateway.accountId, conversationId,
          decodeURIComponent(traceResource[2]!), url.searchParams.get('cursor') ?? undefined, 50, url.searchParams.get('latest') === '1');
        this.sendJson(response, 200, page);
      } catch (error) {
        const reason = (error as Error).message;
        this.sendJson(response, reason === 'conversation_denied' ? 403 : 400, { error: reason });
      }
      return;
    }

    const observationResource = /^\/api\/conversations\/([^/]+)\/view(?:\/content\/([a-f0-9]{64}))?$/u.exec(url.pathname);
    if (request.method === 'GET' && observationResource) {
      const gateway = this.deps.conversationGateway;
      if (!gateway) { this.sendJson(response, 503, { error: 'observation_unavailable' }); return; }
      try {
        const conversationId = decodeURIComponent(observationResource[1]!);
        const hash = observationResource[2];
        const result = hash
          ? await gateway.observation.content(gateway.accountId, conversationId, hash,
            Number(url.searchParams.get('offset') ?? '0'), Number(url.searchParams.get('maxBytes') ?? '32768'))
          : await gateway.observation.page(gateway.accountId, conversationId, url.searchParams.get('cursor') ?? undefined,
            undefined, url.searchParams.get('beforeTurn') ?? undefined);
        this.sendJson(response, result ? 200 : 404, result ?? { error: 'content_not_found' });
      } catch (error) {
        const reason = (error as Error).message;
        this.sendJson(response, reason === 'conversation_denied' ? 403 : 400, { error: reason });
      }
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/workspaces') {
      const state = this.deps.sessionRuntime.getClientState(clientId);
      this.sendJson(response, 200, {
        activeWorkspaceId: state.activeWorkspaceId,
        workspaces: await this.deps.sessionRuntime.listWorkspaces(clientId),
      });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/workspaces/browse') {
      // 目录枚举只对浏览器 cookie 会话开放：manual-bearer-client 是共享身份。
      if (!authSession) {
        this.sendJson(response, 403, { error: 'cookie_session_required' });
        return;
      }
      try {
        const result = await this.deps.workspaceDirectoryBrowser.browse(
          url.searchParams.get('path') ?? undefined,
          url.searchParams.get('after') ?? undefined,
        );
        this.sendJson(response, 200, result);
      } catch (error) {
        const code = (error as Error).message;
        const status = code === 'browse_path_forbidden'
          ? 403
          : code === 'browse_path_not_found' ? 404 : 400;
        this.sendJson(response, status, { error: code });
      }
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/workspaces/mkdir') {
      // 新建目录与浏览共用同一边界：只对浏览器 cookie 会话开放，且必须落在
      // 配置的工作目录根内（未配置根时不限）。
      if (!authSession) {
        this.sendJson(response, 403, { error: 'cookie_session_required' });
        return;
      }
      const body = await readRequestBody(request);
      if (typeof body.parentPath !== 'string' || !body.parentPath.trim()
        || typeof body.name !== 'string' || !body.name.trim()) {
        this.sendJson(response, 400, { error: 'workspace directory parent and name are required' });
        return;
      }
      try {
        const created = await createWorkspaceDirectory({
          parentPath: body.parentPath,
          name: body.name,
        }, { workspaceRoot: this.deps.workspaceRoot ?? null });
        this.sendJson(response, 201, { directory: created });
      } catch (error) {
        const code = error instanceof WorkspaceDirectoryCreateError
          ? error.code
          : 'workspace_directory_create_failed';
        const status = code === 'workspace_outside_root' ? 403
          : code === 'directory_exists' ? 409
            : code === 'directory_parent_not_found' ? 404 : 400;
        this.sendJson(response, status, { error: code });
      }
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/workspaces/select') {
      const body = await readRequestBody(request);
      if (typeof body.path !== 'string' || !body.path.trim()) {
        this.sendJson(response, 400, { error: 'workspace path is required' });
        return;
      }
      const selection = await this.deps.sessionRuntime.selectWorkspace(clientId, body.path);
      const state = this.deps.sessionRuntime.getClientState(clientId);
      this.sendJson(response, selection.status === 'failed' ? 400 : 200, {
        selection,
        ...state,
      });
      return;
    }

    const workspaceConversationsMatch = /^\/api\/workspaces\/([^/]+)\/conversations$/u
      .exec(url.pathname);
    if (request.method === 'GET' && workspaceConversationsMatch) {
      const workspaceId = decodeURIComponent(workspaceConversationsMatch[1]!);
      const state = this.deps.sessionRuntime.getClientState(clientId);
      if (workspaceId !== state.activeWorkspaceId) {
        this.sendJson(response, 409, { error: 'workspace is not selected' });
        return;
      }
      try {
        const query = url.searchParams.get('q') ?? '';
        const page = this.deps.sessionRuntime.listSessionPage
          ? await this.deps.sessionRuntime.listSessionPage(clientId, {
            query, cursor: url.searchParams.get('cursor') ?? undefined,
          })
          : { items: await this.deps.sessionRuntime.listSessions(clientId, query), nextCursor: null };
        this.sendJson(response, 200, {
          activeWorkspaceId: state.activeWorkspaceId,
          currentConversationId: state.currentSessionId,
          conversations: page.items, nextCursor: page.nextCursor,
          projectionVersion: page.projectionVersion,
        });
      } catch (error) {
        const code = (error as Error).message;
        if (code === 'stale_directory_cursor' || code === 'directory_rebuilding' || code === 'invalid_cursor') {
          this.sendJson(response, code === 'directory_rebuilding' ? 503 : 409, { error: code });
        } else throw error;
      }
      return;
    }

    if (request.method === 'POST' && workspaceConversationsMatch) {
      const workspaceId = decodeURIComponent(workspaceConversationsMatch[1]!);
      if (workspaceId !== this.deps.sessionRuntime.getClientState(clientId).activeWorkspaceId) {
        this.sendJson(response, 409, { error: 'workspace is not selected' });
        return;
      }
      try {
        this.sendJson(response, 201, await this.deps.sessionRuntime.createSession(clientId));
      } catch (error) {
        const candidate = error as { code?: unknown; agentId?: unknown };
        if (candidate.code === 'required_agent_unavailable') {
          this.sendJson(response, 409, {
            code: candidate.code,
            ...(typeof candidate.agentId === 'string' ? { agentId: candidate.agentId } : {}),
          });
          return;
        }
        throw error;
      }
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/conversations/clear-all') {
      this.sendJson(response, 200, await this.deps.sessionRuntime.clearAllSessions(clientId));
      return;
    }

    const conversationAttachMatch = /^\/api\/conversations\/([^/]+)\/attach$/u.exec(url.pathname);
    if (request.method === 'POST' && conversationAttachMatch) {
      this.sendJson(
        response,
        200,
        await this.deps.sessionRuntime.activateSession(
          clientId,
          decodeURIComponent(conversationAttachMatch[1]!),
          url.searchParams.get('workspaceId') ?? undefined,
        ),
      );
      return;
    }

    const conversationMatch = /^\/api\/conversations\/([^/]+)$/u.exec(url.pathname);
    if (request.method === 'DELETE' && conversationMatch) {
      const outcome = await this.deps.sessionRuntime.deleteSession(
        clientId,
        decodeURIComponent(conversationMatch[1]!),
      );
      if (outcome === 'running') {
        this.sendJson(response, 409, { error: '会话仍有未停止的任务，请先停止后再删除。' });
        return;
      }
      if (outcome === 'not_found') {
        this.sendJson(response, 404, { error: 'session not found' });
        return;
      }
      if (outcome === 'deletion_pending') {
        this.sendJson(response, 202, { status: 'deletion_pending' });
        return;
      }
      response.writeHead(204);
      response.end();
      return;
    }
    if (request.method === 'GET' && conversationMatch) {
      const record = await this.deps.sessionRuntime.readSession(
        clientId,
        decodeURIComponent(conversationMatch[1]!),
        url.searchParams.get('cursor') ?? undefined,
      );
      if (!record) {
        this.sendJson(response, 404, { error: 'session not found' });
        return;
      }
      this.sendJson(response, 200, record);
      return;
    }

    const conversationHistoryMatch = /^\/api\/conversations\/([^/]+)\/history$/u.exec(url.pathname);
    if (request.method === 'GET' && conversationHistoryMatch) {
      const record = await this.deps.sessionRuntime.readBrowsableSession(
        clientId,
        decodeURIComponent(conversationHistoryMatch[1]!),
        url.searchParams.get('cursor') ?? undefined,
      );
      if (!record) {
        this.sendJson(response, 404, { error: 'session not found' });
        return;
      }
      this.sendJson(response, 200, record);
      return;
    }

    const taskMatch = /^\/api\/execution\/tasks\/([^/]+)$/u.exec(url.pathname);
    if (request.method === 'GET' && taskMatch) {
      const timeline = this.deps.executionQuery.projectTimeline(decodeURIComponent(taskMatch[1]));
      if (!timeline) {
        this.sendJson(response, 404, { error: 'task not found' });
        return;
      }
      this.sendJson(response, 200, timeline);
      return;
    }

    const workGraphMatch = /^\/api\/execution\/tasks\/([^/]+)\/work-graph$/u.exec(url.pathname);
    if (request.method === 'GET' && workGraphMatch) {
      const projection = this.deps.executionQuery.projectWorkGraph?.(
        decodeURIComponent(workGraphMatch[1]!),
      );
      if (!projection) {
        this.sendJson(response, 404, { error: 'work graph not found' });
        return;
      }
      this.sendJson(response, 200, projection);
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/config') {
      this.sendJson(response, 200, {
        ...await this.deps.configQuery.getActive(),
        runningRevisionId: this.deps.runningRevisionId,
        ...(this.deps.configurationRuntime?.getState() ?? {}),
      });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/usage/timeline') {
      response.setHeader('Cache-Control', 'no-store');
      if (!this.deps.tokenUsageQuery) {
        this.sendJson(response, 503, { error: 'usage_unavailable' });
        return;
      }
      try {
        const allowed = new Set(['period', 'groupBy', 'start', 'end']);
        for (const key of url.searchParams.keys()) {
          if (!allowed.has(key) || url.searchParams.getAll(key).length !== 1) throw new UsageRangeError('usage_invalid_query');
        }
        this.sendJson(response, 200, this.deps.tokenUsageQuery.read(Object.fromEntries(url.searchParams)));
      } catch (error) {
        this.sendJson(response, error instanceof UsageRangeError ? 400 : 503, {
          error: error instanceof UsageRangeError ? error.message : 'usage_unavailable',
        });
      }
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/memory/status') {
      if (!this.deps.memoryQuery) {
        this.sendJson(response, 503, { error: 'memory management unavailable' });
        return;
      }
      this.sendJson(response, 200, await this.deps.memoryQuery.status());
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/memory/export') {
      if (!this.deps.memoryQuery) {
        this.sendJson(response, 503, { error: 'memory management unavailable' });
        return;
      }
      const controller = new AbortController();
      const cancel = () => controller.abort();
      response.once('close', cancel);
      response.setHeader('Cache-Control', 'no-store');
      try {
        const result = await this.deps.memoryQuery.exportAssets(controller.signal);
        if (response.destroyed) return;
        response.setHeader('Content-Disposition', 'attachment; filename="metawork-memory.json"');
        this.sendJson(response, 200, result);
      } catch (error) {
        if (response.destroyed) return;
        const code = error instanceof Error ? error.message : 'memory_export_failed';
        const status = code === 'memory_export_too_large' ? 413 : code === 'memory_export_busy' ? 429
          : code === 'memory_export_changed' || code === 'memory_asset_listing_incomplete' ? 409 : 503;
        this.sendJson(response, status, { error: code });
      } finally {
        response.off('close', cancel);
      }
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/memory/assets') {
      if (!this.deps.memoryQuery) {
        this.sendJson(response, 503, { error: 'memory management unavailable' });
        return;
      }
      const limit = boundedQueryInt(url.searchParams.get('limit'), 50, 1, 200);
      const offset = boundedQueryInt(url.searchParams.get('offset'), 0, 0, 100_000);
      this.sendJson(response, 200, await this.deps.memoryQuery.listAssets({ limit, offset,
        ...(url.searchParams.get('q')?.trim() ? { query: url.searchParams.get('q')!.trim() } : {}),
        ...(url.searchParams.get('type') ? { type: url.searchParams.get('type')! } : {}),
        ...(['l1', 'l2', 'l3'].includes(url.searchParams.get('layer') ?? '')
          ? { layer: url.searchParams.get('layer') as 'l1' | 'l2' | 'l3' } : {}),
        ...(['true', 'false'].includes(url.searchParams.get('enabled') ?? '')
          ? { enabled: url.searchParams.get('enabled') === 'true' } : {}),
      }));
      return;
    }

    if (request.method === 'GET' && url.pathname.startsWith('/api/memory/assets/')) {
      if (!this.deps.memoryQuery) {
        this.sendJson(response, 503, { error: 'memory management unavailable' });
        return;
      }
      const memoryId = decodeURIComponent(url.pathname.slice('/api/memory/assets/'.length)).trim();
      const asset = await this.deps.memoryQuery.getAsset({ memoryId });
      this.sendJson(response, asset ? 200 : 404, asset ?? { error: 'memory asset not found' });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/memory/assets/enabled') {
      if (!this.deps.memoryQuery) {
        this.sendJson(response, 503, { error: 'memory management unavailable' });
        return;
      }
      const body = await readRequestBody(request);
      const memoryId = typeof body.memoryId === 'string' ? body.memoryId.trim() : '';
      if (!memoryId) {
        this.sendJson(response, 400, { error: 'memoryId is required' });
        return;
      }
      if (typeof body.enabled !== 'boolean') {
        this.sendJson(response, 400, { error: 'enabled must be a boolean' });
        return;
      }
      const updated = await this.deps.memoryQuery.setEnabled({ memoryId, enabled: body.enabled });
      if (!updated) {
        this.sendJson(response, 404, { error: 'memory asset not found' });
        return;
      }
      this.sendJson(response, 200, updated);
      return;
    }

    if (request.method === 'DELETE' && url.pathname.startsWith('/api/memory/assets/')) {
      if (!this.deps.memoryQuery) {
        this.sendJson(response, 503, { error: 'memory management unavailable' });
        return;
      }
      const memoryId = decodeURIComponent(url.pathname.slice('/api/memory/assets/'.length)).trim();
      if (!memoryId) {
        this.sendJson(response, 400, { error: 'memoryId is required' });
        return;
      }
      const deleted = await this.deps.memoryQuery.deleteAsset({ memoryId });
      if (!deleted) {
        this.sendJson(response, 404, { error: 'memory asset not found' });
        return;
      }
      this.sendJson(response, 200, { deleted: true });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/config/activation-status') {      const runtime = this.deps.configurationRuntime?.getState();
      if (!runtime) {
        this.sendJson(response, 503, { error: 'configuration runtime status unavailable' });
        return;
      }
      this.sendJson(response, 200, runtime);
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/config/completion') {
      if (!this.deps.configQuery.getCompletion) {
        this.sendJson(response, 503, { error: 'configuration completion unavailable' });
        return;
      }
      this.sendJson(response, 200, await this.deps.configQuery.getCompletion());
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/config/discover-models') {
      if (!this.deps.configQuery.discoverProviderModels) {
        this.sendJson(response, 503, { error: 'provider model discovery unavailable' });
        return;
      }
      const body = await readRequestBody(request);
      const baseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      const providerRef = typeof body.providerRef === 'string' ? body.providerRef.trim() : '';
      const protocol = body.protocol;
      if (protocol !== undefined && protocol !== 'openai-compatible'
        && protocol !== 'openai-responses' && protocol !== 'anthropic') {
        this.sendJson(response, 400, { error: 'Unsupported Provider protocol' });
        return;
      }
      const isPublicOpenRouter = /openrouter\.ai/iu.test(baseUrl);
      if (!baseUrl || (!apiKey && !providerRef && !isPublicOpenRouter)) {
        this.sendJson(response, 400, {
          error: 'baseUrl and one of apiKey/providerRef are required',
        });
        return;
      }
      this.sendJson(
        response,
        200,
        await this.deps.configQuery.discoverProviderModels({
          baseUrl,
          ...(protocol ? { protocol } : {}),
          ...(apiKey ? { apiKey } : {}),
          ...(providerRef ? { providerRef } : {}),
        }),
      );
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/config/agent-capabilities') {
      if (!this.deps.configQuery.describeAgentCapabilities) {
        this.sendJson(response, 503, { error: '智能体能力整理服务不可用' });
        return;
      }
      const body = await readRequestBody(request);
      const input = AgentCapabilityDescriptionInputSchema.safeParse(body);
      if (!input.success) {
        this.sendJson(response, 400, { error: '请选择智能体使用的模型后再更新能力说明。' });
        return;
      }
      this.sendJson(response, 200, await this.deps.configQuery.describeAgentCapabilities(input.data, (body as Record<string, unknown>).refresh === true));
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/config/model-routing-profile') {
      if (!this.deps.configQuery.summarizeModelInformation) {
        this.sendJson(response, 503, { error: '模型信息提炼服务不可用' });
        return;
      }
      const body = await readRequestBody(request);
      const payload = body as Record<string, unknown>;
      const catalogModelId = typeof payload.catalogModelId === 'string' ? payload.catalogModelId.trim() : '';
      if (!catalogModelId || catalogModelId.length > 256) {
        this.sendJson(response, 400, { error: 'catalogModelId is required' });
        return;
      }
      // 只接受“引用”：Provider 与模型由本机配置解析，客户端提供的
      // baseUrl、凭证或其它事实一律不参与本机决策。
      const providerRef = typeof payload.providerRef === 'string' ? payload.providerRef.trim() : '';
      const modelId = typeof payload.modelId === 'string' ? payload.modelId.trim() : '';
      const baseUrl = typeof payload.baseUrl === 'string' ? payload.baseUrl.trim() : '';
      if (providerRef.length > 128 || modelId.length > 256 || baseUrl.length > 512) {
        this.sendJson(response, 400, { error: 'providerRef or modelId is invalid' });
        return;
      }
      if (Boolean(providerRef) !== Boolean(modelId)) {
        this.sendJson(response, 400, { error: 'providerRef and modelId must be provided together' });
        return;
      }
      const preferredModel = providerRef && modelId
        ? { providerRef, modelId, ...(baseUrl ? { baseUrl } : {}) }
        : undefined;
      this.sendJson(response, 200, await this.deps.configQuery.summarizeModelInformation(catalogModelId, preferredModel));
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/config/model-manual-information') {
      if (!this.deps.configQuery.fetchManualModelInformation) {
        this.sendJson(response, 503, { error: 'manual model information unavailable' });
        return;
      }
      const body = await readRequestBody(request);
      const sourceUrl = typeof body.sourceUrl === 'string' ? body.sourceUrl.trim() : '';
      if (!sourceUrl || sourceUrl.length > 2_000) {
        this.sendJson(response, 400, { error: 'sourceUrl is required and must be at most 2000 characters' });
        return;
      }
      try {
        this.sendJson(response, 200, await this.deps.configQuery.fetchManualModelInformation(sourceUrl));
      } catch (error) {
        this.sendJson(response, 422, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/config/agent-responsibility') {
      if (!this.deps.configQuery.suggestAgentResponsibility) {
        this.sendJson(response, 503, { error: 'settings assistant unavailable' });
        return;
      }
      const body = await readRequestBody(request);
      const payload = isRecord(body) ? body : {};
      const agentClassRef = typeof payload.agentClassRef === 'string' ? payload.agentClassRef.trim() : '';
      const sourceText = typeof payload.sourceText === 'string' ? payload.sourceText : '';
      const modelFacts = Array.isArray(payload.modelFacts)
        ? payload.modelFacts.filter((fact): fact is Record<string, unknown> => isRecord(fact)).flatMap(fact => {
          const modelRef = typeof fact.modelRef === 'string' ? fact.modelRef.trim() : '';
          const modelId = typeof fact.modelId === 'string' ? fact.modelId.trim() : '';
          const capabilities = Array.isArray(fact.capabilities)
            ? fact.capabilities.filter((value): value is string => typeof value === 'string')
            : [];
          const publicFacts = parsePublicFacts(fact.publicFacts);
          const routingNotes = parseRoutingNotes(fact.routingNotes);
          return modelRef && modelId ? [{
            modelRef,
            modelId,
            capabilities,
            ...(typeof fact.description === 'string' ? { description: fact.description } : {}),
            ...(routingNotes ? { routingNotes } : {}),
            ...(typeof fact.contextLimit === 'number' ? { contextLimit: fact.contextLimit } : {}),

            ...(publicFacts ? { publicFacts } : {}),
          }] : [];
        })
        : [];
      if (!agentClassRef) {
        this.sendJson(response, 400, { error: 'agentClassRef is required' });
        return;
      }
      this.sendJson(response, 200, await this.deps.configQuery.suggestAgentResponsibility({
        agentClassRef,
        sourceText,
        ...(modelFacts.length > 0 ? { modelFacts } : {}),
        ...(payload.config !== undefined ? { config: payload.config } : {}),
      }));
      return;
    }

    if ((request.method === 'GET' || request.method === 'POST') && url.pathname === '/api/config/executors') {
      if (!this.deps.configQuery.getExecutorManagement) {
        this.sendJson(response, 503, { error: 'Executor configuration unavailable' });
        return;
      }
      const body = request.method === 'POST' ? await readRequestBody(request) : {};
      this.sendJson(response, 200, await this.deps.configQuery.getExecutorManagement(body.config));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/config/executors/prepare') {
      if (!this.deps.configQuery.prepareExecutor) {
        this.sendJson(response, 503, { error: 'Executor configuration unavailable' });
        return;
      }
      const body = await readRequestBody(request);
      if (typeof body.baseRevisionId !== 'string' || !body.baseRevisionId.trim() || !isRecord(body.change)) {
        this.sendJson(response, 400, { error: 'baseRevisionId and change are required' });
        return;
      }
      this.sendJson(response, 200, await this.deps.configQuery.prepareExecutor({
        baseRevisionId: body.baseRevisionId, change: body.change,
        ...(body.config !== undefined ? { config: body.config } : {}),
      }));
      return;
    }

    const capabilityManualMatch = /^\/api\/config\/executors\/([^/]+)\/capability-manual$/u
      .exec(url.pathname);
    if (request.method === 'GET' && capabilityManualMatch) {
      if (!this.deps.configQuery.getExecutorCapabilityManual) {
        this.sendJson(response, 503, { error: 'Executor capability manual unavailable' });
        return;
      }
      try {
        const manual = await this.deps.configQuery.getExecutorCapabilityManual(
          decodeURIComponent(capabilityManualMatch[1]!),
          url.searchParams.get('revisionId') ?? undefined,
        );
        this.sendJson(response, 200, manual);
      } catch (error) {
        this.sendJson(response, 404, { error: (error as Error).message });
      }
      return;
    }

    const capabilityManualAnalysisMatch =
      /^\/api\/config\/executors\/([^/]+)\/capability-manual\/analyze$/u.exec(url.pathname);
    if (request.method === 'POST' && capabilityManualAnalysisMatch) {
      if (!this.deps.configQuery.analyzeExecutorManual) {
        this.sendJson(response, 503, { error: 'Executor capability manual analysis unavailable' });
        return;
      }
      const body = await readRequestBody(request);
      if (typeof body.baseRevisionId !== 'string'
        || !body.baseRevisionId.trim()
        || typeof body.sourceText !== 'string') {
        this.sendJson(response, 400, { error: 'baseRevisionId and sourceText are required' });
        return;
      }
      try {
        const analysis = await this.deps.configQuery.analyzeExecutorManual(
          decodeURIComponent(capabilityManualAnalysisMatch[1]!),
          {
            baseRevisionId: body.baseRevisionId,
            sourceText: body.sourceText,
            ...(isRecord(body.config) ? { config: body.config } : {}),
          },
        );
        this.sendJson(response, 200, analysis);
      } catch (error) {
        if ((error as { code?: string }).code === 'runtime_busy') throw error;
        this.sendJson(response, 422, { error: (error as Error).message });
      }
      return;
    }

    const capabilityManualCompileMatch =
      /^\/api\/config\/executors\/([^/]+)\/capability-manual\/compile$/u.exec(url.pathname);
    if (request.method === 'POST' && capabilityManualCompileMatch) {
      if (!this.deps.configQuery.compileExecutorManual) {
        this.sendJson(response, 503, { error: 'Executor capability profile compiler unavailable' });
        return;
      }
      const body = await readRequestBody(request);
      if (typeof body.baseRevisionId !== 'string'
        || !body.baseRevisionId.trim()
        || typeof body.sourceText !== 'string') {
        this.sendJson(response, 400, { error: 'baseRevisionId and sourceText are required' });
        return;
      }
      try {
        const compilation = await this.deps.configQuery.compileExecutorManual(
          decodeURIComponent(capabilityManualCompileMatch[1]!),
          {
            baseRevisionId: body.baseRevisionId,
            sourceText: body.sourceText,
            ...(isRecord(body.config) ? { config: body.config } : {}),
          },
        );
        this.sendJson(response, 200, compilation);
      } catch (error) {
        if ((error as { code?: string }).code === 'runtime_busy') throw error;
        this.sendJson(response, 422, { error: (error as Error).message });
      }
      return;
    }

    const capabilityManualPreviewMatch =
      /^\/api\/config\/executors\/([^/]+)\/capability-manual\/preview$/u.exec(url.pathname);
    if (request.method === 'POST' && capabilityManualPreviewMatch) {
      if (!this.deps.configQuery.previewExecutorCapabilityManual) {
        this.sendJson(response, 503, { error: 'Executor capability manual preview unavailable' });
        return;
      }
      const body = await readRequestBody(request);
      if (typeof body.baseRevisionId !== 'string'
        || !body.baseRevisionId.trim()
        || !isRecord(body.config)) {
        this.sendJson(response, 400, { error: 'baseRevisionId and config are required' });
        return;
      }
      try {
        const manual = await this.deps.configQuery.previewExecutorCapabilityManual(
          decodeURIComponent(capabilityManualPreviewMatch[1]!),
          {
            baseRevisionId: body.baseRevisionId,
            config: body.config,
          },
        );
        this.sendJson(response, 200, manual);
      } catch (error) {
        this.sendJson(response, 422, { error: (error as Error).message });
      }
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/config/revisions') {
      this.sendJson(response, 200, await this.deps.configQuery.listRevisions());
      return;
    }

    const revisionMatch = /^\/api\/config\/revisions\/([^/]+)$/u.exec(url.pathname);
    if (request.method === 'GET' && revisionMatch) {
      const snapshot = await this.deps.configQuery.getSnapshot(decodeURIComponent(revisionMatch[1]));
      if (!snapshot) {
        this.sendJson(response, 404, { error: 'revision not found' });
        return;
      }
      this.sendJson(response, 200, snapshot);
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/config/activate') {
      const body = await readRequestBody(request);
      if (!body.baseRevisionId || typeof body.config !== 'object') {
        this.sendJson(response, 400, { error: 'baseRevisionId and config are required' });
        return;
      }
      const secrets = isRecord(body.secrets)
        ? Object.fromEntries(Object.entries(body.secrets).filter(
          ([providerRef, value]) => isSafeProviderRef(providerRef) && typeof value === 'string',
        ))
        : undefined;
      // A blank key means "keep the stored credential"; only forward a real
      // replacement so the activation transaction never clears it.
      const spanApiKey = typeof body.spanApiKey === 'string' && body.spanApiKey.trim().length > 0
        ? body.spanApiKey.trim()
        : undefined;
      const result = this.withRuntimeRevision(
        await this.deps.configQuery.activate(body.baseRevisionId, body.config, secrets, spanApiKey),
      );
      const status = result.code === 'runtime_busy' || result.code === 'restart_required'
        || result.code === 'revision_conflict' ? 409
          : result.code === 'invalid_configuration' ? 422
            : 200;
      this.sendJson(response, status, result);
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/config/skills') {
      if (!this.deps.configQuery.skills) {
        this.sendJson(response, 503, { error: 'Skill management unavailable' });
        return;
      }
      this.sendJson(response, 200, await this.deps.configQuery.skills.list());
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/config/skills/credentials') {
      if (!this.deps.configQuery.skills) {
        this.sendJson(response, 503, { error: 'Skill management unavailable' });
        return;
      }
      const body = await readRequestBody(request);
      const credential = typeof body.credential === 'string' ? body.credential.trim() : '';
      if (!/^[a-z][a-z0-9-]{0,63}$/u.test(credential)) {
        this.sendJson(response, 400, { error: 'invalid credential' });
        return;
      }
      const value = typeof body.value === 'string' ? body.value : '';
      this.sendJson(response, 200, await this.deps.configQuery.skills.saveCredential({
        credential,
        value,
      }));
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/config/skills/verify') {
      if (!this.deps.configQuery.skills) {
        this.sendJson(response, 503, { error: 'Skill management unavailable' });
        return;
      }
      const body = await readRequestBody(request);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!/^[a-z0-9-]{1,64}$/u.test(name)) {
        this.sendJson(response, 400, { error: 'invalid skill name' });
        return;
      }
      this.sendJson(response, 200, await this.deps.configQuery.skills.verify({ name }));
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/config/skills/user') {
      if (!this.deps.configQuery.skills) {
        this.sendJson(response, 503, { error: 'Skill management unavailable' });
        return;
      }
      const body = await readRequestBody(request);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const path = typeof body.path === 'string' ? body.path.trim() : '';
      try {
        this.sendJson(response, 200, await this.deps.configQuery.skills.registerUserSkill({
          name,
          path,
        }));
      } catch (error) {
        this.sendJson(response, 400, {
          error: error instanceof Error ? error.message : 'invalid skill registration',
        });
        return;
      }
      return;
    }

    if (request.method === 'DELETE' && url.pathname === '/api/config/skills/user') {
      if (!this.deps.configQuery.skills) {
        this.sendJson(response, 503, { error: 'Skill management unavailable' });
        return;
      }
      const name = (url.searchParams.get('name') ?? '').trim();
      if (!/^[a-z0-9-]{1,64}$/u.test(name)) {
        this.sendJson(response, 400, { error: 'invalid skill name' });
        return;
      }
      this.sendJson(response, 200, await this.deps.configQuery.skills.unregisterUserSkill(name));
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/config/secrets/status') {
      const rawRefs = (url.searchParams.get('providers') ?? '')
        .split(',')
        .map(value => value.trim())
        .filter(Boolean);
      if (rawRefs.some(providerRef => !isSafeProviderRef(providerRef))) {
        this.sendJson(response, 400, { error: 'invalid providerRef' });
        return;
      }
      const refs = rawRefs.slice(0, 64);
      this.sendJson(response, 200, await this.deps.configQuery.getSecretStatus(refs));
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/config/secrets/verify') {
      const body = await readRequestBody(request);
      if (!body.providerRef) {
        this.sendJson(response, 400, { error: 'providerRef is required' });
        return;
      }
      this.sendJson(
        response,
        200,
        await this.deps.configQuery.verifySecret(body.providerRef, body.baseUrl),
      );
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/config/routing/span/status') {
      if (!this.deps.configQuery.getSpanCredentialStatus) {
        this.sendJson(response, 503, { error: 'Span credential status unavailable' });
        return;
      }
      this.sendJson(response, 200, await this.deps.configQuery.getSpanCredentialStatus());
      return;
    }

    this.sendJson(response, 404, { error: 'not found', path: url.pathname });
  }

  private async handleOfficialAuth(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
  ): Promise<void> {
    const authorization = this.deps.officialAuthorization;
    if (!authorization) {
      this.sendJson(response, 503, { error: 'official_authorization_unavailable' });
      return;
    }
    response.setHeader('Cache-Control', 'no-store');
    if (request.method === 'GET' && url.pathname === '/api/official-auth/status') {
      this.sendJson(response, 200, authorization.getStatus());
      return;
    }
    if (!this.isAllowedWebSocketOrigin(request.headers.origin, request.headers.host)) {
      this.sendJson(response, 403, { error: 'forbidden_origin' });
      return;
    }
    try {
      if (request.method === 'GET' && url.pathname === '/api/official-auth/plans') {
        this.sendJson(response, 200, await authorization.getPlans());
        return;
      }
      if (request.method === 'POST' && url.pathname === '/api/official-auth/email/code') {
        const body = await readRequestBody(request);
        const email = typeof body.email === 'string' ? body.email.trim() : '';
        if (!email) {
          this.sendJson(response, 400, { error: 'email is required' });
          return;
        }
        this.sendJson(response, 200, await authorization.sendEmailCode(email));
        return;
      }
      if (request.method === 'POST' && url.pathname === '/api/official-auth/register') {
        const body = await readRequestBody(request);
        const email = typeof body.email === 'string' ? body.email.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        if (!email || !password || !code) {
          this.sendJson(response, 400, { error: 'email, password and code are required' });
          return;
        }
        await authorization.register(email, password, code);
        this.sendJson(response, 201, { registered: true }); return;
      }
      if (request.method === 'POST' && url.pathname === '/api/official-auth/login') {
        const body = await readRequestBody(request);
        const email = typeof body.email === 'string' ? body.email.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!email || !password) {
          this.sendJson(response, 400, { error: 'email and password are required' });
          return;
        }
        this.sendJson(response, 200, await authorization.login(email, password));
        return;
      }
      if (request.method === 'POST' && url.pathname === '/api/official-auth/logout') {
        await authorization.logout();
        response.writeHead(204);
        response.end();
        return;
      }
      if (request.method === 'POST' && url.pathname === '/api/official-auth/verify') {
        this.sendJson(response, 200, await authorization.verifyForProduction());
        return;
      }
      if (request.method === 'POST' && url.pathname === '/api/official-auth/orders') {
        const body = await readRequestBody(request);
        const plan = body.plan === 'trial' || body.plan === 'monthly' || body.plan === 'annual' ? body.plan : null;
        const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
        if (!plan || !idempotencyKey) { this.sendJson(response, 400, { error: 'plan and idempotencyKey are required' }); return; }
        this.sendJson(response, 201, await authorization.createOrder(plan, idempotencyKey));
        return;
      }
      const payMatch = /^\/api\/official-auth\/orders\/([A-Za-z0-9_-]+)\/pay$/u.exec(url.pathname);
      if (request.method === 'POST' && payMatch) {
        this.sendJson(response, 200, await authorization.payOrder(payMatch[1]));
        return;
      }
      const orderCloseMatch = /^\/api\/official-auth\/orders\/([A-Za-z0-9_-]+)\/close$/u.exec(url.pathname);
      if (request.method === 'POST' && orderCloseMatch) {
        this.sendJson(response, 200, await authorization.closeOrder(orderCloseMatch[1]));
        return;
      }
      const orderDetailMatch = /^\/api\/official-auth\/orders\/([A-Za-z0-9_-]+)$/u.exec(url.pathname);
      if (request.method === 'GET' && orderDetailMatch) {
        this.sendJson(response, 200, await authorization.refreshOrder(orderDetailMatch[1]));
        return;
      }
      if (request.method === 'GET' && url.pathname === '/api/official-auth/orders') {
        this.sendJson(response, 200, await authorization.listOrders());
        return;
      }
    } catch (error) {
      const authError = error instanceof OfficialAuthorizationError ? error : null;
      const code = authError?.code ?? (error as { code?: string }).code;
      const status = code === 'already_logged_in' ? 409
        : code === 'invalid_credentials' || code === 'session_invalid' ? 401
          : code === 'entitlement_inactive' ? 402
            : code === 'verification_unavailable' || code === 'payment_unavailable' ? 503 : 400;
      this.sendJson(response, status, { error: code ?? 'official_authorization_failed', message: authError ? authError.message : '官方账号操作失败，请重试。' });
      return;
    }
    this.sendJson(response, 404, { error: 'not_found' });
  }

  private artifactFailureStatus(reason: string): number {
    if (reason === 'unauthorized') return 403;
    if (reason === 'unavailable') return 410;
    if (reason === 'unsupported') return 415;
    return 404;
  }

  private async handleArtifactMetadata(
    response: ServerResponse,
    artifactId: string,
  ): Promise<void> {
    const service = this.deps.artifactQuery;
    if (!service) {
      this.sendJson(response, 503, { error: 'artifact preview unavailable' });
      return;
    }
    const result: ArtifactMetadataResult = await service.getMetadata(artifactId);
    if (!result.ok) {
      this.sendJson(response, this.artifactFailureStatus(result.reason), { error: result.reason });
      return;
    }
    this.sendJson(response, 200, { artifact: result.artifact });
  }

  private async handleArtifactPreview(
    response: ServerResponse,
    artifactId: string,
  ): Promise<void> {
    const service = this.deps.artifactQuery;
    if (!service) {
      this.sendJson(response, 503, { error: 'artifact preview unavailable' });
      return;
    }
    const result: ArtifactPreviewResult = await service.readPreview(artifactId);
    if (!result.ok) {
      this.sendJson(response, this.artifactFailureStatus(result.reason), { error: result.reason });
      return;
    }
    this.sendJson(response, 200, {
      artifact: result.artifact,
      content: result.content,
      ...(result.renderedHtml ? { renderedHtml: result.renderedHtml } : {}),
    });
  }

  private async handleArtifactDownload(
    request: IncomingMessage,
    response: ServerResponse,
    artifactId: string,
    format: string | null = null,
  ): Promise<void> {
    if (format !== null && format !== 'original' && format !== 'pdf') {
      this.sendJson(response, 400, { error: 'unsupported_download_format' });
      return;
    }
    const service = this.deps.artifactQuery;
    if (!service) {
      this.sendJson(response, 503, { error: 'artifact preview unavailable' });
      return;
    }
    const result: ArtifactDownloadResult = await service.resolveDownload(artifactId);
    if (!result.ok) {
      this.sendJson(response, this.artifactFailureStatus(result.reason), { error: result.reason });
      return;
    }
    if (format === 'pdf') {
      if (result.artifact.previewKind !== 'markdown') {
        this.sendJson(response, 415, { error: 'pdf_requires_markdown' });
        return;
      }
      try {
        const { createReportPdf, reportPdfName } = await import('./report-pdf.js');
        const source = result.content.toString('utf8');
        const pdf = await createReportPdf(source, result.artifact.displayName,
          reference => service.readReportImage(artifactId, reference));
        const name = reportPdfName(result.artifact.displayName).replace(/[^\w.\-\u4e00-\u9fff]+/gu, '_');
        response.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': pdf.byteLength,
          'Cache-Control': 'no-store',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
          'X-Content-Type-Options': 'nosniff',
        });
        response.end(pdf);
      } catch (error) {
        console.error('[MetaWork Web] PDF export failed', { artifactId, message: (error as Error).message });
        this.sendJson(response, 500, { error: 'pdf_export_failed' });
      }
      return;
    }
    try {
      const dispositionName = result.artifact.displayName.replace(/[^\w.\-\u4e00-\u9fff]+/gu, '_');
      response.writeHead(200, {
        'Content-Type': result.artifact.mediaType,
        'Content-Length': result.content.byteLength,
        'Cache-Control': 'no-cache',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(dispositionName)}`,
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(result.content);
      return;
    } catch (error) {
      if (!response.headersSent) {
        this.sendJson(response, 410, { error: 'unavailable', detail: (error as Error).message });
        return;
      }
      response.destroy(error as Error);
    }
  }

  private async handleStatic(response: ServerResponse, pathname: string, headOnly = false): Promise<void> {
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/u, '');
    const filePath = normalize(join(this.deps.webDistDir, relative));
    const root = resolve(this.deps.webDistDir);
    if (!filePath.startsWith(root) || !existsSync(filePath) || !statSync(filePath).isFile()) {
      const index = join(this.deps.webDistDir, 'index.html');
      if (!existsSync(index)) {
        this.sendText(response, 404, 'web dist not found; run `cd web && npm run build` first');
        return;
      }
      this.sendFile(response, index, headOnly);
      return;
    }
    this.sendFile(response, filePath, headOnly);
  }

  private sendFile(response: ServerResponse, filePath: string, headOnly = false): void {
    const type = MIME[extname(filePath)] ?? 'application/octet-stream';
    response.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-cache',
      // Public compiled assets are also loaded by the opaque-origin document
      // sandbox. API/file responses never receive this CORS grant.
      'Access-Control-Allow-Origin': '*',
    });
    if (headOnly) {
      response.end();
      return;
    }
    createReadStream(filePath).pipe(response);
  }

  private rejectUpgrade(socket: Socket, status: number, message: string): void {
    socket.end(
      `HTTP/1.1 ${status} ${message}\r\n`
      + 'Connection: close\r\n'
      + 'Content-Length: 0\r\n'
      + '\r\n',
    );
  }

  private getWebSocketDiagnostic(request: IncomingMessage): WebSocketDiagnostic {
    if (!this.isAllowedWebSocketOrigin(request.headers.origin, request.headers.host)) {
      return {
        ok: false,
        status: 403,
        reason: 'forbidden_origin',
        message: 'WebSocket Origin 不在服务端允许范围内。',
      };
    }
    if (!this.deps.webAuth.hasSession(request.headers.cookie)) {
      return {
        ok: false,
        status: 401,
        reason: 'unauthorized',
        message: 'Web 会话 Cookie 无效或已过期。',
      };
    }
    return {
      ok: true,
      status: 200,
      reason: 'ready',
      message: 'WebSocket 可以连接。',
    };
  }

  private logWebSocketRejection(request: IncomingMessage, reason: string): void {
    console.warn('[MetaWork Web] WebSocket 握手拒绝', {
      path: request.url ?? '/',
      origin: request.headers.origin ?? null,
      hasSessionCookie: this.deps.webAuth.hasSession(request.headers.cookie),
      reason,
    });
  }

  private withRuntimeRevision(result: ActivateResult): ActivateResult {
    const runtime = this.deps.configurationRuntime?.getState();
    const activeRevisionId = result.ok
      ? result.revisionId ?? runtime?.activeRevisionId ?? this.deps.runningRevisionId
      : result.activeRevisionId ?? runtime?.activeRevisionId ?? this.deps.runningRevisionId;
    const runtimeRevisionId = runtime?.runtimeRevisionId ?? this.deps.runningRevisionId;
    return {
      ...result,
      activeRevisionId,
      runningRevisionId: runtimeRevisionId,
      restartRequired: result.restartRequired ?? activeRevisionId !== runtimeRevisionId,
    };
  }

  private sendJson(response: ServerResponse, status: number, body: unknown): void {
    // API state and transient errors must not survive an account/session change
    // or a repaired publication through the browser's heuristic HTTP cache.
    response.setHeader('Cache-Control', 'no-store');
    this.sendText(response, status, `${JSON.stringify(body)}\n`, 'application/json; charset=utf-8');
  }

  private sendText(
    response: ServerResponse,
    status: number,
    body: string,
    contentType = 'text/plain; charset=utf-8',
  ): void {
    response.writeHead(status, { 'Content-Type': contentType });
    response.end(body);
  }
}

interface RequestBody {
  protocol?: unknown;
  change?: unknown;
  token?: string;
  email?: string;
  plan?: string;
  idempotencyKey?: string;
  username?: string;
  password?: string;
  baseRevisionId?: string;
  sourceText?: string;
  parentPath?: string;
  name?: string;
  config?: unknown;
  targetRevisionId?: string;
  providerRef?: string;
  baseUrl?: string;
  apiKey?: string;
  /** Transient Span OpenRouter credential; never persisted in the config body. */
  spanApiKey?: string;
  sourceUrl?: string;
  secrets?: Record<string, string>;
  title?: string;
  path?: string;
  /** Long-term memory management. */
  memoryId?: string;
  enabled?: boolean;
  /** 注册邮箱验证码。 */
  code?: string;
  /** Skill 凭据的逻辑名与值。 */
  credential?: string;
  value?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parsePublicFacts(value: unknown): OpenRouterPublicFacts | undefined {
  if (!isRecord(value)) return undefined;
  const inputModalities = boundedStringList(value.inputModalities);
  const outputModalities = boundedStringList(value.outputModalities);
  const supportedParameters = boundedStringList(value.supportedParameters);
  const highlights = boundedStringList(value.highlights, 12, 500);
  const reasoningValue = isRecord(value.reasoning) ? value.reasoning : undefined;
  const supportedEfforts = reasoningValue ? boundedStringList(reasoningValue.supportedEfforts, 8, 64) : [];
  const reasoning = reasoningValue && (
    typeof reasoningValue.mandatory === 'boolean'
    || typeof reasoningValue.defaultEnabled === 'boolean'
    || supportedEfforts.length > 0
    || typeof reasoningValue.defaultEffort === 'string'
  ) ? {
    ...(typeof reasoningValue.mandatory === 'boolean' ? { mandatory: reasoningValue.mandatory } : {}),
    ...(typeof reasoningValue.defaultEnabled === 'boolean' ? { defaultEnabled: reasoningValue.defaultEnabled } : {}),
    ...(supportedEfforts.length > 0 ? { supportedEfforts } : {}),
    ...(typeof reasoningValue.defaultEffort === 'string' && reasoningValue.defaultEffort.trim()
      ? { defaultEffort: reasoningValue.defaultEffort.trim().slice(0, 64) }
      : {}),
  } : undefined;
  const benchmarks = isRecord(value.benchmarks)
    ? Object.fromEntries(Object.entries(value.benchmarks)
      .filter(([key, item]) => /^[a-z0-9._-]{1,64}$/iu.test(key) && typeof item === 'number' && Number.isFinite(item))
      .slice(0, 32)
      .map(([key, item]) => [key, item as number]))
    : {};
  const maxCompletionTokens = typeof value.maxCompletionTokens === 'number'
    && Number.isInteger(value.maxCompletionTokens)
    && value.maxCompletionTokens > 0
    ? value.maxCompletionTokens : undefined;
  const knowledgeCutoff = typeof value.knowledgeCutoff === 'string' && value.knowledgeCutoff.trim()
    ? value.knowledgeCutoff.trim().slice(0, 64) : undefined;
  if (inputModalities.length === 0 && outputModalities.length === 0 && supportedParameters.length === 0
    && highlights.length === 0 && !reasoning && Object.keys(benchmarks).length === 0
    && maxCompletionTokens === undefined && !knowledgeCutoff) return undefined;
  return {
    inputModalities,
    outputModalities,
    supportedParameters,
    ...(maxCompletionTokens !== undefined ? { maxCompletionTokens } : {}),
    ...(reasoning ? { reasoning } : {}),
    ...(Object.keys(benchmarks).length > 0 ? { benchmarks } : {}),
    ...(knowledgeCutoff ? { knowledgeCutoff } : {}),
    highlights,
  };
}

function parseRoutingNotes(value: unknown): {
  summary?: string;
  strengths?: string[];
  limitations?: string[];
  preferredTaskTypes?: string[];
  avoidTaskTypes?: string[];
} | undefined {
  if (!isRecord(value)) return undefined;
  const notes = {
    ...(typeof value.summary === 'string' && value.summary.trim()
      ? { summary: value.summary.trim().slice(0, 500) } : {}),
    ...(boundedStringList(value.strengths, 8, 300).length > 0
      ? { strengths: boundedStringList(value.strengths, 8, 300) } : {}),
    ...(boundedStringList(value.limitations, 8, 300).length > 0
      ? { limitations: boundedStringList(value.limitations, 8, 300) } : {}),
    ...(boundedStringList(value.preferredTaskTypes, 8, 300).length > 0
      ? { preferredTaskTypes: boundedStringList(value.preferredTaskTypes, 8, 300) } : {}),
    ...(boundedStringList(value.avoidTaskTypes, 8, 300).length > 0
      ? { avoidTaskTypes: boundedStringList(value.avoidTaskTypes, 8, 300) } : {}),
  };
  return Object.keys(notes).length > 0 ? notes : undefined;
}

function boundedStringList(value: unknown, maxItems = 64, maxLength = 160): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map(item => item.trim().slice(0, maxLength)))]
    .slice(0, maxItems);
}

function isSafeProviderRef(value: string): boolean {
  return /^[a-z][a-z0-9-]{0,63}$/u.test(value);
}

interface WebSocketDiagnostic {
  ok: boolean;
  status: number;
  reason: 'ready' | 'forbidden_origin' | 'unauthorized';
  message: string;
}

/** Bounded integer query parameter with a safe default. */
function boundedQueryInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function readRequestBody(request: IncomingMessage): Promise<RequestBody> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(chunk as Buffer));
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? (JSON.parse(raw) as RequestBody) : {});
      } catch (error) {
        reject(error as Error);
      }
    });
    request.on('error', reject);
  });
}

async function readDesktopSessionBody(request: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 2048) throw new Error('Desktop session request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
