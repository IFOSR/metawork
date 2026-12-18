// 技能目录：把 Skill 包投影成「名字 + 描述」的可路由事实。
//
// 技能的「能做什么、何时用」写在 SKILL.md frontmatter 里，是 Skill 包自身的
// 事实（发布产物或用户目录），不是配置字段。但 Planner 的路由依据必须与
// Executor 实际物化的能力同源，否则画像说能检索、执行却读工作区文件。
//
// 做法：在**配置激活时**解析一次目录并钉进修订（`skills.json`）。此后该修订
// 的能力画像与指纹不再随磁盘漂移；旧修订没有该文件时按「无技能描述」降级。

import type { SkillPackageResolver } from './skill-package.js';
import type { SkillDescriptor } from './types.js';

export type { SkillDescriptor };

/**
 * 解析给定 Skill 名的目录。
 *
 * 只保留配置真正引用的名字；解析不到的（未安装、名称写错）静默跳过 ——
 * 缺失的技能在物化阶段同样会缺失，不在这里阻断配置激活。
 */
export async function resolveSkillCatalog(input: {
  readonly resolver: SkillPackageResolver;
  readonly names: readonly string[];
}): Promise<SkillDescriptor[]> {
  const names = [...new Set(input.names)].sort();
  if (names.length === 0) return [];
  const packages = await input.resolver.resolveSkillPackages(names);
  return packages
    .map(pkg => ({ name: pkg.name, description: pkg.description }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * 配置里全部 AgentClass 引用的 Skill 名。
 *
 * Planner 与 Executor 看到的是同一个集合；planner 角色声明的
 * `metaclaw-planner` 不对应任何包，会在解析阶段自然落空。
 */
export function collectConfiguredSkillNames(
  agentClasses: Readonly<Record<string, { readonly skills: readonly string[] }>>,
): string[] {
  const names = new Set<string>();
  for (const agentClass of Object.values(agentClasses)) {
    for (const name of agentClass.skills) names.add(name);
  }
  return [...names].sort();
}

/** 目录的持久化形态。 */
export interface SkillCatalogDocument {
  schemaVersion: 1;
  skills: readonly SkillDescriptor[];
}

/** 序列化修订内钉住的技能目录。 */
export function renderSkillCatalogDocument(
  skills: readonly SkillDescriptor[],
): string {
  const document: SkillCatalogDocument = { schemaVersion: 1, skills };
  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * 解析修订内的技能目录。
 *
 * 旧修订没有该文件，或文件已损坏时返回空目录 —— 技能描述只是路由增强，
 * 缺失不应让整个修订无法读取。
 */
export function parseSkillCatalogDocument(raw: string): SkillDescriptor[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const record = parsed as Record<string, unknown>;
  if (record.schemaVersion !== 1 || !Array.isArray(record.skills)) return [];
  const skills: SkillDescriptor[] = [];
  for (const item of record.skills) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.name !== 'string' || !entry.name.trim()) continue;
    skills.push({
      name: entry.name.trim(),
      description: typeof entry.description === 'string' ? entry.description : '',
    });
  }
  return skills.sort((left, right) => left.name.localeCompare(right.name));
}
