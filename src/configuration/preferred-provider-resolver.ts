// 「用户已配置模型」的可用 Provider 集合解析。
//
// 可用 Provider = 已激活配置 ∪ 本机待激活暂存区。已激活优先（它是权威
// 事实），待激活 Provider 覆盖同名的暂存条目。
//
// 待激活 Provider 的端点与密钥都已在本机就位 —— 用户填了表单但还没点
// 「保存并激活」—— 所以它对模型调用是可用的。这个集合里的每个条目都必须
// 带明确的 `enabled`：下游用 `enabled === false` 判定"显式停用"，缺这个
// 标记会让暂存区里的 Provider 被误判成"未配置"而整个跳过。

import type { PendingProviderStore } from './pending-provider-store.js';

/** Provider 解析所需的最小形状。 */
export interface ResolvableProviderEntry {
  readonly baseUrl: string;
  readonly apiKeyRef: string;
  readonly protocol: string;
  readonly enabled?: boolean;
}

/**
 * 合并已激活配置与待激活暂存区，得到可参与模型调用的 Provider 集合。
 *
 * 已激活配置覆盖同名的暂存条目：已激活是权威事实，暂存区可能残留旧版本。
 */
export async function resolvePreferredProviders(
  active: Readonly<Record<string, ResolvableProviderEntry | undefined>>,
  pendingStore: PendingProviderStore,
): Promise<Record<string, ResolvableProviderEntry>> {
  const pending = await pendingStore.read();
  const merged: Record<string, ResolvableProviderEntry> = {};
  for (const provider of pending) {
    merged[provider.providerRef] = {
      baseUrl: provider.baseUrl,
      apiKeyRef: provider.apiKeyRef,
      protocol: provider.protocol,
      // 暂存区里的 Provider 对模型调用是可用的：端点与密钥都已在本机。
      enabled: true,
    };
  }
  for (const [providerRef, provider] of Object.entries(active)) {
    if (provider) merged[providerRef] = provider;
  }
  return merged;
}
