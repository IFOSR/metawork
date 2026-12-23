// 通用 Skill 包：发现、解析与凭据声明。
//
// 一个 Skill 包是一个自包含目录：
//
//   integrations/pi-zhixiang/
//   ├── SKILL.md   ← 说明书 + YAML frontmatter
//   └── ask.sh     ← 可执行脚本（可选）
//
// SKILL.md 的 frontmatter 遵循 Agent Skills 规范，并扩展出 MetaWork 专用的
// `metadata.credentials`：Skill 自己声明需要哪些环境变量、每个变量对应哪个
// 逻辑凭据名。MetaWork 只按**规则化映射**把逻辑名解析成账户级 secret
// 引用，Skill 包没有选择权，因此不可能指向他人的凭据槽位。
//
// 边界：
// - 本模块只读 Skill 包，不物化、不注入、不触碰 secret store。
// - 凭据名到 secret 引用的映射规则见 `skillCredentialSecretReference`。
// - Skill 目录本身由 Executor 侧物化（见 `src/executor/pi-cli-driver.ts`）。

import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { load as parseYaml } from 'js-yaml';
import { SKILL_NAME_PATTERN } from '../routing/types.js';

/**
 * Skill 名称规则，与 Pi 的 `validateName` 保持一致。
 *
 * 权威定义在路由层（Skill 属于路由语义）；这里转出以保持既有引用面。
 */
export { SKILL_NAME_PATTERN } from '../routing/types.js';

/** frontmatter 中 MetaWork 扩展的凭据声明。 */
export interface SkillCredentialDeclaration {
  /** 注入 Executor 进程的环境变量名。 */
  envVar: string;
  /** 逻辑凭据名。映射到账户级 `file-secret:anyfusion/internal/<credential>`。 */
  credential: string;
  /**
   * 字面默认值。存在时该环境变量不依赖 secret store —— 例如服务地址。
   * 用户在设置页改写后以 secret store 为准。
   */
  value?: string;
}

/** 一个可被 Executor 物化的 Skill 包。 */
export interface SkillPackage {
  /** Skill 名（frontmatter `name`）。同时是物化后的目录名。 */
  name: string;
  /** 面向用户的简介（frontmatter `description`）。 */
  description: string;
  /** 包根目录绝对路径。 */
  rootPath: string;
  /** 该 Skill 声明的凭据。 */
  credentials: SkillCredentialDeclaration[];
  /** 来源：内置发布产物，或用户登记的本地目录。 */
  origin: 'builtin' | 'user';
  /** frontmatter `disable-model-invocation: true` 时为 true。 */
  disableModelInvocation: boolean;
}

/** 一个 Skill 包被拒绝的原因。 */
export interface SkillPackageRejection {
  /** 包根目录绝对路径。 */
  rootPath: string;
  /** 人类可读的拒绝原因。 */
  reason: string;
}

/** 发现结果：可用包与被拒绝的包。 */
export interface SkillDiscoveryResult {
  packages: SkillPackage[];
  rejections: SkillPackageRejection[];
}

/**
 * 逻辑凭据名 → 账户级 secret 引用。
 *
 * 规则化映射：Skill 只能声明一个**逻辑名**，MetaWork 强制把它落到当前
 * 账户的 `internal/<name>` 槽位。Skill 包无法声明完整 secret 引用，
 * 因此无法跨账户或跨命名空间读取凭据。
 */
export function skillCredentialSecretReference(credential: string): `file-secret:${string}` {
  if (!/^[a-z][a-z0-9-]{0,63}$/u.test(credential)) {
    throw new Error(`invalid skill credential name: ${credential}`);
  }
  return `file-secret:anyfusion/internal/${credential}`;
}

/**
 * 解析 SKILL.md 的 frontmatter。
 *
 * 只取 frontmatter 部分；正文与 Pi 一样交给模型自己读。
 */
export async function readSkillFrontmatter(
  skillFilePath: string,
): Promise<Record<string, unknown>> {
  const raw = await readFile(skillFilePath, 'utf8');
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw);
  if (!match) {
    throw new Error('SKILL.md has no YAML frontmatter');
  }
  const parsed = parseYaml(match[1]!);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('SKILL.md frontmatter must be a YAML mapping');
  }
  return parsed as Record<string, unknown>;
}

/**
 * 解析一个 Skill 包目录。
 *
 * 目录必须直接包含 `SKILL.md`。frontmatter 缺 `name` 或 `description`、
 * 名称不合法、凭据声明不合法时，抛错由调用方转为拒绝记录。
 */
export async function loadSkillPackage(
  rootPath: string,
  origin: SkillPackage['origin'],
): Promise<SkillPackage> {
  const resolvedRoot = resolve(rootPath);
  const skillFilePath = join(resolvedRoot, 'SKILL.md');
  const frontmatter = await readSkillFrontmatter(skillFilePath);

  const name = typeof frontmatter.name === 'string' ? frontmatter.name.trim() : '';
  if (!name) {
    throw new Error('SKILL.md frontmatter requires a name');
  }
  if (!SKILL_NAME_PATTERN.test(name)) {
    throw new Error(
      `skill name "${name}" must be lowercase letters, digits and hyphens (max 64 characters)`,
    );
  }
  const description = typeof frontmatter.description === 'string'
    ? frontmatter.description.trim()
    : '';
  if (!description) {
    throw new Error('SKILL.md frontmatter requires a description');
  }

  return {
    name,
    description,
    rootPath: resolvedRoot,
    credentials: parseCredentialDeclarations(frontmatter),
    origin,
    disableModelInvocation: frontmatter['disable-model-invocation'] === true,
  };
}

/** 从 frontmatter 的 `metadata.credentials` 提取凭据声明。 */
export function parseCredentialDeclarations(
  frontmatter: Record<string, unknown>,
): SkillCredentialDeclaration[] {
  const metadata = frontmatter.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return [];
  }
  const rawCredentials = (metadata as Record<string, unknown>).credentials;
  if (rawCredentials === undefined) {
    return [];
  }
  if (!Array.isArray(rawCredentials)) {
    throw new Error('SKILL.md metadata.credentials must be an array');
  }
  const declarations: SkillCredentialDeclaration[] = [];
  const seenEnvVars = new Set<string>();
  for (const entry of rawCredentials) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('SKILL.md metadata.credentials entries must be mappings');
    }
    const record = entry as Record<string, unknown>;
    const envVar = typeof record.envVar === 'string' ? record.envVar.trim() : '';
    if (!envVar) {
      throw new Error('SKILL.md credential declaration requires an envVar');
    }
    if (!/^[A-Z][A-Z0-9_]{0,127}$/u.test(envVar)) {
      throw new Error(`skill credential envVar "${envVar}" must be an upper-case environment name`);
    }
    if (seenEnvVars.has(envVar)) {
      throw new Error(`skill credential envVar "${envVar}" is declared twice`);
    }
    seenEnvVars.add(envVar);
    const credential = typeof record.credential === 'string' ? record.credential.trim() : '';
    const literal = typeof record.value === 'string' ? record.value : undefined;
    if (!credential && literal === undefined) {
      throw new Error(
        `skill credential "${envVar}" requires a credential name or a literal value`,
      );
    }
    if (credential) {
      // 规则化映射在这里生效：非法逻辑名直接拒绝整个包。
      skillCredentialSecretReference(credential);
    }
    declarations.push(literal === undefined
      ? { envVar, credential }
      : { envVar, credential, value: literal });
  }
  return declarations;
}

/**
 * 发现 Skill 包。
 *
 * 内置根目录下的每个子目录是一个包；用户登记的目录逐个尝试加载。
 * 单个包不合法只影响它自己 —— 结果里会带上拒绝原因。
 */
export async function discoverSkillPackages(input: {
  /** 内置发布产物根目录（如 `dist/skills`）。 */
  builtinRoots: readonly string[];
  /** 用户登记的本地 Skill 目录。 */
  userSkillPaths: readonly { name: string; path: string }[];
}): Promise<SkillDiscoveryResult> {
  const packages: SkillPackage[] = [];
  const rejections: SkillPackageRejection[] = [];
  // 同一个技能可能同时出现在多个根下（发布产物的 `dist/skills/<name>/` 与
  // 源码目录 `integrations/<name>/`）。Pi 以 frontmatter 的 name 标识技能，
  // 同名即同一个 —— 这里按 name 去重，保留先发现的那个，避免设置页出现
  // 重复卡片。软链指向同一份内容的情形由 realpath 兜底。
  const seenRealPaths = new Set<string>();
  const seenNames = new Set<string>();

  const accept = async (candidate: string, origin: SkillPackage['origin']) => {
    const realPath = await canonicalize(candidate);
    if (seenRealPaths.has(realPath)) return;
    const loaded = await tryLoadSkillPackage(candidate, origin, rejections);
    if (!loaded) return;
    if (seenNames.has(loaded.name)) return;
    seenRealPaths.add(realPath);
    seenNames.add(loaded.name);
    packages.push(loaded);
  };

  for (const root of input.builtinRoots) {
    const resolvedRoot = resolve(root);
    let entries: string[];
    try {
      entries = await readdir(resolvedRoot);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const candidate = join(resolvedRoot, entry);
      if (!(await isDirectory(candidate))) {
        continue;
      }
      // 一个目录里没有 SKILL.md 就不是 Skill 包（例如 `integrations/pi-pdf`
      // 是 Pi extension）。这不是错误，静默跳过。
      if (!(await hasSkillManifest(candidate))) {
        continue;
      }
      await accept(candidate, 'builtin');
    }
  }

  for (const userSkill of input.userSkillPaths) {
    await accept(userSkill.path, 'user');
  }

  return { packages, rejections };
}

/** 解析真实路径（跟随软链），用于去重。解析失败时退回绝对路径。 */
async function canonicalize(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return resolve(path);
  }
}

/** 加载一个包；失败时记录拒绝原因并返回 null。 */
async function tryLoadSkillPackage(
  rootPath: string,
  origin: SkillPackage['origin'],
  rejections: SkillPackageRejection[],
): Promise<SkillPackage | null> {
  const resolvedRoot = resolve(rootPath);
  try {
    return await loadSkillPackage(resolvedRoot, origin);
  } catch (error) {
    rejections.push({
      rootPath: resolvedRoot,
      reason: error instanceof Error ? error.message : 'failed to load skill package',
    });
    return null;
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** 目录是否是 Skill 包（含 SKILL.md）。 */
async function hasSkillManifest(rootPath: string): Promise<boolean> {
  try {
    return (await stat(join(rootPath, 'SKILL.md'))).isFile();
  } catch {
    return false;
  }
}

/**
 * Skill 名与包目录名的关系说明。
 *
 * Pi 不强制二者一致，但 Agent Skills 规范建议一致（portable 约定），
 * 且物化时目录名决定 Pi 看到的 skill 名。此处仅做校验提示用途。
 */
export function skillDirectoryName(rootPath: string): string {
  return basename(resolve(rootPath));
}

/**
 * 按名字解析 Skill 包。
 *
 * 配置层（凭据注入）与执行层（物化）都需要「给定 Skill 名 → 包」的映射，
 * 但两边的依赖方向不同：配置层不能依赖执行层。这个端口让调用方决定
 * 从哪里发现 Skill（内置发布产物 + 用户登记目录）。
 */
export interface SkillPackageResolver {
  /** 解析给定名字的 Skill 包。找不到的名字被跳过。 */
  resolveSkillPackages(names: readonly string[]): Promise<SkillPackage[]>;
}

/** 用一次发现结果实现 `SkillPackageResolver`。 */
export function createSkillPackageResolver(input: {
  builtinRoots: readonly string[];
  userSkillPaths: readonly { name: string; path: string }[];
}): SkillPackageResolver {
  return {
    resolveSkillPackages: async names => {
      const wanted = new Set(names);
      const discovered = await discoverSkillPackages({
        builtinRoots: input.builtinRoots,
        userSkillPaths: input.userSkillPaths.filter(entry => wanted.has(entry.name)),
      });
      return discovered.packages.filter(pkg => wanted.has(pkg.name));
    },
  };
}
