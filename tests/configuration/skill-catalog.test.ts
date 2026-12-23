import { describe, expect, it } from 'vitest';
import {
  collectConfiguredSkillNames,
  parseSkillCatalogDocument,
  renderSkillCatalogDocument,
  resolveSkillCatalog,
} from '../../src/configuration/skill-catalog.js';
import type {
  SkillPackage,
  SkillPackageResolver,
} from '../../src/configuration/skill-package.js';

function resolver(packages: readonly SkillPackage[]): SkillPackageResolver {
  return {
    resolveSkillPackages: async names => packages.filter(pkg => names.includes(pkg.name)),
  };
}

function skillPackage(name: string, description: string): SkillPackage {
  return {
    name,
    description,
    rootPath: `/skills/${name}`,
    credentials: [],
    origin: 'builtin',
    disableModelInvocation: false,
  };
}

describe('Skill catalog', () => {
  it('collects the configured skill names across all agent classes', () => {
    const names = collectConfiguredSkillNames({
      'zhixiang-executor': { skills: ['zhixiang-knowledge'] },
      'coding-executor': { skills: ['code-review'] },
      'zhixiang-executor-2': { skills: ['zhixiang-knowledge', 'code-review'] },
    });

    expect(names).toEqual(['code-review', 'zhixiang-knowledge']);
  });

  it('resolves descriptions for the configured skills only', async () => {
    const catalog = await resolveSkillCatalog({
      resolver: resolver([
        skillPackage('zhixiang-knowledge', '从企业知识库检索公司内部已入库文档。'),
        skillPackage('unused-skill', '不该进目录。'),
      ]),
      names: ['zhixiang-knowledge'],
    });

    expect(catalog).toEqual([
      { name: 'zhixiang-knowledge', description: '从企业知识库检索公司内部已入库文档。' },
    ]);
  });

  it('resolves an empty catalog when no skill is configured', async () => {
    const catalog = await resolveSkillCatalog({ resolver: resolver([]), names: [] });
    expect(catalog).toEqual([]);
  });

  it('round-trips the pinned catalog document', () => {
    const skills = [
      { name: 'zhixiang-knowledge', description: '检索公司内部资料。' },
      { name: 'code-review', description: '按规范审查代码。' },
    ];
    const document = renderSkillCatalogDocument(skills);

    expect(document.endsWith('\n')).toBe(true);
    // 读回时按名字排序：同一份文档在不同机器上得到同一个顺序。
    expect(parseSkillCatalogDocument(document)).toEqual([
      { name: 'code-review', description: '按规范审查代码。' },
      { name: 'zhixiang-knowledge', description: '检索公司内部资料。' },
    ]);
  });

  it('degrades to an empty catalog for a missing or broken document', () => {
    expect(parseSkillCatalogDocument('')).toEqual([]);
    expect(parseSkillCatalogDocument('{ not json')).toEqual([]);
    expect(parseSkillCatalogDocument(JSON.stringify({ schemaVersion: 1 }))).toEqual([]);
    expect(parseSkillCatalogDocument(JSON.stringify({
      schemaVersion: 1,
      skills: [{ name: 'a', description: 'b' }],
    }))).toEqual([{ name: 'a', description: 'b' }]);
  });
});
