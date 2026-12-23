// 用户自带 Skill 的登记。
//
// 内置 Skill（随发布产物走）无需登记，扫描目录即得。用户从本机任意目录
// 装进来的 Skill 需要记住「名字 → 绝对路径」，登记在账户级配置文件
// `accounts/<account-id>/config/skills.json`。
//
// 为什么不放 config.yaml：Skill 目录是本机事实，不是可移植的配置修订。
// 独立文件避免动 schema-v2 的 strict 格式，历史修订零风险。

import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  discoverSkillPackages,
  SKILL_NAME_PATTERN,
  type SkillPackageResolver,
} from './skill-package.js';

const UserSkillSchema = z.object({
  name: z.string().regex(SKILL_NAME_PATTERN),
  path: z.string().trim().min(1).max(1024),
}).strict();

const SkillRegistrySchema = z.object({
  userSkills: z.array(UserSkillSchema).max(64).default([]),
}).strict();

export interface UserSkillRegistration {
  name: string;
  path: string;
}

export interface SkillRegistry {
  userSkills: UserSkillRegistration[];
}

/** 读用户 Skill 登记。文件不存在时返回空登记（尚未添加任何 Skill）。 */
export async function readSkillRegistry(configRoot: string): Promise<SkillRegistry> {
  const filePath = skillRegistryPath(configRoot);
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { userSkills: [] };
    }
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('技能登记表不是合法 JSON，请检查或删除后重试。');
  }
  const result = SkillRegistrySchema.safeParse(parsed);
  if (!result.success) {
    throw new Error('技能登记表格式无效，请检查或删除后重试。');
  }
  return {
    userSkills: result.data.userSkills.map(entry => ({
      name: entry.name,
      path: entry.path,
    })),
  };
}

/**
 * 写入用户 Skill 登记。
 *
 * 整体覆盖写。同一名字只保留一条：用户重复添加同名 Skill 视为更新路径。
 */
export async function writeSkillRegistry(
  configRoot: string,
  registry: SkillRegistry,
): Promise<void> {
  const deduped = new Map<string, UserSkillRegistration>();
  for (const entry of registry.userSkills) {
    deduped.set(entry.name, { name: entry.name, path: resolve(entry.path) });
  }
  const filePath = skillRegistryPath(configRoot);
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(
    temporary,
    `${JSON.stringify({ userSkills: [...deduped.values()] }, null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600, flag: 'wx' },
  );
  await rename(temporary, filePath);
  await chmod(filePath, 0o600);
}

/** 校验一个用户 Skill 的登记项。 */
export function validateUserSkill(input: {
  name: string;
  path: string;
}): UserSkillRegistration {
  const name = input.name.trim();
  if (!SKILL_NAME_PATTERN.test(name)) {
    throw new Error('Skill 名称只能包含小写字母、数字和连字符');
  }
  const path = input.path.trim();
  if (!path) {
    throw new Error('Skill 目录路径不能为空');
  }
  if (!isAbsolute(path)) {
    throw new Error('Skill 目录必须是绝对路径');
  }
  return { name, path: resolve(path) };
}

/** 登记文件路径。 */
export function skillRegistryPath(configRoot: string): string {
  return resolve(configRoot, 'skills.json');
}

/**
 * 组装账户级 Skill 解析器。
 *
 * 内置根目录（发布产物的 `dist/skills`，开发时的 `integrations`）+ 用户
 * 登记目录。用户登记读不到或损坏时不阻断 —— 那只是没有用户 Skill。
 */
export function createAccountSkillResolver(input: {
  /** 账户配置根目录（`accounts/<id>/config`）。 */
  configRoot: string;
  /** 内置 Skill 根目录。 */
  builtinRoots: readonly string[];
}): SkillPackageResolver {
  return {
    resolveSkillPackages: async names => {
      const wanted = new Set(names);
      if (wanted.size === 0) return [];
      let userSkillPaths: UserSkillRegistration[] = [];
      try {
        userSkillPaths = (await readSkillRegistry(input.configRoot)).userSkills;
      } catch {
        userSkillPaths = [];
      }
      const discovered = await discoverSkillPackages({
        builtinRoots: input.builtinRoots,
        userSkillPaths: userSkillPaths.filter(entry => wanted.has(entry.name)),
      });
      return discovered.packages.filter(pkg => wanted.has(pkg.name));
    },
  };
}
