import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyDeploymentProviderBinding,
  readDeploymentProviderBinding,
} from '../../src/configuration/deployment-provider.js';
import { loadDefaultConfigurationTemplate } from '../../src/configuration/default-template.js';

const TEMPLATE_ROOT = join(process.cwd(), 'templates', 'default-instance');

function secretStore() {
  const values = new Map<string, string>();
  return {
    store: {
      async put(reference: string, value: string) { values.set(reference, value); },
      async get(reference: string) { return values.get(reference) ?? null; },
    },
    values,
  };
}

describe('deployment provider binding', () => {
  it('reads the injected binding only when all three parts are present', () => {
    expect(readDeploymentProviderBinding({
      METAWORK_PROVIDER_URL: 'https://api.example.com/v1',
      METAWORK_PROVIDER_KEY: 'k',
      METAWORK_PROVIDER_MODEL: 'm',
    })).toEqual({
      baseUrl: 'https://api.example.com/v1', apiKey: 'k', modelId: 'm',
    });
    // 缺一项就当没有注入：模板原样，角色凭占位凭据（设置页可配）。
    expect(readDeploymentProviderBinding({
      METAWORK_PROVIDER_URL: 'https://api.example.com/v1',
      METAWORK_PROVIDER_KEY: 'k',
    })).toBeNull();
  });

  it('reuses an existing model with the same id instead of creating a duplicate', async () => {
    const template = (await loadDefaultConfigurationTemplate(TEMPLATE_ROOT))!.config;
    const { store } = secretStore();
    const applied = await applyDeploymentProviderBinding({
      binding: {
        // 模板里 custom-model-1 已有 glm-5.3-flash：同名再建一条会让 Pi 渲染出
        // 两个同 id 的模型，Executor 绑定校验直接失败。
        baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
        apiKey: 'secret-key',
        modelId: 'glm-5.3-flash',
      },
      config: template,
      secretStore: store as never,
      apiKeyRef: 'file-secret:anyfusion/providers/custom-model-1',
    });
    expect(applied.modelRef).toBe('custom-model-1-1');
    const sameId = Object.values(applied.config.models)
      .filter(model => model.providerRef === 'custom-model-1' && model.modelId === 'glm-5.3-flash');
    expect(sameId).toHaveLength(1);
  });

  it('writes the credential and rebinds every role while keeping role semantics', async () => {
    const template = (await loadDefaultConfigurationTemplate(TEMPLATE_ROOT))!.config;
    const { store, values } = secretStore();
    const applied = await applyDeploymentProviderBinding({
      binding: {
        baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
        apiKey: 'secret-key',
        modelId: 'glm-5.3-flash',
      },
      config: template,
      secretStore: store as never,
      apiKeyRef: 'file-secret:anyfusion/providers/custom-model-1',
    });
    // 凭据写进槽位（不进模板/镜像）。
    expect(values.get('file-secret:anyfusion/providers/custom-model-1')).toBe('secret-key');
    // baseUrl 命中的模板 Provider 被复用，角色全部改绑到部署方的模型。
    expect(applied.providerRef).toBe('custom-model-1');
    expect(applied.reboundRoles).toBe(4);
    // 模板里已有同 modelId 的条目 → 复用它，不新建重复 id 的模型。
    expect(applied.modelRef).toBe('custom-model-1-1');
    for (const agent of Object.values(applied.config.agentClasses)) {
      expect(agent.modelPolicy).toEqual({ mode: 'fixed', modelRef: 'custom-model-1-1' });
    }
    // 角色的语义与技能绑定原样保留。
    const knowledge = Object.values(applied.config.agentClasses)
      .find(agent => (agent.skills ?? []).includes('zhixiang-knowledge'));
    expect(knowledge).toBeDefined();
    expect(knowledge!.primaryUseCases.length).toBeGreaterThan(0);
    expect(knowledge!.responsibility ?? '').toContain('知识库');
  });
});
