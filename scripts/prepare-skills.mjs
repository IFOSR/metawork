// 打包内置 Skill 包。
//
// `integrations/<name>/` 下每个含 SKILL.md 的目录是一个 Skill 包，构建期
// 拷进 `dist/skills/<name>/`，Executor 启动时物化到 attempt home 的 Pi
// user scope。发布产物因此自带 Skill，不依赖目标机器上的源码树。
//
// `integrations/pi-pdf` 是 Pi **extension** 而非 Skill 包（它注册工具而
// 不是提供说明书），由 `prepare-pi-pdf.mjs` 单独处理，这里跳过。

import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const sourceRoot = resolve('integrations');
const destinationRoot = resolve('dist/skills');

/** 这些目录是 Pi extension，不是 Skill 包。 */
const EXTENSION_PACKAGES = new Set(['pi-pdf']);

async function isDirectory(path) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * 读 SKILL.md 的 frontmatter name。
 *
 * 物化时目录名取自 frontmatter `name`（Pi 也用这个作为 skill 名），所以
 * 打包产物的目录名必须与之一致，否则内建路径与用户路径会分成两个目录。
 */
async function readSkillName(skillFilePath) {
  const raw = await readFile(skillFilePath, 'utf8');
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw);
  if (!match) {
    throw new Error(`skill package has no frontmatter: ${skillFilePath}`);
  }
  const nameMatch = /^name:[ \t]*['"]?([^'"\r\n]+?)['"]?[ \t]*$/mu.exec(match[1]);
  if (!nameMatch) {
    throw new Error(`skill package frontmatter has no name: ${skillFilePath}`);
  }
  const name = nameMatch[1].trim();
  if (!/^[a-z0-9-]{1,64}$/u.test(name)) {
    throw new Error(`skill package name "${name}" is invalid: ${skillFilePath}`);
  }
  return name;
}

await rm(destinationRoot, { recursive: true, force: true });
await mkdir(destinationRoot, { recursive: true });

/**
 * 把脚本文件的行尾规范化为 LF。
 *
 * 发布目标是 Linux 与 macOS：dash 读 CRLF 脚本时空行里的 `\r` 会被当成
 * 命令名（`command not found`），`set -eu` 的 `-u` 会带上回车
 * （`illegal option -`）。Git for Windows 的 `core.autocrlf=true` 还会
 * 让 Linux 侧的 checkout 也产生 CRLF，所以产物里必须再规范化一次。
 */
async function normalizeScriptsInDirectory(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  let normalized = 0;
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      normalized += await normalizeScriptsInDirectory(path);
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.sh')) continue;
    const original = await readFile(path, 'utf8');
    const fixed = original.replace(/\r\n?/gu, '\n');
    if (fixed === original) continue;
    await writeFile(path, fixed, 'utf8');
    normalized += 1;
  }
  return normalized;
}

const entries = await readdir(sourceRoot, { withFileTypes: true });
const copied = [];

for (const entry of entries) {
  if (!entry.isDirectory()) continue;
  if (entry.name.startsWith('.')) continue;
  if (EXTENSION_PACKAGES.has(entry.name)) continue;

  const source = join(sourceRoot, entry.name);
  // 包根目录必须直接含 SKILL.md。目录名不必等于 frontmatter 的 name，
  // 但产物目录名按 frontmatter 取 —— Pi 用的就是它。
  if (!(await isFile(join(source, 'SKILL.md')))) continue;

  const name = await readSkillName(join(source, 'SKILL.md'));
  const destination = join(destinationRoot, name);
  await cp(source, destination, { recursive: true });
  const normalized = await normalizeScriptsInDirectory(destination);
  copied.push(name);
  if (normalized > 0) {
    process.stdout.write(`  ${name}: normalized ${normalized} script(s) to LF\n`);
  }
}

if (copied.length === 0) {
  throw new Error('No skill packages were found under integrations/.');
}

process.stdout.write(`Prepared ${copied.length} skill package(s): ${copied.join(', ')}\n`);
