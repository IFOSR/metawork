// 技能管理面：列出可用 Skill、读写 Skill 凭据、测试连通性。
//
// 凭据是**账户级**事实：值落在 `accounts/<id>/secrets/<sha256>.secret`。
// 逻辑凭据名 → 槽位的映射由 `skillCredentialSecretReference` 规则化决定，
// 设置页不能指定目标槽位 —— 只能按逻辑名写入。

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import {
  discoverSkillPackages,
  skillCredentialSecretReference,
  type SkillPackage,
  type SkillPackageResolver,
} from '../configuration/skill-package.js';
import {
  readSkillRegistry,
  writeSkillRegistry,
  validateUserSkill,
  type UserSkillRegistration,
} from '../configuration/skill-registry.js';
import type { SecretStore } from '../configuration/secret-store.js';
import { normalizeShellScriptsInDirectory } from '../configuration/skill-script-normalizer.js';

const execFileAsync = promisify(execFile);

/**
 * 可用的命令解释器候选，按优先级尝试。
 *
 * Skill 的 `verify.command` 是 POSIX 风格的命令行。发布目标（macOS/Linux）
 * 上 `/bin/sh` 永远可用；Windows 上没有 `/bin/sh`，但 Git Bash 提供的
 * `sh`/`bash` 通常在 PATH 上。逐个尝试，第一个能启动解释器的就用它 ——
 * 解释器不存在（ENOENT）与命令执行失败是两回事，后者应直接报告。
 */
function resolveShellCandidates(): { command: string; args: string[] }[] {
  const candidates = process.platform === 'win32'
    ? [
      { command: 'bash', args: ['-c'] },
      { command: 'sh', args: ['-c'] },
      { command: process.env.ComSpec || 'cmd.exe', args: ['/c'] },
    ]
    : [
      { command: '/bin/sh', args: ['-c'] },
      { command: 'sh', args: ['-c'] },
    ];
  return candidates;
}

/** 一个 Skill 需要的凭据在设置页的呈现。 */
export interface SkillCredentialView {
  /** 逻辑凭据名（同时是账户级槽位名）。 */
  credential: string;
  /** 注入 Executor 的环境变量名。 */
  envVar: string;
  /** 是否已有值。 */
  configured: boolean;
  /** 是否声明了字面默认值（如服务地址）。 */
  hasDefault: boolean;
}

/** 设置页看到的 Skill 条目。 */
export interface SkillView {
  name: string;
  description: string;
  /** 内置发布产物，或用户登记的本地目录。 */
  origin: 'builtin' | 'user';
  /** 用户 Skill 的本地路径。 */
  path?: string;
  credentials: SkillCredentialView[];
  /** 是否提供连通性测试命令。 */
  verifiable: boolean;
}

/** 列出 Skill 的结果。 */
export interface SkillCatalog {
  skills: SkillView[];
  /** 无法加载的包及原因。 */
  rejections: { rootPath: string; reason: string }[];
}

export interface SkillServiceInput {
  /** 账户配置根目录（`accounts/<id>/config`）。 */
  configRoot: string;
  /** 内置 Skill 根目录。 */
  builtinRoots: readonly string[];
  /** 账户级 secret store。 */
  secretStore: SecretStore;
}

export class SkillService {
  constructor(private readonly input: SkillServiceInput) {}
  /** 列出全部可用 Skill 及其凭据状态。 */
  async list(): Promise<SkillCatalog> {
    const registry = await this.readRegistry();
    const discovered = await discoverSkillPackages({
      builtinRoots: this.input.builtinRoots,
      userSkillPaths: registry.userSkills,
    });
    const skills = await Promise.all(
      discovered.packages.map(pkg => this.toView(pkg)),
    );
    return {
      skills: skills.sort((left, right) => left.name.localeCompare(right.name)),
      rejections: discovered.rejections,
    };
  }

  /**
   * 写入一个 Skill 凭据。
   *
   * 空值表示清除该凭据。
   */
  async saveCredential(input: {
    credential: string;
    value: string;
  }): Promise<{ ok: boolean }> {
    const reference = skillCredentialSecretReference(input.credential);
    const value = input.value.trim();
    if (!value) {
      await this.input.secretStore.delete(reference);
      return { ok: true };
    }
    await this.input.secretStore.put(reference, value);
    return { ok: true };
  }

  /** 登记一个用户自带 Skill 目录。 */
  async registerUserSkill(input: {
    name: string;
    path: string;
  }): Promise<{ ok: boolean }> {
    const entry = validateUserSkill(input);
    const registry = await this.readRegistry();
    const next: UserSkillRegistration[] = [
      ...registry.userSkills.filter(existing => existing.name !== entry.name),
      entry,
    ];
    await writeSkillRegistry(this.input.configRoot, { userSkills: next });
    return { ok: true };
  }

  /**
   * 移除一个用户自带 Skill 登记。
   *
   * 注册入口不对外暴露 —— Skill 包只随发布产物提供。这条通道保留下来，
   * 让已经登记过的本地技能仍可被清理。
   */
  async unregisterUserSkill(name: string): Promise<{ ok: boolean }> {
    const registry = await this.readRegistry();
    await writeSkillRegistry(this.input.configRoot, {
      userSkills: registry.userSkills.filter(entry => entry.name !== name),
    });
    return { ok: true };
  }

  /**
   * 测试某个 Skill 的连通性。
   *
   * Skill 在 frontmatter 里声明 `metadata.verify.command` 时才可测；命令在
   * Skill 目录内执行。未声明则返回不可测。
   *
   * 执行的是一份**规范化的临时副本**：脚本可能来自 Windows（CRLF）或经
   * `core.autocrlf` 检出，Linux/macOS 的 shell 会拒绝 CRLF 脚本。用户原始
   * 目录不被修改。
   */
  async verify(input: { name: string }): Promise<{
    ok: boolean;
    verifiable: boolean;
    detail: string;
  }> {
    const registry = await this.readRegistry();
    const discovered = await discoverSkillPackages({
      builtinRoots: this.input.builtinRoots,
      userSkillPaths: registry.userSkills,
    });
    const pkg = discovered.packages.find(candidate => candidate.name === input.name);
    if (!pkg) {
      return { ok: false, verifiable: false, detail: '技能不存在或无法加载' };
    }
    const command = await this.readVerifyCommand(pkg);
    if (!command) {
      return { ok: false, verifiable: false, detail: '该技能未声明连通性测试命令' };
    }
    const environment = {
      ...process.env,
      ...(await this.credentialEnvironment(pkg)),
    };
    // 规范化副本：只把脚本的 CRLF 转成 LF，不改用户的原始目录。
    const copy = await this.createNormalizedCopy(pkg);
    try {
      let lastFailure = '';
      for (const shell of resolveShellCandidates()) {
        try {
          const result = await execFileAsync(shell.command, [...shell.args, command], {
            cwd: copy.workingDirectory,
            timeout: 30_000,
            maxBuffer: 1024 * 1024,
            env: environment,
            shell: false,
          });
          const output = `${result.stdout}${result.stderr}`.trim();
          return {
            ok: true,
            verifiable: true,
            detail: output || '连接正常',
          };
        } catch (error) {
          const failure = error as { code?: number | string; stdout?: string; stderr?: string; message?: string };
          const output = `${failure.stdout ?? ''}${failure.stderr ?? ''}`.trim();
          lastFailure = output
            || (failure.code === 'ENOENT' ? '' : failure.message ?? '连接测试失败');
          // 解释器本身不存在就试下一个；命令跑了但失败就是真的失败。
          if (failure.code !== 'ENOENT') {
            return {
              ok: false,
              verifiable: true,
              detail: output || '连接测试失败',
            };
          }
        }
      }
      return {
        ok: false,
        verifiable: true,
        detail: lastFailure || '找不到可用的命令解释器',
      };
    } finally {
      await copy.cleanup();
    }
  }

  /**
   * 把 Skill 包复制到临时目录并规范化脚本行尾。
   *
   * 复制失败时退回原目录 —— 那时脚本多半本来就是 LF，测试仍可进行。
   * 临时目录由调用方在命令执行后清理。
   */
  private async createNormalizedCopy(pkg: SkillPackage): Promise<{
    workingDirectory: string;
    cleanup: () => Promise<void>;
  }> {
    let temporaryRoot: string | null = null;
    try {
      temporaryRoot = await mkdtemp(join(tmpdir(), 'metawork-skill-verify-'));
      const copy = join(temporaryRoot, pkg.name);
      await cp(pkg.rootPath, copy, { recursive: true });
      await normalizeShellScriptsInDirectory(copy);
      return {
        workingDirectory: copy,
        cleanup: async () => { await rm(temporaryRoot!, { recursive: true, force: true }); },
      };
    } catch {
      if (temporaryRoot) {
        await rm(temporaryRoot, { recursive: true, force: true });
      }
      return { workingDirectory: pkg.rootPath, cleanup: async () => undefined };
    }
  }

  /** 组装某个 Skill 的凭据环境变量，供连通性测试使用。 */
  private async credentialEnvironment(
    pkg: SkillPackage,
  ): Promise<Record<string, string>> {
    const environment: Record<string, string> = {};
    for (const declaration of pkg.credentials) {
      if (declaration.value !== undefined) {
        environment[declaration.envVar] = declaration.value;
      }
      if (!declaration.credential) continue;
      try {
        const reference = skillCredentialSecretReference(declaration.credential);
        const value = (await this.input.secretStore.get(reference)).trim();
        if (value) {
          environment[declaration.envVar] = value;
        }
      } catch {
        // 未配置的凭据不注入；测试命令自行报告缺失。
      }
    }
    return environment;
  }

  /** 读 frontmatter 里声明的连通性测试命令。 */
  private async readVerifyCommand(pkg: SkillPackage): Promise<string | null> {
    try {
      const { readSkillFrontmatter } = await import('../configuration/skill-package.js');
      const frontmatter = await readSkillFrontmatter(
        `${pkg.rootPath}/SKILL.md`,
      );
      const metadata = frontmatter.metadata;
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return null;
      }
      const verify = (metadata as Record<string, unknown>).verify;
      if (!verify || typeof verify !== 'object' || Array.isArray(verify)) {
        return null;
      }
      const command = (verify as Record<string, unknown>).command;
      return typeof command === 'string' && command.trim() ? command.trim() : null;
    } catch {
      return null;
    }
  }

  /** 把内部包转成设置页视图。 */
  private async toView(pkg: SkillPackage): Promise<SkillView> {
    const credentials: SkillCredentialView[] = [];
    for (const declaration of pkg.credentials) {
      if (!declaration.credential) continue;
      let configured = false;
      try {
        const reference = skillCredentialSecretReference(declaration.credential);
        configured = Boolean((await this.input.secretStore.get(reference)).trim());
      } catch {
        configured = false;
      }
      credentials.push({
        credential: declaration.credential,
        envVar: declaration.envVar,
        configured,
        hasDefault: declaration.value !== undefined,
      });
    }
    const verifyCommand = await this.readVerifyCommand(pkg);
    return {
      name: pkg.name,
      description: pkg.description,
      origin: pkg.origin,
      credentials,
      verifiable: Boolean(verifyCommand),
    };
  }

  private async readRegistry(): Promise<{ userSkills: UserSkillRegistration[] }> {
    try {
      return await readSkillRegistry(this.input.configRoot);
    } catch {
      return { userSkills: [] };
    }
  }
}
