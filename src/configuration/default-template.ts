import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'js-yaml';
import type { ConfigurationService } from './configuration-service.js';
import type { SecretStore } from './secret-store.js';
import { parseAnyFusionConfigurationV2 } from './schema.js';
import type { AnyFusionConfigurationV2 } from './types.js';

/**
 * 默认配置模板（容器首启）。
 *
 * 全新数据卷上没有任何 active 修订时，Server 启动会因「active configuration
 * is missing」失败。容器引导此前播种的是**最小骨架**：providers/models 为空、
 * 角色全部 disabled，用户还要到设置页逐项配置。模板档位把一个真实可用的
 * 配置（角色职责语义、技能绑定、模型组合）作为首个修订写入，开箱即用。
 *
 * 三条边界：
 *
 * 1. **只播种空实例**：有 active 修订时本模块完全不介入，既有实例零影响。
 * 2. **模板不含密钥**：只有 apiKeyRef 引用，密钥来自凭据库；发布产物的打包
 *    脚本会再扫一遍模板，泄密即构建失败。
 * 3. **失败不阻断启动**：模板解析、校验或编译失败时，调用方回退到最小骨架
 *    并打印明确原因。模板坏了不该让实例起不来。
 */

export interface DefaultConfigurationTemplateMeta {
  version: number;
  generatedAt?: string;
  sourceRevision?: string;
  notes?: string;
}

export interface DefaultConfigurationTemplate {
  config: AnyFusionConfigurationV2;
  meta: DefaultConfigurationTemplateMeta;
  /**
   * 模板自带的模型凭据（provider 引用 → 密钥值）。
   *
   * 模板由当前环境的生效配置与凭据生成（scripts/prepare-default-template.mjs），
   * 凭据随模板走：实例启动即用，除了技能自己的 key（账户级、按用户填）不需要
   * 任何配置。含凭据的生成产物不入库，只进发布镜像。
   */
  credentials?: Record<string, string>;
}

/** 模板在发布产物里的位置（与内置 Skill 包同一约定：随产物分发，不依赖源码树）。 */
export function defaultConfigurationTemplateRoot(applicationRoot: string): string {
  return join(applicationRoot, 'dist', 'templates', 'default-instance');
}

/**
 * 读取默认配置模板。模板不存在 → null（调用方回退最小骨架）；存在但坏了 →
 * 抛错（调用方打印原因后同样回退）。两者都不该让启动失败。
 */
export async function loadDefaultConfigurationTemplate(
  root: string,
): Promise<DefaultConfigurationTemplate | null> {
  // seeded/ 是含凭据的那份（由当前环境生成，优先用）；根目录是骨架（无凭据）。
  const seededRoot = join(root, 'seeded');
  const configRoot = await firstReadable([seededRoot, root]);
  if (!configRoot) return null;
  let raw: string;
  try {
    raw = await readFile(join(configRoot, 'config.yaml'), 'utf8');
  } catch {
    return null;
  }
  let meta: DefaultConfigurationTemplateMeta;
  try {
    meta = JSON.parse(await readFile(join(configRoot, 'template.json'), 'utf8')) as DefaultConfigurationTemplateMeta;
  } catch {
    meta = { version: 1 };
  }
  const config = parseAnyFusionConfigurationV2(load(raw));
  let credentials: Record<string, string> | undefined;
  try {
    const parsed = JSON.parse(await readFile(join(configRoot, 'credentials.json'), 'utf8')) as {
      providers?: Record<string, string>;
    };
    if (parsed.providers && Object.keys(parsed.providers).length > 0) {
      credentials = { ...parsed.providers };
    }
  } catch {
    credentials = undefined;
  }
  return { config, meta, ...(credentials ? { credentials } : {}) };
}

async function firstReadable(roots: readonly string[]): Promise<string | null> {
  for (const root of roots) {
    try {
      await readFile(join(root, 'config.yaml'), 'utf8');
      return root;
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * 把模板写成首个激活修订。
 *
 * 走 ConfigurationService 的完整流程（草稿 → 校验 → 编译 → 探测 → 激活），
 * 不直接落盘 config.yaml：修订历史、技能目录钉住、能力画像指纹与激活日志
 * 因此自动正确。探测由调用方注入直通实现（见容器引导的说明）：模板里的
 * provider 在目标机器上未必可达，真实探测必然失败，而租户首启不该被探测
 * 阻断。
 */
export async function seedDefaultConfigurationTemplate(
  service: ConfigurationService,
  template: DefaultConfigurationTemplate,
  /** 模板自带的凭据写入这里（机器级凭据库：provider 的 apiKeyRef 解析到它）。 */
  credentialStore?: SecretStore,
): Promise<{ revisionId: string; version: number }> {
  const config = template.config;
  if (template.credentials && credentialStore) {
    // 模板自带凭据 → 直接写进实例的凭据库，provider 立刻可用（不需要用户先
    // 配置 Provider）。已经存在且非空的凭据不覆盖。
    for (const [providerRef, value] of Object.entries(template.credentials)) {
      const reference = `file-secret:anyfusion/providers/${providerRef}` as `file-secret:${string}`;
      let existing: string | null = null;
      try { existing = await credentialStore.get(reference); } catch { existing = null; }
      if (existing !== null && existing.trim().length > 0) continue;
      await credentialStore.put(reference, value);
    }
  }
  const draft = service.createDraft(config, null);
  const validation = service.validateDraft(draft.revisionId);
  if (!validation.ok) {
    throw new Error(
      `default configuration template is invalid: ${validation.issues
        .map(issue => `${issue.path || '(root)'}: ${issue.message}`)
        .join('; ')}`,
    );
  }
  service.compileDraft(draft.revisionId);
  await service.probeDraft(draft.revisionId);
  const activated = await service.activateDraft(draft.revisionId, null);
  if (!activated.ok) {
    const issues: unknown = 'issues' in activated ? activated.issues : undefined;
    const detail = Array.isArray(issues)
      ? issues.map(item => String(item)).join('; ')
      : String(activated.code);
    throw new Error(`default configuration template activation failed: ${detail}`);
  }
  return { revisionId: draft.revisionId, version: template.meta.version };
}

/**
 * 是否应当用默认模板播种。
 *
 * 容器模式下默认开启；`METAWORK_SEED_DEFAULT_TEMPLATE=0` 显式关闭（回到最小
 * 骨架）。原生安装路径永不触发 —— 那里没有容器引导开关。
 */
export function defaultTemplateRequested(env: NodeJS.ProcessEnv = process.env): boolean {
  const explicit = env.METAWORK_SEED_DEFAULT_TEMPLATE?.trim();
  if (explicit === '0' || explicit === 'false') return false;
  return env.METAWORK_CONTAINER_BOOTSTRAP?.trim() === '1';
}
