import { describe, expect, it } from 'vitest';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  discoverSkillPackages,
  loadSkillPackage,
  parseCredentialDeclarations,
  readSkillFrontmatter,
  skillCredentialSecretReference,
} from '../../src/configuration/skill-package.js';

async function makeSkill(root: string, name: string, frontmatter: string, files: Record<string, string> = {}): Promise<string> {
  const dir = join(root, name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'SKILL.md'), `---\n${frontmatter}\n---\n\n正文。\n`, 'utf8');
  for (const [file, content] of Object.entries(files)) {
    await writeFile(join(dir, file), content, 'utf8');
  }
  return dir;
}

describe('skill package parsing', () => {
  it('reads frontmatter and normalizes the credential declarations', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-pkg-'));
    try {
      const dir = await makeSkill(root, 'demo', [
        'name: demo-skill',
        'description: 演示技能。',
        'metadata:',
        '  credentials:',
        '    - envVar: DEMO_API_KEY',
        '      credential: demo',
        '    - envVar: DEMO_BASE_URL',
        '      value: https://demo.example.com',
      ].join('\n'));

      const pkg = await loadSkillPackage(dir, 'builtin');

      expect(pkg.name).toBe('demo-skill');
      expect(pkg.description).toBe('演示技能。');
      expect(pkg.origin).toBe('builtin');
      expect(pkg.credentials).toEqual([
        { envVar: 'DEMO_API_KEY', credential: 'demo' },
        { envVar: 'DEMO_BASE_URL', credential: '', value: 'https://demo.example.com' },
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a package without a description', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-pkg-'));
    try {
      const dir = await makeSkill(root, 'broken', 'name: broken-skill');
      await expect(loadSkillPackage(dir, 'builtin')).rejects.toThrow(/description/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects an illegal skill name', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-pkg-'));
    try {
      const dir = await makeSkill(root, 'bad', 'name: Bad_Name\ndescription: 非法名。');
      await expect(loadSkillPackage(dir, 'builtin')).rejects.toThrow(/lowercase/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a credential declaration without a name or a literal value', () => {
    expect(() => parseCredentialDeclarations({
      metadata: { credentials: [{ envVar: 'DEMO_KEY' }] },
    })).toThrow(/credential name or a literal value/u);
  });

  it('rejects a duplicated envVar', () => {
    expect(() => parseCredentialDeclarations({
      metadata: {
        credentials: [
          { envVar: 'DEMO_KEY', credential: 'demo' },
          { envVar: 'DEMO_KEY', credential: 'demo-two' },
        ],
      },
    })).toThrow(/declared twice/u);
  });

  it('maps a logical credential name to a fixed account-scoped slot', () => {
    expect(skillCredentialSecretReference('zhixiang'))
      .toBe('file-secret:anyfusion/internal/zhixiang');
    expect(() => skillCredentialSecretReference('providers/deepseek')).toThrow(/invalid/u);
  });
});

describe('skill discovery', () => {
  it('finds builtin packages and reports broken ones without failing the whole scan', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-pkg-'));
    try {
      await makeSkill(root, 'good', 'name: good-skill\ndescription: 可用。');
      await makeSkill(root, 'bad', 'name: bad-skill');

      const result = await discoverSkillPackages({
        builtinRoots: [root],
        userSkillPaths: [],
      });

      expect(result.packages.map(pkg => pkg.name)).toEqual(['good-skill']);
      expect(result.rejections).toHaveLength(1);
      expect(result.rejections[0]?.reason).toMatch(/description/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('loads a user package from an explicit path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-pkg-'));
    try {
      const dir = await makeSkill(root, 'mine', 'name: my-skill\ndescription: 我自己的技能。');
      const result = await discoverSkillPackages({
        builtinRoots: [],
        userSkillPaths: [{ name: 'my-skill', path: dir }],
      });

      expect(result.packages).toHaveLength(1);
      expect(result.packages[0]?.origin).toBe('user');
      expect(result.packages[0]?.rootPath).toBe(dir);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('skips a builtin directory that holds no SKILL.md without reporting it as broken', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-pkg-'));
    try {
      // `integrations/pi-pdf` 是 Pi extension，不是 Skill 包：它没有 SKILL.md，
      // 这种情况必须静默跳过，而不是出现在「无法加载的技能包」里。
      await mkdir(join(root, 'pi-pdf'), { recursive: true });
      await writeFile(join(root, 'pi-pdf', 'index.ts'), 'export default () => {};\n', 'utf8');
      await makeSkill(root, 'good', 'name: good-skill\ndescription: 可用。');

      const result = await discoverSkillPackages({
        builtinRoots: [root],
        userSkillPaths: [],
      });

      expect(result.packages.map(pkg => pkg.name)).toEqual(['good-skill']);
      expect(result.rejections).toHaveLength(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('lists a package once when the same skill name appears under several roots', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-pkg-'));
    try {
      // 发布产物的 `dist/skills/<name>/` 与源码目录 `integrations/<name>/`
      // 是两个不同的目录，但 frontmatter 的 name 相同 —— 对 Pi 而言是同一个
      // 技能。设置页不能因此出现两张一样的卡片。
      await makeSkill(root, 'shared', 'name: shared-skill\ndescription: 重复的包。');
      const mirrorRoot = join(root, 'mirror');
      await mkdir(mirrorRoot, { recursive: true });
      await makeSkill(mirrorRoot, 'shared', 'name: shared-skill\ndescription: 重复的包。');

      const result = await discoverSkillPackages({
        builtinRoots: [root, mirrorRoot],
        userSkillPaths: [],
      });

      expect(result.packages.filter(pkg => pkg.name === 'shared-skill')).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('readSkillFrontmatter', () => {
  it('rejects a SKILL.md without frontmatter', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-pkg-'));
    try {
      const dir = join(root, 'plain');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'SKILL.md'), '没有 frontmatter。\n', 'utf8');
      await expect(readSkillFrontmatter(join(dir, 'SKILL.md'))).rejects.toThrow(/frontmatter/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
