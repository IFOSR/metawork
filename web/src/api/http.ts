import type { UsageTimelineRequest } from '../../../src/metering/token-usage-timeline';
import type { TokenUsageView } from '../../../src/management/token-usage-management';
import type {
  ActivateResult,
  ConfigSnapshot,
  ExecutionTimeline,
  ExecutorSummary,
  ConfigurationCompletionResult,
  ExecutorCapabilityManual,
  ProviderModelDiscoveryResult,
  ProviderCredentialStatus,
  SkillCatalog,
  AgentReadiness,
  ModelPublicFacts,
  ExecutorManagementView,
  ExecutorConfigurationChange,
  PreparedExecutorConfiguration,
  TaskSummary,
  WorkGraphPresentationProjection,
} from './types';
import type {
  ArtifactProjection,
  AttachmentMetadata,
  WebSessionActivationResult,
  WebSessionCreationResult,
  WebSessionMetadata,
  WebSessionRecord,
  WorkspaceSummary,
} from './session-types';
import { documentPreviewFormat, MAX_DOCUMENT_PREVIEW_BYTES } from '../../../src/delivery/document-preview-format';
import type { ConversationAttachment } from './session-types';
import type { MemoryAssetListView, MemoryStatusView } from './memory';

class HttpError extends Error {
  constructor(readonly status: number, readonly body: string) {
    super(`HTTP ${status}: ${body}`);
  }
}

export class HttpClient {
  constructor(private readonly onUnauthorized?: () => void) {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(path, {
      ...init,
      cache: 'no-store',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    if (!response.ok) {
      const body = await response.text();
      if (response.status === 401) this.onUnauthorized?.();
      throw new HttpError(response.status, body);
    }
    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }

  /** Raw request passthrough for the memory management view. */
  requestMemory(path: string, init?: RequestInit): Promise<unknown> {
    return this.request<unknown>(path, init);
  }

  getTokenUsageTimeline(input: UsageTimelineRequest, signal?: AbortSignal): Promise<TokenUsageView> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(input)) if (value !== undefined) params.set(key, value);
    return this.request<TokenUsageView>(`/api/usage/timeline?${params}`, { signal });
  }

  getConfig(signal?: AbortSignal): Promise<ConfigSnapshot> {
    return this.request<ConfigSnapshot>('/api/config', { signal });
  }

  /** Long-term memory management view. */
  getMemoryStatus(): Promise<MemoryStatusView> {
    return this.request<MemoryStatusView>('/api/memory/status');
  }

  getMemoryAssets(): Promise<MemoryAssetListView> {
    return this.request<MemoryAssetListView>('/api/memory/assets');
  }

  setMemoryAssetEnabled(memoryId: string, enabled: boolean): Promise<unknown> {
    return this.request('/api/memory/assets/enabled', {
      method: 'POST',
      body: JSON.stringify({ memoryId, enabled }),
    });
  }

  deleteMemoryAsset(memoryId: string): Promise<unknown> {
    return this.request(`/api/memory/assets/${encodeURIComponent(memoryId)}`, { method: 'DELETE' });
  }

  getExecutorManagement(config?: Record<string, unknown>): Promise<ExecutorManagementView> {
    return this.request('/api/config/executors', config ? {
      method: 'POST', body: JSON.stringify({ config }),
    } : undefined);
  }

  prepareExecutor(baseRevisionId: string, change: ExecutorConfigurationChange, config?: Record<string, unknown>): Promise<PreparedExecutorConfiguration> {
    return this.request('/api/config/executors/prepare', {
      method: 'POST',
      body: JSON.stringify({ baseRevisionId, change, config }),
    });
  }

  getActivationStatus(): Promise<Pick<ConfigSnapshot, 'activationStatus' | 'activationAllowed' | 'blockingReasons' | 'activeTaskId' | 'activeAttemptCount' | 'plannerTurnActive' | 'hotActivationSupported' | 'restartRequired' | 'checkedAt'>> {
    return this.request('/api/config/activation-status');
  }

  getAgentReadiness(): Promise<{ agents: AgentReadiness[] }> {
    return this.request('/api/agents/readiness');
  }

  refreshAgentReadiness(): Promise<{ agents: AgentReadiness[] }> {
    return this.request('/api/agents/readiness/refresh', { method: 'POST' });
  }

  getConfigurationCompletion(): Promise<ConfigurationCompletionResult> {
    return this.request('/api/config/completion');
  }

  discoverProviderModels(input: {
    protocol?: import('../../../src/configuration/types').ProviderProtocol;
    baseUrl: string;
    apiKey?: string;
    providerRef?: string;
  }): Promise<ProviderModelDiscoveryResult> {
    return this.request('/api/config/discover-models', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  summarizeModelInformation(catalogModelId: string, preferredModel?: { providerRef: string; modelId: string; baseUrl?: string }): Promise<{
    catalogModelId: string;
    routingNotes: NonNullable<import('../settings-model').SettingsModelEntry['routingNotes']>;
    degraded?: import('./types').DegradationNotice;
  }> {
    return this.request('/api/config/model-routing-profile', {
      method: 'POST', body: JSON.stringify({ catalogModelId, ...(preferredModel ?? {}) }),
    });
  }

  fetchManualModelInformation(sourceUrl: string): Promise<{
    sourceUrl: string;
    title?: string;
    description: string;
  }> {
    return this.request('/api/config/model-manual-information', {
      method: 'POST',
      body: JSON.stringify({ sourceUrl }),
      signal: AbortSignal.timeout(10_000),
    });
  }

  describeAgentCapabilities(input: {
    kind: 'planner' | 'executor';
    affordances: string[];
    models: Array<Pick<import('../settings-model').SettingsModelEntry, 'modelId' | 'capabilities' | 'description' | 'routingNotes' | 'publicFacts' | 'contextLimit'> & { modelRef: string; providerRef?: string }>;
    refresh?: boolean;
  }): Promise<import('./types').AgentCapabilityDescription> {
    return this.request('/api/config/agent-capabilities', { method: 'POST', body: JSON.stringify(input), signal: AbortSignal.timeout(150_000) });
  }

  suggestAgentResponsibility(input: {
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

      publicFacts?: ModelPublicFacts;
    }>;
    config?: Record<string, unknown>;
  }, signal: AbortSignal = AbortSignal.timeout(150_000)): Promise<import('./types').ResponsibilitySuggestion> {
    return this.request('/api/config/agent-responsibility', {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    });
  }

  getExecutorCapabilityManual(
    agentClassRef: string,
    revisionId?: string,
  ): Promise<ExecutorCapabilityManual> {
    const query = revisionId ? `?revisionId=${encodeURIComponent(revisionId)}` : '';
    return this.request(
      `/api/config/executors/${encodeURIComponent(agentClassRef)}/capability-manual${query}`,
    );
  }

  getTasks(): Promise<TaskSummary[]> {
    return this.request<TaskSummary[]>('/api/execution/tasks');
  }

  getTaskTimeline(taskId: string): Promise<ExecutionTimeline> {
    return this.request<ExecutionTimeline>(`/api/execution/tasks/${encodeURIComponent(taskId)}`);
  }

  getTaskWorkGraph(taskId: string): Promise<WorkGraphPresentationProjection> {
    return this.request<WorkGraphPresentationProjection>(
      `/api/execution/tasks/${encodeURIComponent(taskId)}/work-graph`,
    );
  }

  getExecutors(): Promise<ExecutorSummary[]> {
    return this.request<ExecutorSummary[]>('/api/execution/executors');
  }

  getWorkspaces(): Promise<{
    activeWorkspaceId: string | null;
    workspaces: WorkspaceSummary[];
  }> {
    return this.request('/api/workspaces');
  }

  browseWorkspaceDirectory(path?: string, after?: string): Promise<{
    path: string;
    parent: string | null;
    crumbs: Array<{ name: string; path: string }>;
    entries: Array<{ name: string; path: string }>;
    root: string | null;
    nextCursor: string | null;
  }> {
    const query = new URLSearchParams();
    if (path?.trim()) query.set('path', path.trim());
    if (after !== undefined) query.set('after', after);
    const suffix = query.size ? `?${query}` : '';
    return this.request(`/api/workspaces/browse${suffix}`);
  }

  createWorkspaceDirectory(parentPath: string, name: string): Promise<{
    directory: { name: string; path: string };
  }> {
    return this.request('/api/workspaces/mkdir', {
      method: 'POST',
      body: JSON.stringify({ parentPath, name }),
    });
  }

  selectWorkspace(path: string): Promise<{
    selection:
      | { status: 'not_requested' }
      | {
        status: 'accepted'; workspace?: WorkspaceSummary;
        conversations?: WebSessionMetadata[]; nextCursor?: string | null;
        projectionVersion?: number;
      }
      | { status: 'failed'; reason: string };
    activeWorkspaceId: string | null;
    currentSessionId: string | null;
  }> {
    return this.request('/api/workspaces/select', {
      method: 'POST',
      body: JSON.stringify({ path }),
    });
  }

  getConversations(workspaceId: string, query = '', cursor?: string): Promise<{
    activeWorkspaceId: string;
    currentConversationId: string | null;
    conversations: WebSessionMetadata[];
    nextCursor?: string | null;
  }> {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query);
    if (cursor) params.set('cursor', cursor);
    const suffix = params.size ? `?${params}` : '';
    return this.request(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/conversations${suffix}`,
    );
  }

  getConversationMetadata(id: string): Promise<{ id: string; workspaceId: string | null; title: string }> {
    return this.request(`/api/conversations/${encodeURIComponent(id)}/view/metadata`);
  }

  getConversationActivity(id: string, cursor?: string, pendingCursor?: string): Promise<import('../../../src/session/conversation-activity-types').ConversationActivityView> {
    const params = new URLSearchParams();
    if (cursor) params.set('cursor', cursor);
    if (pendingCursor) params.set('pendingCursor', pendingCursor);
    return this.request(`/api/conversations/${encodeURIComponent(id)}/view/activity?${params}`);
  }

  searchConversation(id: string, query: string, cursor?: string): Promise<import('../../../src/session/conversation-history-search').ConversationSearchPage> {
    const params = new URLSearchParams({ q: query });
    if (cursor) params.set('cursor', cursor);
    return this.request(`/api/conversations/${encodeURIComponent(id)}/view/search?${params}`);
  }

  locateConversationTurn(id: string, turnId: string, taskId?: string): Promise<import('../../../src/session/conversation-read-types').ConversationTurnPage> {
    return this.request(`/api/conversations/${encodeURIComponent(id)}/view/locate?${new URLSearchParams(taskId ? { taskId } : { turnId })}`);
  }

  getConversationView(id: string, cursor?: string, beforeTurn?: string): Promise<import('../../../src/session/conversation-read-types').ConversationTurnPage> {
    const params = new URLSearchParams();
    if (cursor) params.set('cursor', cursor);
    if (beforeTurn) params.set('beforeTurn', beforeTurn);
    return this.request(`/api/conversations/${encodeURIComponent(id)}/view?${params}`);
  }

  getConversationContent(id: string, hash: string, offset: number, signal?: AbortSignal): Promise<{ text: string; nextOffset: number; byteLength: number }> {
    return this.request(`/api/conversations/${encodeURIComponent(id)}/view/content/${hash}?offset=${offset}&maxBytes=32768`, { signal });
  }

  getConversationTrace(id: string, turnId: string, cursor?: string, latest = false): Promise<{
    events: import('./types').InteractionTraceEvent[]; nextCursor: string | null; preparing?: boolean;
  }> {
    const params = new URLSearchParams();
    if (cursor) params.set('cursor', cursor);
    if (latest) params.set('latest', '1');
    return this.request(`/api/conversations/${encodeURIComponent(id)}/view/trace/${encodeURIComponent(turnId)}?${params}`);
  }

  getConversation(sessionId: string, cursor?: string): Promise<WebSessionRecord> {
    const suffix = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.request(`/api/conversations/${encodeURIComponent(sessionId)}${suffix}`);
  }

  getBrowsableConversation(sessionId: string, cursor?: string): Promise<WebSessionRecord> {
    const suffix = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.request(`/api/conversations/${encodeURIComponent(sessionId)}/history${suffix}`);
  }

  createConversation(workspaceId: string): Promise<WebSessionCreationResult> {
    return this.request(`/api/workspaces/${encodeURIComponent(workspaceId)}/conversations`, {
      method: 'POST',
    });
  }

  attachConversation(sessionId: string, expectedWorkspaceId?: string): Promise<WebSessionActivationResult> {
    const scope = expectedWorkspaceId === undefined ? '' : `?workspaceId=${encodeURIComponent(expectedWorkspaceId)}`;
    return this.request(`/api/conversations/${encodeURIComponent(sessionId)}/attach${scope}`, {
      method: 'POST',
    });
  }

  async deleteConversation(sessionId: string): Promise<{ status: 'deletion_pending' } | void> {
    return this.request<{ status: 'deletion_pending' } | void>(`/api/conversations/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
  }

  clearConversations(): Promise<{ deleted: number; deletedIds: string[]; skipped: number }> {
    return this.request('/api/conversations/clear-all', { method: 'POST' });
  }

  getArtifact(artifactId: string): Promise<{ artifact: ArtifactProjection }> {
    return this.request(`/api/artifacts/${encodeURIComponent(artifactId)}`);
  }

  async getArtifactPreview(artifactId: string): Promise<{
    artifact: ArtifactProjection;
    content: string;
    renderedHtml?: string;
  }> {
    // File availability and preview support are separate. Keep authorized
    // metadata so unsupported formats can still offer the original download.
    const { artifact } = await this.getArtifact(artifactId);
    if (!artifact.previewable || (artifact.previewKind === 'unsupported' && !artifact.documentFormat)) {
      return { artifact, content: '' };
    }
    try {
      return await this.request(`/api/artifacts/${encodeURIComponent(artifactId)}/preview`);
    } catch (error) {
      // Supported formats may still exceed the Server's preview size limit.
      if (error instanceof HttpError && error.status === 415) {
        return { artifact: { ...artifact, previewable: false }, content: '' };
      }
      throw error;
    }
  }

  artifactDownloadUrl(artifactId: string, format: 'original' | 'pdf' = 'original'): string {
    return `/api/artifacts/${encodeURIComponent(artifactId)}/download${format === 'pdf' ? '?format=pdf' : ''}`;
  }

  attachmentDownloadUrl(conversationId: string, attachmentId: string): string {
    return `/api/attachments/${encodeURIComponent(attachmentId)}?sessionId=${encodeURIComponent(conversationId)}`;
  }

  async getAttachmentPreview(conversationId: string, attachment: ConversationAttachment): Promise<{
    artifact: ArtifactProjection; content: string; downloadUrl: string;
    attachmentSource: { conversationId: string; attachmentId: string };
  }> {
    const format = documentPreviewFormat(attachment.name, attachment.mime);
    const image = attachment.mediaClass === 'image';
    const text = attachment.mediaClass === 'text';
    const artifact: ArtifactProjection = {
      // A local drawer identity only; never sent to artifact APIs or persisted.
      artifactId: `attachment:${conversationId}:${attachment.attachmentId}`, taskId: '', publicationId: null,
      displayName: attachment.name, relativePath: attachment.name, mediaType: attachment.mime,
      previewKind: image ? 'image' : text ? 'text' : 'unsupported',
      ...(format ? { documentFormat: format } : {}),
      previewable: attachment.status === 'available' && Boolean(format || image || text) && attachment.size <= MAX_DOCUMENT_PREVIEW_BYTES,
      byteLength: attachment.size, contentHash: '', publishedAt: attachment.createdAt ?? '',
    };
    if (attachment.status !== 'available') throw new Error('unavailable');
    const downloadUrl = this.attachmentDownloadUrl(conversationId, attachment.attachmentId);
    const source = { downloadUrl, attachmentSource: { conversationId, attachmentId: attachment.attachmentId } };
    if (!artifact.previewable) return { artifact, content: '', ...source };
    const response = await fetch(downloadUrl, { credentials: 'same-origin' });
    if (response.status === 401) this.onUnauthorized?.();
    if (!response.ok) throw new HttpError(response.status, '附件不可用');
    if (Number(response.headers.get('content-length')) > MAX_DOCUMENT_PREVIEW_BYTES) {
      await response.body?.cancel(); return { artifact: { ...artifact, previewable: false }, content: '', ...source };
    }
    const blob = await response.blob();
    if (blob.size > MAX_DOCUMENT_PREVIEW_BYTES) return { artifact: { ...artifact, previewable: false }, content: '', ...source };
    const content = text && !format ? await blob.text() : await new Promise<string>((resolve, reject) => {
      const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob);
    });
    return { artifact, content, ...source };
  }

  async downloadArtifactPdf(artifactId: string): Promise<Blob> {
    const response = await fetch(this.artifactDownloadUrl(artifactId, 'pdf'), { credentials: 'same-origin' });
    if (response.status === 401) this.onUnauthorized?.();
    if (!response.ok) throw new Error('PDF 导出失败，请重试。');
    return response.blob();
  }

  async uploadAttachment(
    sessionId: string,
    name: string,
    body: Blob | Uint8Array,
  ): Promise<AttachmentMetadata> {
    const params = new URLSearchParams({ sessionId, name });
    const response = await fetch(`/api/attachments?${params.toString()}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: body as BodyInit,
    });
    if (!response.ok) {
      const body = await response.text();
      if (response.status === 401) this.onUnauthorized?.();
      throw new Error(`HTTP ${response.status}: ${body}`);
    }
    return response.json() as Promise<AttachmentMetadata>;
  }

  activate(
    baseRevisionId: string,
    config: Record<string, unknown>,
    secrets?: Record<string, string>,
    spanApiKey?: string,
  ): Promise<ActivateResult> {
    return this.requestActivation('/api/config/activate', {
      method: 'POST',
      body: JSON.stringify({
        baseRevisionId,
        config,
        ...(secrets ? { secrets } : {}),
        ...(spanApiKey ? { spanApiKey } : {}),
      }),
    });
  }

  private async requestActivation(
    path: string,
    init: RequestInit,
  ): Promise<ActivateResult> {
    const response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
    const body = await response.json() as ActivateResult;
    const structuredFailure = body
      && body.ok === false
      && typeof body.code === 'string';
    if (!response.ok
      && !structuredFailure
      && response.status !== 409
      && response.status !== 422) {
      if (response.status === 401) this.onUnauthorized?.();
      throw new Error(`HTTP ${response.status}: ${JSON.stringify(body)}`);
    }
    return body;
  }

  getSpanCredentialStatus(): Promise<{ configured: boolean }> {
    return this.request<{ configured: boolean }>('/api/config/routing/span/status');
  }

  getSecretStatus(providers: string[]): Promise<Record<string, ProviderCredentialStatus>> {
    const params = new URLSearchParams({ providers: providers.join(',') });
    return this.request<Record<string, ProviderCredentialStatus>>(
      `/api/config/secrets/status?${params.toString()}`,
    );
  }

  verifySecret(
    providerRef: string,
    baseUrl?: string,
  ): Promise<{ configured: boolean; valid: boolean | null; detail?: string }> {
    return this.request('/api/config/secrets/verify', {
      method: 'POST',
      body: JSON.stringify({ providerRef, baseUrl }),
    });
  }

  /** 列出可用 Skill 及其凭据配置状态。 */
  listSkills(): Promise<SkillCatalog> {
    return this.request<SkillCatalog>('/api/config/skills');
  }

  /** 保存（或以空值清除）一个 Skill 凭据。 */
  saveSkillCredential(input: { credential: string; value: string }): Promise<{ ok: boolean }> {
    return this.request('/api/config/skills/credentials', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /** 测试某个 Skill 的连通性。 */
  verifySkill(name: string): Promise<{ ok: boolean; verifiable: boolean; detail: string }> {
    return this.request('/api/config/skills/verify', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
  }

  /** 登记一个用户自带 Skill 目录。 */
  registerUserSkill(input: { name: string; path: string }): Promise<{ ok: boolean }> {
    return this.request('/api/config/skills/user', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /** 移除一个用户自带 Skill 登记。 */
  unregisterUserSkill(name: string): Promise<{ ok: boolean }> {
    return this.request(`/api/config/skills/user?name=${encodeURIComponent(name)}`, {
      method: 'DELETE',
    });
  }
}
