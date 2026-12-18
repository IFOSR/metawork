import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PiCliDriver } from '../../src/executor/pi-cli-driver.js';

async function makeSkillPackage(root: string): Promise<string> {
  const dir = join(root, 'zhixiang-knowledge');
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'SKILL.md'),
    '---\nname: zhixiang-knowledge\ndescription: 知享企业知识库问答。\n---\n\n正文。\n',
    'utf8',
  );
  await writeFile(join(dir, 'ask.sh'), '#!/bin/sh\necho ok\n', 'utf8');
  return dir;
}

describe('Pi skill materialization', () => {
  it('copies the skill package into the Pi user scope of the attempt home', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-materialize-'));
    try {
      const packageRoot = await makeSkillPackage(join(root, 'packages'));
      const attemptsRoot = join(root, 'attempts');
      const driver = new PiCliDriver({ command: 'pi' });

      const home = await driver.materializeHome({
        attemptId: 'attempt-1',
        revisionId: 'revision-1',
        agentClassId: 'implementation-alpha',
        bindingFingerprint: 'fingerprint-1',
        attemptsRoot,
        environment: {},
        skillPackages: [{ name: 'zhixiang-knowledge', rootPath: packageRoot }],
      });

      // Pi 在启动时扫描 `<HOME>/.agents/skills/`，把 name 与 description
      // 注入系统提示。目录必须落在 attempt home 内（Runtime 授权目录）。
      const materialized = join(home.homePath, '.agents', 'skills', 'zhixiang-knowledge');
      expect(await readFile(join(materialized, 'SKILL.md'), 'utf8')).toContain('zhixiang-knowledge');
      expect(await readFile(join(materialized, 'ask.sh'), 'utf8')).toContain('echo ok');
      expect(home.environment.HOME).toBe(home.homePath);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('materializes nothing when the agent class carries no skill', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-materialize-'));
    try {
      const attemptsRoot = join(root, 'attempts');
      const driver = new PiCliDriver({ command: 'pi' });

      const home = await driver.materializeHome({
        attemptId: 'attempt-2',
        revisionId: 'revision-1',
        agentClassId: 'implementation-alpha',
        bindingFingerprint: 'fingerprint-1',
        attemptsRoot,
        environment: {},
      });

      await expect(readFile(join(home.homePath, '.agents', 'skills', 'x'), 'utf8')).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
