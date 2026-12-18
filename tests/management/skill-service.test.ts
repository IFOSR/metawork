import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SkillService } from '../../src/management/skill-service.js';
import { FileSecretStore } from '../../src/configuration/file-secret-store.js';

async function makeSkill(root: string, name: string, frontmatter: string, files: Record<string, string> = {}): Promise<string> {
  const dir = join(root, name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'SKILL.md'), `---\n${frontmatter}\n---\n\n正文。\n`, 'utf8');
  for (const [file, content] of Object.entries(files)) {
    await writeFile(join(dir, file), content, 'utf8');
  }
  return dir;
}

async function service(input: {
  builtinRoots: string[];
  configRoot: string;
  secretStore: FileSecretStore;
}): Promise<SkillService> {
  return new SkillService({
    configRoot: input.configRoot,
    builtinRoots: input.builtinRoots,
    secretStore: input.secretStore,
  });
}

describe('SkillService', () => {
  it('lists a builtin skill and reports its credential as unconfigured', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-svc-'));
    try {
      const builtinRoot = join(root, 'builtin');
      await mkdir(builtinRoot, { recursive: true });
      await makeSkill(builtinRoot, 'demo', [
        'name: demo-skill',
        'description: 演示技能。',
        'metadata:',
        '  credentials:',
        '    - envVar: DEMO_API_KEY',
        '      credential: demo',
      ].join('\n'));

      const catalog = await (await service({
        builtinRoots: [builtinRoot],
        configRoot: join(root, 'config'),
        secretStore: new FileSecretStore(join(root, 'secrets')),
      })).list();

      expect(catalog.skills).toHaveLength(1);
      expect(catalog.skills[0]?.name).toBe('demo-skill');
      expect(catalog.skills[0]?.credentials).toEqual([
        { credential: 'demo', envVar: 'DEMO_API_KEY', configured: false, hasDefault: false },
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('saves a credential into the account-scoped slot and reports it configured', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-svc-'));
    try {
      const builtinRoot = join(root, 'builtin');
      await mkdir(builtinRoot, { recursive: true });
      await makeSkill(builtinRoot, 'demo', [
        'name: demo-skill',
        'description: 演示技能。',
        'metadata:',
        '  credentials:',
        '    - envVar: DEMO_API_KEY',
        '      credential: demo',
      ].join('\n'));
      const secretStore = new FileSecretStore(join(root, 'secrets'));
      const skills = await service({
        builtinRoots: [builtinRoot],
        configRoot: join(root, 'config'),
        secretStore,
      });

      await skills.saveCredential({ credential: 'demo', value: 'demo-secret' });
      const catalog = await skills.list();

      expect(catalog.skills[0]?.credentials[0]?.configured).toBe(true);
      // 账户级槽位，不是机器级 Provider 命名空间。
      expect(await secretStore.get('file-secret:anyfusion/internal/demo')).toBe('demo-secret');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('clears a credential when an empty value is saved', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-svc-'));
    try {
      const secretStore = new FileSecretStore(join(root, 'secrets'));
      const skills = await service({
        builtinRoots: [],
        configRoot: join(root, 'config'),
        secretStore,
      });

      await skills.saveCredential({ credential: 'demo', value: 'demo-secret' });
      await skills.saveCredential({ credential: 'demo', value: '' });

      await expect(secretStore.get('file-secret:anyfusion/internal/demo')).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('runs the declared verify command with the skill credential in the environment', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-svc-'));
    try {
      const builtinRoot = join(root, 'builtin');
      await mkdir(builtinRoot, { recursive: true });
      await makeSkill(builtinRoot, 'demo', [
        'name: demo-skill',
        'description: 演示技能。',
        'metadata:',
        '  verify:',
        '    command: sh verify.sh',
        '  credentials:',
        '    - envVar: DEMO_API_KEY',
        '      credential: demo',
      ].join('\n'), {
        // 脚本必须能在没有显式解释器路径的平台上运行：Windows 上没有 /bin/sh。
        'verify.sh': '#!/bin/sh\nif [ "$DEMO_API_KEY" = "demo-secret" ]; then\n  echo "连接正常"\n  exit 0\nfi\necho "缺少凭据"\nexit 1\n',
      });
      const secretStore = new FileSecretStore(join(root, 'secrets'));
      const skills = await service({
        builtinRoots: [builtinRoot],
        configRoot: join(root, 'config'),
        secretStore,
      });
      await skills.saveCredential({ credential: 'demo', value: 'demo-secret' });

      const result = await skills.verify({ name: 'demo-skill' });

      expect(result.verifiable).toBe(true);
      expect(result.ok).toBe(true);
      expect(result.detail).toContain('连接正常');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports a skill without a verify command as not verifiable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-svc-'));
    try {
      const builtinRoot = join(root, 'builtin');
      await mkdir(builtinRoot, { recursive: true });
      await makeSkill(builtinRoot, 'demo', 'name: demo-skill\ndescription: 没有验证命令。');

      const result = await (await service({
        builtinRoots: [builtinRoot],
        configRoot: join(root, 'config'),
        secretStore: new FileSecretStore(join(root, 'secrets')),
      })).verify({ name: 'demo-skill' });

      expect(result.verifiable).toBe(false);
      expect(result.ok).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('registers a user skill and lists it as a user origin', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-svc-'));
    try {
      const userPackage = await makeSkill(join(root, 'mine'), 'mine', 'name: my-skill\ndescription: 我自己的技能。');
      const builtinRoot = join(root, 'builtin');
      await mkdir(builtinRoot, { recursive: true });
      const skills = await service({
        builtinRoots: [builtinRoot],
        configRoot: join(root, 'config'),
        secretStore: new FileSecretStore(join(root, 'secrets')),
      });

      await skills.registerUserSkill({ name: 'my-skill', path: userPackage });
      const catalog = await skills.list();

      expect(catalog.skills).toHaveLength(1);
      expect(catalog.skills[0]?.origin).toBe('user');

      await skills.unregisterUserSkill('my-skill');
      expect((await skills.list()).skills).toHaveLength(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a relative user skill path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-svc-'));
    try {
      const skills = await service({
        builtinRoots: [],
        configRoot: join(root, 'config'),
        secretStore: new FileSecretStore(join(root, 'secrets')),
      });
      await expect(skills.registerUserSkill({ name: 'my-skill', path: 'relative/path' }))
        .rejects.toThrow(/绝对路径/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
