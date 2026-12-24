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
