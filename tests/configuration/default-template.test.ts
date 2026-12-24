import { describe, expect, it } from 'vitest';
import { chmod, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { AgentRuntimeRenderer } from '../../src/configuration/agent-runtime-renderer.js';
import { ConfigurationService } from '../../src/configuration/configuration-service.js';
import { FileConfigurationRepository } from '../../src/configuration/file-configuration-repository.js';
import { parseAnyFusionConfigurationV2 } from '../../src/configuration/schema.js';
import {
  defaultConfigurationTemplateRoot,
  defaultTemplateRequested,
  loadDefaultConfigurationTemplate,
  seedDefaultConfigurationTemplate,
} from '../../src/configuration/default-template.js';

const TEMPLATE_ROOT = join(process.cwd(), 'templates', 'default-instance');

async function serviceFor(root: string): Promise<ConfigurationService> {
  const repository = new FileConfigurationRepository(root);
  await repository.initialize();
  return new ConfigurationService({
    repository,
    renderer: new AgentRuntimeRenderer(join(root, 'generated', 'agent-runtime')),
    // 直通 probe：模板里的 provider 在目标机器上未必可达，真实探测必然失败。
    probe: async () => ({ ok: true, issues: [] }),
  });
}

describe('default configuration template', () => {
  it('ships a template that parses into a valid configuration', async () => {
    const template = await loadDefaultConfigurationTemplate(TEMPLATE_ROOT);
    expect(template).not.toBeNull();
    expect(template!.meta.version).toBeGreaterThanOrEqual(1);
    // 模板必须始终符合当前 schema —— schema 演进导致模板失效时这里会红。
    expect(() => parseAnyFusionConfigurationV2(template!.config)).not.toThrow();
  });

  it('carries no credentials, only credential slot references', async () => {
    const raw = await readFile(join(TEMPLATE_ROOT, 'config.yaml'), 'utf8');
    const leak = /(?:^|\s)(?:apiKey|secret|password|token)\s*:\s*(?!file-secret:)[^\s"']{8,}/mu.test(raw)
      || /Bearer\s+[A-Za-z0-9._-]{16,}/u.test(raw);
    expect(leak).toBe(false);
    const template = await loadDefaultConfigurationTemplate(TEMPLATE_ROOT);
    const providers = Object.values(template!.config.providers);
    expect(providers.length).toBeGreaterThan(0);
    for (const provider of providers) {
      expect(provider.apiKeyRef.startsWith('file-secret:')).toBe(true);
    }
  });

  it('keeps the role semantics the routing depends on', async () => {
    const template = await loadDefaultConfigurationTemplate(TEMPLATE_ROOT);
    const config = template!.config;
    const executors = Object.values(config.agentClasses).filter(agent => agent.kind === 'executor');
    expect(executors.length).toBeGreaterThanOrEqual(3);
    for (const executor of executors) {
      expect(executor.enabled).toBe(true);
      // 职责、适用场景与交接场景是路由排序的依据，模板里不能没有。
      expect((executor.responsibility ?? '').trim().length).toBeGreaterThan(10);
      expect(executor.primaryUseCases.length).toBeGreaterThan(0);
      expect(executor.avoidUseCases.length).toBeGreaterThan(0);
    }
    const knowledge = executors.find(executor => executor.skills.includes('zhixiang-knowledge'));
    expect(knowledge).toBeDefined();
    const planner = config.agentClasses.planner;
    expect(planner.enabled).toBe(true);
    expect(planner.modelPolicy.mode).toBe('fixed');
  });

  it('seeds the template as the first active revision on an empty account', async () => {
    // 修订目录是只读的（不可变修订），清理时要先放开权限。
    const root = join(tmpdir(), `metawork-default-template-${process.pid}-${Date.now()}`);
    try {
      const template = await loadDefaultConfigurationTemplate(TEMPLATE_ROOT);
      const service = await serviceFor(root);
      const seeded = await seedDefaultConfigurationTemplate(service, template!);
      expect(seeded.revisionId).toBeTruthy();
      const repository = new FileConfigurationRepository(root);
      const snapshot = await repository.getActiveSnapshot();
      expect(snapshot.config.agentClasses.planner.enabled).toBe(true);
      const executors = Object.values(snapshot.config.agentClasses)
        .filter(agent => agent.kind === 'executor');
      expect(executors.every(executor => executor.enabled)).toBe(true);
    } finally {
      await chmod(root, 0o700).catch(() => undefined);
      await rm(root, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('reads a template document with the same shape as the runtime configuration', async () => {
    const raw = await readFile(join(TEMPLATE_ROOT, 'config.yaml'), 'utf8');
    const document = load(raw) as Record<string, unknown>;
    // YAML 注释是文件头说明，不是配置内容。
    expect(typeof document).toBe('object');
    expect(document.schemaVersion).toBe(2);
    expect(Object.keys(document)).toContain('agentClasses');
    expect(Object.keys(document)).toContain('providers');
    expect(Object.keys(document)).toContain('models');
  });

  it('only seeds inside the container bootstrap mode and can be turned off', () => {
    expect(defaultTemplateRequested({ METAWORK_CONTAINER_BOOTSTRAP: '1' })).toBe(true);
    expect(defaultTemplateRequested({
      METAWORK_CONTAINER_BOOTSTRAP: '1',
      METAWORK_SEED_DEFAULT_TEMPLATE: '0',
    })).toBe(false);
    expect(defaultTemplateRequested({})).toBe(false);
  });

  it('points at the packaged template location', () => {
    expect(defaultConfigurationTemplateRoot('/opt/metawork/app'))
      .toBe(join('/opt/metawork/app', 'dist', 'templates', 'default-instance'));
  });
});

describe('default configuration template in the install path', () => {
  it('uses the template as the install skeleton and keeps the collected provider', async () => {
    const { buildSourceInstallConfiguration } = await import('../../src/installation/source-native-installer.js');
    const template = (await loadDefaultConfigurationTemplate(TEMPLATE_ROOT))!.config;
    const configuration = buildSourceInstallConfiguration({
      releaseId: 'release-1',
      sourceRoot: '/app',
      template,
      provider: {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'key',
        modelId: 'example-model',
        region: 'international',
        secretReference: 'file-secret:anyfusion/providers/provider',
      },
    });
    // 模板的资产（角色语义、技能绑定）保持不变。
    const knowledge = Object.values(configuration.agentClasses)
      .find(agent => agent.kind === 'executor' && agent.skills.includes('zhixiang-knowledge'));
    expect(knowledge).toBeDefined();
    expect(knowledge!.primaryUseCases.length).toBeGreaterThan(0);
    expect(knowledge!.responsibility ?? '').toContain('知识库');
    // 模型换成部署方提供的那个：模板自带的 provider 指向开发机专属端点，
    // 凭据只是占位值，继续用会让实例一直 401。
    expect(configuration.providers.provider?.baseUrl).toBe('https://api.example.com/v1');
    expect(configuration.models['default-model']?.providerRef).toBe('provider');
    for (const agent of Object.values(configuration.agentClasses)) {
      expect(agent.modelPolicy).toEqual({ mode: 'fixed', modelRef: 'default-model' });
    }
    // 模板自带的 provider 不再出现在配置里（它们的端点在本环境不可达）。
    expect(Object.keys(configuration.providers)).toEqual(['provider']);
  });

  it('falls back to the built-in preset when no template is available', async () => {
    const { buildSourceInstallConfiguration } = await import('../../src/installation/source-native-installer.js');
    const configuration = buildSourceInstallConfiguration({
      releaseId: 'release-1',
      sourceRoot: '/app',
    });
    expect(Object.keys(configuration.agentClasses)).toContain('planner');
    // 无 provider 时角色保持未启用，等待用户在设置页绑定。
    expect(Object.values(configuration.agentClasses).every(agent => !agent.enabled)).toBe(true);
  });
});
