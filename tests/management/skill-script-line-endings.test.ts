import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  normalizeShellScriptContent,
  normalizeShellScriptsInDirectory,
} from '../../src/configuration/skill-script-normalizer.js';
import { SkillService } from '../../src/management/skill-service.js';
import { FileSecretStore } from '../../src/configuration/file-secret-store.js';
import { PiCliDriver } from '../../src/executor/pi-cli-driver.js';

/**
 * 一份 CRLF 的 POSIX 脚本。
 *
 * 在 dash 上它必然失败：空行里的 `\r` 变成命令名，`set -eu` 的 `-u` 带
 * 回车。发布目标是 Linux/macOS，所以这些脚本必须以 LF 到达。
 */
const CRLF_VERIFY_SCRIPT = [
  '#!/bin/sh',
  '# 检查某个目录是否可读。',
  '',
  'set -eu',
  '# 自检行尾：CRLF 脚本在 POSIX shell 下不可用。Windows 的 bash 容忍它，',
  '# 所以「脚本跑成功」不足以证明行尾正确 —— 这里直接检查字节。',
  'if od -c "$0" | grep -qF \'\\r\'; then',
  '  echo "脚本仍是 CRLF 行尾"',
  '  exit 1',
  'fi',
  'DIR="${1:-.}"',
  'if [ ! -d "$DIR" ]; then',
  '  echo "目录不存在"',
  '  exit 1',
  'fi',
  'echo "目录可读"',
  'exit 0',
  '',
].join('\r\n');

async function writeCrlfSkill(root: string): Promise<string> {
  const dir = join(root, 'crlf-skill');
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'SKILL.md'),
    '---\n'
    + 'name: crlf-skill\n'
    + 'description: 校验 CRLF 脚本在 POSIX shell 下可执行。\n'
    + 'metadata:\n'
    + '  verify:\n'
    + '    command: sh verify.sh\n'
    + '---\n\n正文。\n',
    'utf8',
  );
  await writeFile(join(dir, 'verify.sh'), CRLF_VERIFY_SCRIPT, 'utf8');
  return dir;
}

describe('skill script line endings', () => {
  it('rewrites CRLF to LF', () => {
    expect(normalizeShellScriptContent('a\r\nb\r\n')).toBe('a\nb\n');
    expect(normalizeShellScriptContent('a\r\nb')).toBe('a\nb');
    expect(normalizeShellScriptContent('a\nb\n')).toBe('a\nb\n');
  });

  it('normalizes scripts inside a directory without touching other files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-lf-'));
    try {
      const dir = join(root, 'pkg');
      await mkdir(join(dir, 'nested'), { recursive: true });
      await writeFile(join(dir, 'run.sh'), 'echo hi\r\n', 'utf8');
      await writeFile(join(dir, 'nested', 'deep.sh'), 'echo deep\r\n', 'utf8');
      await writeFile(join(dir, 'SKILL.md'), '# 文档\r\n', 'utf8');

      const normalized = await normalizeShellScriptsInDirectory(dir);

      expect(normalized).toBe(2);
      expect(await readFile(join(dir, 'run.sh'), 'utf8')).toBe('echo hi\n');
      expect(await readFile(join(dir, 'nested', 'deep.sh'), 'utf8')).toBe('echo deep\n');
      // 说明书不参与脚本规范化。
      expect(await readFile(join(dir, 'SKILL.md'), 'utf8')).toBe('# 文档\r\n');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('skill verify with a CRLF script', () => {
  it('runs the normalized copy and reports success', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-verify-'));
    try {
      const skillRoot = join(root, 'skills');
      await mkdir(skillRoot, { recursive: true });
      const packageDir = await writeCrlfSkill(skillRoot);

      const service = new SkillService({
        configRoot: join(root, 'config'),
        builtinRoots: [skillRoot],
        secretStore: new FileSecretStore(join(root, 'secrets')),
      });

      const result = await service.verify({ name: 'crlf-skill' });

      expect(result.ok).toBe(true);
      // 脚本自检行尾：副本里不能有 CR。
      expect(result.detail).toContain('目录可读');
      expect(result.detail).not.toContain('CRLF');
      // 用户原始目录必须保持原样。
      expect(await readFile(join(packageDir, 'verify.sh'), 'utf8')).toBe(CRLF_VERIFY_SCRIPT);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('skill materialization with a CRLF script', () => {
  it('normalizes scripts in the materialized attempt home', async () => {
    const root = await mkdtemp(join(tmpdir(), 'skill-materialize-'));
    try {
      const packageDir = await writeCrlfSkill(join(root, 'packages'));
      const driver = new PiCliDriver({ command: 'pi' });

      const home = await driver.materializeHome({
        attemptId: 'attempt-crlf',
        revisionId: 'revision-1',
        agentClassId: 'implementation-alpha',
        bindingFingerprint: 'fingerprint-1',
        attemptsRoot: join(root, 'attempts'),
        environment: {},
        skillPackages: [{ name: 'crlf-skill', rootPath: packageDir }],
      });

      const materialized = join(home.homePath, '.agents', 'skills', 'crlf-skill', 'verify.sh');
      expect(await readFile(materialized, 'utf8')).not.toContain('\r');
      // 原始目录仍然不动。
      expect(await readFile(join(packageDir, 'verify.sh'), 'utf8')).toBe(CRLF_VERIFY_SCRIPT);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
