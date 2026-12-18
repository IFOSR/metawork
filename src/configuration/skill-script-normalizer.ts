// Skill 脚本的行尾规范化。
//
// Skill 包是可以从 Windows 拷进来的：那里的 shell 脚本带 CRLF。Linux 的
// dash 读 CRLF 脚本时，空行里的 `\r` 会被当成命令名（`command not found`），
// `set -eu` 的 `-u` 会带上回车（`illegal option -`）。Git for Windows 的
// `core.autocrlf=true` 还会让 Linux 侧的 checkout 也产生 CRLF。
//
// 所以脚本在**三个位置**都要规范化：打包产物、Executor 物化副本、服务端
// 连通性测试用的副本。三处都走这里，保证同一条规则。
//
// 规范化只改副本，不改用户原始目录。

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** 需要规范化的脚本后缀。 */
const SCRIPT_SUFFIXES = ['.sh'];

/** 把 CRLF（以及落单的 CR）统一成 LF。 */
export function normalizeShellScriptContent(content: string): string {
  return content.replace(/\r\n?/gu, '\n');
}

/** 该文件是否是需要规范化的脚本。 */
export function isShellScriptFile(fileName: string): boolean {
  return SCRIPT_SUFFIXES.some(suffix => fileName.endsWith(suffix));
}

/**
 * 就地把目录下所有 shell 脚本的行尾规范化为 LF。
 *
 * 目录不存在时静默跳过 —— 规范化是防御性的，不能因此让物化或测试失败。
 */
export async function normalizeShellScriptsInDirectory(directory: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return 0;
  }
  let normalized = 0;
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      normalized += await normalizeShellScriptsInDirectory(path);
      continue;
    }
    if (!entry.isFile() || !isShellScriptFile(entry.name)) continue;
    const original = await readFile(path, 'utf8');
    const fixed = normalizeShellScriptContent(original);
    if (fixed === original) continue;
    await writeFile(path, fixed, 'utf8');
    normalized += 1;
  }
  return normalized;
}
