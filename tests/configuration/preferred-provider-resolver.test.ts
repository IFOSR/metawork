import { describe, expect, it } from 'vitest';
import { resolvePreferredProviders } from '../../src/configuration/preferred-provider-resolver.js';
import type { PendingProviderStore } from '../../src/configuration/pending-provider-store.js';

function pendingStore(
  providers: Array<{ providerRef: string; baseUrl: string; protocol: string; apiKeyRef: string }>,
): PendingProviderStore {
  return {
    read: async () => providers.map(provider => ({
      ...provider,
      savedAt: '2026-12-16T00:00:00.000Z',
    })),
    remember: async () => undefined,
    forget: async () => undefined,
  };
}

describe('resolvePreferredProviders', () => {
  it('includes a staged provider and marks it usable', async () => {
    // 用户填了 Provider 表单但还没点「保存并激活」：端点与密钥都已在本机，
    // 它对模型调用是可用的。缺 `enabled` 标记会让下游把它当成"未配置"。
    const merged = await resolvePreferredProviders({}, pendingStore([
      {
        providerRef: 'custom-model-1',
        baseUrl: 'http://llm-qwen.dev.example/v1',
        protocol: 'openai-compatible',
        apiKeyRef: 'file-secret:anyfusion/pending/custom-model-1',
      },
    ]));

    expect(merged['custom-model-1']).toEqual({
      baseUrl: 'http://llm-qwen.dev.example/v1',
      protocol: 'openai-compatible',
      apiKeyRef: 'file-secret:anyfusion/pending/custom-model-1',
      enabled: true,
    });
  });

  it('lets the active configuration win over a staged entry of the same name', async () => {
    const merged = await resolvePreferredProviders({
      'custom-model-1': {
        baseUrl: 'https://activated.example/v1',
        apiKeyRef: 'file-secret:anyfusion/providers/custom-model-1',
        protocol: 'openai-compatible',
        enabled: false,
      },
    }, pendingStore([
      {
        providerRef: 'custom-model-1',
        baseUrl: 'http://staged.example/v1',
        protocol: 'openai-compatible',
        apiKeyRef: 'file-secret:anyfusion/pending/custom-model-1',
      },
    ]));

    expect(merged['custom-model-1']?.baseUrl).toBe('https://activated.example/v1');
    expect(merged['custom-model-1']?.enabled).toBe(false);
  });

  it('keeps an explicitly disabled active provider disabled', async () => {
    const merged = await resolvePreferredProviders({
      'stopped': {
        baseUrl: 'https://stopped.example/v1',
        apiKeyRef: 'file-secret:anyfusion/providers/stopped',
        protocol: 'openai-compatible',
        enabled: false,
      },
    }, pendingStore([]));

    expect(merged['stopped']?.enabled).toBe(false);
  });

  it('returns an empty collection when nothing is configured', async () => {
    expect(await resolvePreferredProviders({}, pendingStore([]))).toEqual({});
  });
});
