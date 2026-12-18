import { describe, expect, it, vi } from 'vitest';
import {
  authorizedExecutorBindingFingerprint,
  type AuthorizedExecutorBinding,
} from '../../src/core/authorized-executor-binding.js';
import type {
  AgentClassDefinition,
  RuntimeConfigurationView,
} from '../../src/configuration/types.js';
import type {
  SecretReference,
  SecretStore,
} from '../../src/configuration/secret-store.js';
import {
  resolveRuntimePrivateConfigurationBinding,
} from '../../src/configuration/runtime-private-binding-resolver.js';
import type { SkillPackage } from '../../src/configuration/skill-package.js';

function skillPackage(overrides: Partial<SkillPackage> = {}): SkillPackage {
  return {
    name: 'zhixiang-knowledge',
    description: '知享企业知识库问答。',
    rootPath: '/tmp/skills/zhixiang-knowledge',
    origin: 'builtin',
    disableModelInvocation: false,
    credentials: [
      { envVar: 'ZHIXIANG_API_KEY', credential: 'zhixiang' },
      { envVar: 'ZHIXIANG_BASE_URL', credential: '', value: 'https://wiki.example.com' },
    ],
    ...overrides,
  };
}

function runtimeConfiguration(skills: string[] = []): RuntimeConfigurationView {
  return {
    revisionId: 'revision-10',
    contentHash: 'sha256:revision-10',
    schemaVersion: 2,
    providers: {
      'provider-main': {
        protocol: 'openai-compatible',
        baseUrl: 'https://api.example.com/v1',
        apiKeyRef: 'keychain:anyfusion/provider-main',
        region: 'international',
        enabled: true,
      },
    },
    models: {
      'model-engineering': {
        providerRef: 'provider-main',
        modelId: 'engineering-v1',
        capabilities: ['coding', 'tools'],
        reasoning: 'medium',
        enabled: true,
      },
    },
    harnesses: {
      'shared-harness': {
        kind: 'executor',
        transport: 'local-cli',
        command: 'codex',
        args: [],
        driverId: 'codex-cli',
        supportsProbe: true,
        supportsAbort: true,
        supportsContinuation: true,
        enabled: true,
      },
    },
    agentClasses: {
      'implementation-alpha': {
        kind: 'executor',
        harnessRef: 'shared-harness',
        modelPolicy: { mode: 'fixed', modelRef: 'model-engineering' },
        permissionProfileRef: 'permission-main',
        routingCapabilities: ['workspace-engineering'],
        primaryUseCases: [],
        avoidUseCases: [],
        plannerAffordances: ['workspace-read-write'],
        skills,
        mcpServers: [],
        plugins: [],
        generatedRuntimeRef: 'generated-runtime',
        enabled: true,
      },
    },
    permissionProfiles: {
      'permission-main': {
        profileId: 'workspace-engineering',
        version: 1,
        parameters: {},
      },
    },
    runtimePolicy: {},
    gateway: {},
  } as RuntimeConfigurationView;
}

function authorizedBinding(): AuthorizedExecutorBinding {
  return {
    attemptId: 'attempt-1',
    generationId: 'generation-1',
    idempotencyKey: 'idem-1',
    configurationRevision: 'revision-10',
    bindingFingerprint: '',
    agentClassRef: 'implementation-alpha',
    harnessRef: 'shared-harness',
    providerRef: 'provider-main',
    modelRef: 'model-engineering',
    permissionProfileRef: 'permission-main',
  } as unknown as AuthorizedExecutorBinding;
}

function recordingSecretStore(
  secrets: Partial<Record<SecretReference, string>>,
): SecretStore {
  return {
    get: vi.fn(async reference => {
      const secret = secrets[reference];
      if (secret === undefined) throw new Error('secret not found');
      return secret;
    }),
    put: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
  };
}

describe('skill credential injection', () => {
  it('injects the declared credential and keeps the literal default', async () => {
    const configuration = runtimeConfiguration(['zhixiang-knowledge']);
    const secretStore = recordingSecretStore({
      'keychain:anyfusion/provider-main': 'sk-provider',
      'file-secret:anyfusion/internal/zhixiang': 'zx-secret',
    });

    const result = await resolveRuntimePrivateConfigurationBinding({
      configuration,
      authorizedBinding: authorizedBinding(),
      secretStore,
      skillPackages: {
        resolveSkillPackages: async () => [skillPackage()],
      },
    });

    expect(result.environment).toMatchObject({
      ZHIXIANG_API_KEY: 'zx-secret',
      ZHIXIANG_BASE_URL: 'https://wiki.example.com',
    });
    expect(result.skillPackages).toEqual([
      {
        name: 'zhixiang-knowledge',
        description: '知享企业知识库问答。',
        rootPath: '/tmp/skills/zhixiang-knowledge',
      },
    ]);
    expect(secretStore.get).toHaveBeenCalledWith('file-secret:anyfusion/internal/zhixiang');
  });

  it('lets a stored credential override the literal default', async () => {
    const configuration = runtimeConfiguration(['zhixiang-knowledge']);
    const secretStore = recordingSecretStore({
      'keychain:anyfusion/provider-main': 'sk-provider',
      'file-secret:anyfusion/internal/zhixiang': 'zx-secret',
    });

    const result = await resolveRuntimePrivateConfigurationBinding({
      configuration,
      authorizedBinding: authorizedBinding(),
      secretStore,
      skillPackages: {
        resolveSkillPackages: async () => [skillPackage({
          credentials: [
            { envVar: 'ZHIXIANG_API_KEY', credential: 'zhixiang', value: 'https://literal.example.com' },
          ],
        })],
      },
    });

    expect(result.environment?.ZHIXIANG_API_KEY).toBe('zx-secret');
  });

  it('keeps the literal default and omits the variable when the credential is missing', async () => {
    const configuration = runtimeConfiguration(['zhixiang-knowledge']);
    const secretStore = recordingSecretStore({
      'keychain:anyfusion/provider-main': 'sk-provider',
    });

    const result = await resolveRuntimePrivateConfigurationBinding({
      configuration,
      authorizedBinding: authorizedBinding(),
      secretStore,
      skillPackages: {
        resolveSkillPackages: async () => [skillPackage()],
      },
    });

    expect(result.environment?.ZHIXIANG_BASE_URL).toBe('https://wiki.example.com');
    expect(result.environment).not.toHaveProperty('ZHIXIANG_API_KEY');
  });

  it('does not fail the binding when a skill credential is missing', async () => {
    const configuration = runtimeConfiguration(['zhixiang-knowledge']);
    const secretStore = recordingSecretStore({
      'keychain:anyfusion/provider-main': 'sk-provider',
    });

    await expect(resolveRuntimePrivateConfigurationBinding({
      configuration,
      authorizedBinding: authorizedBinding(),
      secretStore,
      skillPackages: {
        resolveSkillPackages: async () => { throw new Error('discovery failed'); },
      },
    })).resolves.toBeDefined();
  });

  it('injects nothing when the agent class carries no skill', async () => {
    const configuration = runtimeConfiguration([]);
    const secretStore = recordingSecretStore({
      'keychain:anyfusion/provider-main': 'sk-provider',
    });

    const result = await resolveRuntimePrivateConfigurationBinding({
      configuration,
      authorizedBinding: authorizedBinding(),
      secretStore,
      skillPackages: {
        resolveSkillPackages: async () => [skillPackage()],
      },
    });

    expect(result.environment).not.toHaveProperty('ZHIXIANG_API_KEY');
    expect(result.skillPackages).toEqual([]);
  });

  it('never activates skills on a planner agent class', async () => {
    const configuration = runtimeConfiguration(['zhixiang-knowledge']);
    configuration.agentClasses['implementation-alpha']!.kind = 'planner';

    // Planner 角色根本到不了 Skill 解析这一步：绑定解析只接受 executor 类
    // AgentClass（Manager 的 Pi 运行时禁用 Skill）。
    await expect(resolveRuntimePrivateConfigurationBinding({
      configuration,
      authorizedBinding: authorizedBinding(),
      secretStore: recordingSecretStore({
        'keychain:anyfusion/provider-main': 'sk-provider',
      }),
      skillPackages: {
        resolveSkillPackages: async () => [skillPackage()],
      },
    })).rejects.toThrow(/Executor AgentClass is not enabled/u);
  });
});
