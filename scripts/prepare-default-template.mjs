// 生成默认配置模板（**含当前环境的凭据**）。
//
// 模板 = 当前环境正在生效的那份配置（角色职责语义、技能绑定、模型组合）
//        + 当前环境的模型凭据。
//
// 凭据随模板走，实例启动即用：除了技能自己的 key（账户级、按用户填），
// 新实例不需要任何配置就能规划与执行。
//
// 密钥只进**构建产物**（dist/），不进仓库：生成的 seeded/ 目录已 gitignore。
// 仓库里留的是不含密钥的骨架 templates/default-instance/config.yaml ——
// 换环境时用本脚本重新生成即可。
//
// 用法：
//   node scripts/prepare-default-template.mjs [--install-root /opt/metawork]
// 环境变量：
//   METAWORK_INSTALL_ROOT  当前环境的安装根（默认 /opt/metawork）

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const args = process.argv.slice(2);
const installRootIndex = args.indexOf('--install-root');
const installRoot = installRootIndex >= 0
  ? resolve(args[installRootIndex + 1])
  : resolve(process.env.METAWORK_INSTALL_ROOT || '/opt/metawork');

const accountRoot = join(installRoot, 'accounts', 'local-default');
const activeConfig = join(accountRoot, 'config', 'active', 'config.yaml');
const credentialsFile = join(installRoot, 'credentials.json');
const sourceRoot = resolve('templates/default-instance');
const seededRoot = join(sourceRoot, 'seeded');
const destinationRoot = resolve('dist/templates/default-instance');

async function main() {
  // 已经生成的（含凭据）优先：构建上下文里带着它，容器内的 npm run build 直接
  // 打包它 —— 构建容器内没有宿主机的当前环境配置，只能靠这一步带进去。
  if (existsSync(join(seededRoot, 'config.yaml')) && existsSync(join(seededRoot, 'credentials.json'))) {
    await mkdir(destinationRoot, { recursive: true });
    await cp(seededRoot, join(destinationRoot, 'seeded'), { recursive: true });
    for (const file of ['config.yaml', 'template.json']) {
      const from = join(sourceRoot, file);
      if (existsSync(from)) await cp(from, join(destinationRoot, file));
    }
    console.log('Prepared default configuration template (with credentials) from', seededRoot);
    return;
  }
  if (!existsSync(activeConfig)) {
    // 没有当前环境配置（例如 CI 里构建）：只打包骨架，模板不带凭据。
    console.log('No active configuration found; packaging the template skeleton only.');
    await mkdir(destinationRoot, { recursive: true });
    for (const file of ['config.yaml', 'template.json']) {
      const from = join(sourceRoot, file);
      if (existsSync(from)) await cp(from, join(destinationRoot, file));
    }
    return;
  }

  const config = await readFile(activeConfig, 'utf8');
  const credentials = existsSync(credentialsFile)
    ? await readFile(credentialsFile, 'utf8')
    : null;

  // 生成目录带密钥 → 明确 gitignore（仓库里不能有密钥）
  await rm(seededRoot, { recursive: true, force: true });
  await mkdir(seededRoot, { recursive: true });
  await writeFile(join(seededRoot, 'config.yaml'), config, 'utf8');
  if (credentials) await writeFile(join(seededRoot, 'credentials.json'), credentials, 'utf8');
  const meta = {
    version: 2,
    generatedAt: new Date().toISOString(),
    sourceInstallRoot: installRoot,
    notes: '由当前环境的生效配置与凭据生成；含凭据，不入库。',
  };
  await writeFile(join(seededRoot, 'template.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

  await mkdir(destinationRoot, { recursive: true });
  await cp(seededRoot, join(destinationRoot, 'seeded'), { recursive: true });
  // 骨架也带上（无凭据的那份）→ 模板缺失凭据时仍可用（用户自填）
  for (const file of ['config.yaml', 'template.json']) {
    const from = join(sourceRoot, file);
    if (existsSync(from)) await cp(from, join(destinationRoot, file));
  }
  console.log('Prepared default configuration template (with credentials) from', activeConfig);
}

await main();
