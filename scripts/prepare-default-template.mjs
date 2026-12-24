// 打包默认配置模板。
//
// `templates/default-instance/` 是容器首启用的初始配置：全新数据卷上没有
// 任何 active 修订时，Server 直接把它写成首个修订，省去「先起服务、再到
// 设置页逐项配置」的过程。构建期把模板拷进 `dist/templates/`，发布产物
// 因此自带模板，不依赖目标机器上的源码树 —— 与内置 Skill 包同一约定。

import { cp, mkdir, readFile, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const sourceRoot = resolve('templates/default-instance');
const destinationRoot = resolve('dist/templates/default-instance');

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (!await exists(join(sourceRoot, 'config.yaml'))) {
    console.log('No default configuration template to package.');
    return;
  }
  await mkdir(destinationRoot, { recursive: true });
  for (const file of ['config.yaml', 'template.json']) {
    const from = join(sourceRoot, file);
    if (!await exists(from)) continue;
    await cp(from, join(destinationRoot, file));
  }
  // 模板里绝不能带密钥：发布产物会被分发，密钥必须只来自凭据库。
  // `file-secret:<slot>` 是槽位引用而不是密钥本身，不算泄漏。
  const template = await readFile(join(destinationRoot, 'config.yaml'), 'utf8');
  const credentialLeak =
    /(?:^|\s)(?:apiKey|secret|password|token)\s*:\s*(?!file-secret:)[^\s"']{8,}/mu.test(template)
    || /Bearer\s+[A-Za-z0-9._-]{16,}/u.test(template);
  if (credentialLeak) {
    throw new Error('default configuration template must not contain credentials');
  }
  const meta = JSON.parse(await readFile(join(destinationRoot, 'template.json'), 'utf8'));
  console.log(`Prepared default configuration template v${meta.version}.`);
}

await main();
