import { createHash, randomUUID } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { load } from 'js-yaml';
import { createDirectorySymlink, renameOverPointer } from '../utils/directory-pointer.js';
import {
  ActivationJournalStore,
  type ActivationJournalIdentity,
} from './activation-journal.js';
import { parseAnyFusionConfigurationV2 } from './schema.js';
import { parseSkillCatalogDocument } from './skill-catalog.js';
import type { ConfigurationSnapshot, SkillDescriptor } from './types.js';

const REVISION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

interface RevisionManifest {
  schemaVersion: 1;
  revisionId: string;
  contentHash: string;
  files: Array<{ path: string; sha256: string }>;
}

export interface WriteConfigurationRevisionInput {
  revisionId: string;
  contentHash: string;
  files: Record<string, string | Buffer>;
}

export type ConfigurationRecoveryResult =
  | { status: 'empty'; activeRevisionId: null }
  | { status: 'healthy' | 'recovered'; activeRevisionId: string };

export class RevisionConflictError extends Error {
  constructor(readonly activeRevisionId: string | null) {
    super('configuration revision conflict');
  }
}

export class RecoveryBlockedError extends Error {
  readonly code = 'configuration_recovery_blocked';
}

export class FileConfigurationRepository {
  readonly rootPath: string;
  readonly revisionsPath: string;
  readonly activePath: string;
  readonly journal: ActivationJournalStore;

  constructor(rootPath: string) {
    this.rootPath = resolve(rootPath);
    this.revisionsPath = join(this.rootPath, 'revisions');
    this.activePath = join(this.rootPath, 'active');
    this.journal = new ActivationJournalStore(join(this.rootPath, 'activation-journal.json'));
  }

  async initialize(): Promise<void> {
    await mkdir(this.revisionsPath, { recursive: true, mode: 0o700 });
  }

  async writeRevision(input: WriteConfigurationRevisionInput): Promise<void> {
    assertRevisionId(input.revisionId);
    const finalPath = this.revisionPath(input.revisionId);
    if (await pathExists(finalPath)) {
      throw new Error(`configuration revision already exists: ${input.revisionId}`);
    }

    const stagePath = join(this.revisionsPath, `.stage-${input.revisionId}-${randomUUID()}`);
    await mkdir(stagePath, { recursive: false, mode: 0o700 });
    try {
      const manifestFiles: RevisionManifest['files'] = [];
      for (const [relativePath, value] of Object.entries(input.files).sort(([a], [b]) => a.localeCompare(b))) {
        const destination = resolveInside(stagePath, relativePath);
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
        const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
        await writeFile(destination, bytes, { flag: 'wx', mode: 0o600 });
        await syncFile(destination);
        manifestFiles.push({
          path: relativePath,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        });
      }

      const manifest: RevisionManifest = {
        schemaVersion: 1,
        revisionId: input.revisionId,
        contentHash: input.contentHash,
        files: manifestFiles,
      };
      const manifestPath = join(stagePath, 'revision-manifest.json');
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600,
      });
      await syncFile(manifestPath);
      await syncDirectory(stagePath);
      await rename(stagePath, finalPath);
      await syncDirectory(this.revisionsPath);
      await makeTreeImmutable(finalPath);
    } catch (error) {
      await rm(stagePath, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  async readSnapshot(revisionId: string): Promise<ConfigurationSnapshot> {
    const manifest = await this.verifyRevision(revisionId);
    const configSource = await readFile(join(this.revisionPath(revisionId), 'config.yaml'), 'utf8');
    return {
      revisionId,
      contentHash: manifest.contentHash,
      config: parseAnyFusionConfigurationV2(load(configSource)),
      skills: await this.readSkillCatalog(revisionId),
    };
  }

  /**
   * 读修订内钉住的 Skill 目录。
   *
   * 旧修订没有该文件 —— 缺失即空目录，能力画像退回到「只列技能名」。
   */
  private async readSkillCatalog(revisionId: string): Promise<SkillDescriptor[]> {
    let raw: string;
    try {
      raw = await readFile(join(this.revisionPath(revisionId), 'skills.json'), 'utf8');
    } catch {
      return [];
    }
    return parseSkillCatalogDocument(raw);
  }

  async listRevisions(): Promise<string[]> {
    const entries = await readdir(this.revisionsPath, { withFileTypes: true });
    return entries
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.stage-'))
      .map(entry => entry.name)
      .sort();
  }

  async getActiveSnapshot(): Promise<ConfigurationSnapshot> {
    const activeRevisionId = await this.readActiveRevisionId();
    if (!activeRevisionId) {
      throw new RecoveryBlockedError('active configuration revision is missing');
    }
    try {
      return await this.readSnapshot(activeRevisionId);
    } catch (error) {
      throw new RecoveryBlockedError(
        `active configuration revision failed integrity validation: ${errorMessage(error)}`,
      );
    }
  }

  async activateRevision(
    revisionId: string,
    expectedActiveRevisionId: string | null,
    transactionId = `activation-${randomUUID()}`,
  ): Promise<void> {
    await this.verifyRevision(revisionId);
    const activeRevisionId = await this.readActiveRevisionId();
    if (activeRevisionId !== expectedActiveRevisionId) {
      throw new RevisionConflictError(activeRevisionId);
    }

    const identity: ActivationJournalIdentity = {
      transactionId,
      previousRevisionId: activeRevisionId,
      nextRevisionId: revisionId,
    };
    await this.journal.writePrepared(identity);
    await this.replaceActivePointer(revisionId);
    await this.journal.writeCommitted(identity);
  }

  async replaceActivePointer(revisionId: string): Promise<void> {
    assertRevisionId(revisionId);
    const temporaryPath = join(this.rootPath, `.active-${randomUUID()}`);
    await createDirectorySymlink(join('revisions', revisionId), temporaryPath);
    await renameOverPointer(temporaryPath, this.activePath);
    await syncDirectory(this.rootPath);
  }

  /**
   * Restores an already-persisted revision through the same journaled pointer
   * cutover used by normal activation. No revision contents are rewritten.
   */
  async restoreActiveRevision(
    revisionId: string,
    expectedActiveRevisionId: string | null,
  ): Promise<void> {
    await this.activateRevision(
      revisionId,
      expectedActiveRevisionId,
      `rollback-${randomUUID()}`,
    );
  }

  async recover(): Promise<ConfigurationRecoveryResult> {
    const journal = await this.journal.read();
    const activeRevisionId = await this.readActiveRevisionId();

    if (!journal) {
      if (!activeRevisionId) return { status: 'empty', activeRevisionId: null };
      await this.assertActiveHealthy(activeRevisionId);
      return { status: 'healthy', activeRevisionId };
    }

    if (journal.phase === 'prepared') {
      if (activeRevisionId === journal.previousRevisionId) {
        if (activeRevisionId) await this.assertActiveHealthy(activeRevisionId);
        await this.journal.clear();
        return activeRevisionId
          ? { status: 'recovered', activeRevisionId }
          : { status: 'empty', activeRevisionId: null };
      }
      if (activeRevisionId === journal.nextRevisionId) {
        await this.assertActiveHealthy(activeRevisionId);
        await this.journal.writeCommitted(journal);
        return { status: 'recovered', activeRevisionId };
      }
      // 指针缺失（既不是上一版也不是目标版）：激活在切指针前后被中断。目标版本
      // 在写 prepared 日志之前已通过完整性校验，补完切换即可自愈。
      await this.assertActiveHealthy(journal.nextRevisionId);
      await this.replaceActivePointer(journal.nextRevisionId);
      await this.journal.writeCommitted(journal);
      return { status: 'recovered', activeRevisionId: journal.nextRevisionId };
    }

    if (activeRevisionId !== journal.nextRevisionId) {
      // 已提交日志但指针不在目标版本上：激活在「写日志 → 切指针」之间被中断
      // （进程被终止、Pod 重建、或从一次不完整的快照恢复）。目标版本在写日志之前
      // 已完整落盘并通过校验——补完这次切换即可自愈，而不是让实例永远起不来。
      // 目标版本本身不完整时才说明真的损坏，此时才阻断启动。
      await this.assertActiveHealthy(journal.nextRevisionId);
      await this.replaceActivePointer(journal.nextRevisionId);
      return { status: 'recovered', activeRevisionId: journal.nextRevisionId };
    }
    await this.assertActiveHealthy(activeRevisionId);
    return { status: 'healthy', activeRevisionId };
  }

  private async verifyRevision(revisionId: string): Promise<RevisionManifest> {
    assertRevisionId(revisionId);
    const revisionPath = this.revisionPath(revisionId);
    const source = await readFile(join(revisionPath, 'revision-manifest.json'), 'utf8');
    const manifest = JSON.parse(source) as RevisionManifest;
    if (
      manifest.schemaVersion !== 1
      || manifest.revisionId !== revisionId
      || typeof manifest.contentHash !== 'string'
      || !Array.isArray(manifest.files)
    ) {
      throw new Error(`invalid configuration revision manifest: ${revisionId}`);
    }
    for (const entry of manifest.files) {
      const bytes = await readFile(resolveInside(revisionPath, entry.path));
      const actualHash = createHash('sha256').update(bytes).digest('hex');
      if (actualHash !== entry.sha256) {
        throw new Error(`configuration revision hash mismatch: ${entry.path}`);
      }
    }
    return manifest;
  }

  private async readActiveRevisionId(): Promise<string | null> {
    const target = await readlink(this.activePath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw new RecoveryBlockedError('active configuration pointer is not a symlink');
    });
    if (target === null) return null;
    const normalized = target.replaceAll('\\', '/');
    // POSIX pointers stay relative (`revisions/<id>`); Windows junctions read
    // back as absolute paths ending in `/revisions/<id>`. Both forms identify
    // a revision inside this repository's own revisions storage.
    const prefix = 'revisions/';
    const marker = '/revisions/';
    const revisionId = normalized.startsWith(prefix)
      ? normalized.slice(prefix.length)
      : normalized.includes(marker)
        ? normalized.slice(normalized.lastIndexOf(marker) + marker.length)
        : null;
    if (revisionId === null) {
      throw new RecoveryBlockedError('active configuration pointer escapes revision storage');
    }
    assertRevisionId(revisionId);
    return revisionId;
  }

  private async assertActiveHealthy(revisionId: string): Promise<void> {
    try {
      await this.verifyRevision(revisionId);
    } catch (error) {
      throw new RecoveryBlockedError(
        `active configuration revision failed integrity validation: ${errorMessage(error)}`,
      );
    }
  }

  private revisionPath(revisionId: string): string {
    return join(this.revisionsPath, revisionId);
  }
}

async function makeTreeImmutable(path: string): Promise<void> {
  const entries = await readdir(path, { withFileTypes: true });
  for (const entry of entries) {
    const childPath = join(path, entry.name);
    if (entry.isDirectory()) {
      await makeTreeImmutable(childPath);
    } else {
      await chmod(childPath, 0o444);
    }
  }
  await chmod(path, 0o555);
}

function resolveInside(root: string, relativePath: string): string {
  if (!relativePath || relativePath.includes('\0')) throw new Error('invalid revision file path');
  const resolved = resolve(root, relativePath);
  const rel = relative(root, resolved);
  if (rel === '..' || rel.startsWith(`..${sep}`) || rel === '') {
    throw new Error(`revision file path escapes revision directory: ${relativePath}`);
  }
  return resolved;
}

function assertRevisionId(revisionId: string): void {
  if (!REVISION_ID.test(revisionId)) {
    throw new Error(`invalid configuration revision ID: ${revisionId}`);
  }
}

async function pathExists(path: string): Promise<boolean> {
  return lstat(path).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
}

// Windows cannot fsync read-only handles or directories (FlushFileBuffers
// needs GENERIC_WRITE); NTFS journaling already covers the rename.
async function syncFile(path: string): Promise<void> {
  if (process.platform === 'win32') return;
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function syncDirectory(path: string): Promise<void> {
  if (process.platform === 'win32') return;
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
