import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RuntimePrivateConfigurationBinding } from '../../src/configuration/types.js';
import { preparePiReasoningFixture } from '../support/pi-reasoning-fixture.js';
import { PiCliDriver } from '../../src/executor/pi-cli-driver.js';
import { authorizedExecutorBindingFingerprint, type AuthorizedExecutorBinding } from '../../src/core/authorized-executor-binding.js';
import { COMPLETION_MARKER_V3 } from '../../src/execution/completion-protocol.js';
import type { ExecutorInput } from '../../src/executor/adapter.js';
import type {
  HarnessDriver,
  HarnessProgressLineInput,
  HarnessResultInput,
} from '../../src/executor/harness-driver.js';
import {
  LocalCliExecutorAdapter,
  type LocalCliChildProcessInput,
  SpawnLocalCliChildProcessRunner,
  type LocalCliChildProcessRunner,
} from '../../src/executor/local-cli-executor-adapter.js';
import { TOOL_STALL_FUSE_COUNT } from '../../src/executor/tool-stall-core.js';

describe('LocalCliExecutorAdapter', () => {
  it('binds the routed Pi model effort in normal and response-only homes without changing the template', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pi-effort-'));
    try {
      const { levels, resolve } = await preparePiReasoningFixture(root, 'https://example.test/v1');
      const driver = new PiCliDriver({ generatedRuntimeRoot: root, webExtensionSourcePath: '',
        probeCommand: async () => ({ code: 0, stdout: 'fixture', stderr: '' }) });
      await Promise.all(levels.map(async modelRef => {
        const { binding, runtime, modelId } = await resolve(modelRef);
        const enabled = modelRef !== 'disabled' && modelRef !== 'auto';
        expect(runtime.manifest?.runtimeConfiguration?.model).toMatchObject({
          id: modelId, reasoning: enabled, compat: { supportsReasoningEffort: enabled },
          ...(modelRef === 'xhigh' ? { thinkingLevelMap: { xhigh: 'xhigh' } } : {}),
        });
        const run = vi.fn(async ({ environment }: LocalCliChildProcessInput) => {
          const path = join(environment.PI_CODING_AGENT_DIR, 'settings.json');
          expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
            defaultProvider: 'p', defaultModel: modelId, enabledModels: [`p/${modelId}`],
            defaultThinkingLevel: enabled ? modelRef : 'off',
          });
          return { exitCode: 0, stderr: '', stdout: JSON.stringify({
            type: 'message_end', message: { role: 'assistant', text: 'done' },
          }) };
        });
        const adapter = new LocalCliExecutorAdapter({ driver, agentClassId: 'analyst', modelId,
          runtimeBinding: runtime, authorizedBinding: binding, attemptsRoot: join(root, 'attempts'),
          processRunner: { run, abort: vi.fn() } });
        expect(await adapter.execute(executorInput(`normal-${modelRef}`))).toMatchObject({ success: true });
        expect(await adapter.executeResponseOnly({ prompt: 'correct', maxBytes: 100 })).toMatchObject({ success: true });
        expect(run).toHaveBeenCalledTimes(2);
      }));
      const template = JSON.parse(await readFile(join(root, 'rev/pi-home/.pi/agent/settings.json'), 'utf8'));
      expect(template).not.toHaveProperty('defaultThinkingLevel');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('launches a Conversation reader in its writable scratch with isolated temporary/cache directories', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'reader-adapter-'));
    try {
      const driver = harnessDriver('pi-cli');
      const run = vi.fn(async () => ({exitCode: 0, stdout: 'checked', stderr: ''}));
      const adapter = new LocalCliExecutorAdapter({agentClassId: 'quality-beta', driver,
        runtimeBinding: runtimeBinding(), authorizedBinding: authorizedBinding(), modelId: 'test',
        attemptsRoot: '/runtime/attempts', processRunner: {run, abort: vi.fn()}});
      const input = executorInput('reader');
      input.executionBinding!.workspacePath = scratch;
      input.context.workspaceContext = {...input.context.workspaceContext, executionMode: 'conversation_git',
        accessMode: 'read', workingDirectory: scratch, readOnlySourcePath: '/business/conversation'};
      expect(await adapter.execute(input)).toMatchObject({success: true});
      expect(driver.buildLaunch).toHaveBeenCalledWith(expect.objectContaining({cwd: scratch, responseOnly: false, writableScratch: true}));
      expect(run).toHaveBeenCalledWith(expect.objectContaining({cwd: scratch, environment: expect.objectContaining({
        TMPDIR: join(scratch, 'tmp'), XDG_CACHE_HOME: join(scratch, 'cache'), METACLAW_READ_ONLY_WORKSPACE: '/business/conversation',
      })}));
      expect((await stat(join(scratch, 'tmp'))).isDirectory()).toBe(true);
    } finally { await rm(scratch, {recursive: true, force: true}); }
  });

  it('rejects a substituted authorization fingerprint before creating a home or launching', async () => {
    const driver = harnessDriver('pi-cli');
    const processRunner = { run: vi.fn(), abort: vi.fn() };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta', driver,
      runtimeBinding: { ...runtimeBinding(), bindingFingerprint: 'substituted' },
      authorizedBinding: authorizedBinding(), modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts', processRunner,
    });
    expect(await adapter.execute(executorInput('mismatch'))).toMatchObject({
      success: false, failure: { kind: 'configuration', code: 'executor_binding_mismatch' },
    });
    expect(driver.materializeHome).not.toHaveBeenCalled();
    expect(processRunner.run).not.toHaveBeenCalled();
  });

  it('does not launch when cancelled while its isolated Home is being prepared', async () => {
    const driver = harnessDriver('codex-cli');
    const original = driver.materializeHome;
    let resume!: () => void;
    driver.materializeHome = vi.fn(async input => {
      await new Promise<void>(resolve => { resume = resolve; });
      return original(input);
    });
    const processRunner = {
      run: vi.fn(async () => ({ exitCode: 0, stdout: '', stderr: '' })),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta', driver, runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(), modelId: 'test-model',
      attemptsRoot: '/runtime/attempts', processRunner,
    });
    const pending = adapter.execute(executorInput('attempt-preparing'));
    adapter.abort('attempt-preparing');
    resume();
    const result = await pending;
    expect(processRunner.run).not.toHaveBeenCalled();
    expect(result).toMatchObject({ success: false, interrupted: true, exitCode: 130 });
    driver.materializeHome = original;
    await adapter.execute(executorInput('attempt-next'));
    expect(processRunner.run).toHaveBeenCalledTimes(1);
  });

  it('retains cancellation even when the child returns a parseable successful response', async () => {
    const driver = harnessDriver('codex-cli');
    let finish!: () => void;
    const processRunner = {
      run: vi.fn(() => new Promise<{ exitCode: number; stdout: string; stderr: string }>(resolve => {
        finish = () => resolve({ exitCode: 0, stdout: 'late result', stderr: '' });
      })),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta', driver, runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(), modelId: 'test-model',
      attemptsRoot: '/runtime/attempts', processRunner,
    });
    const pending = adapter.execute(executorInput('attempt-running'));
    await vi.waitFor(() => expect(processRunner.run).toHaveBeenCalled());
    adapter.abort('attempt-running');
    finish();
    expect(await pending).toMatchObject({ success: false, interrupted: true });
  });

  it('runs the selected Harness driver with an isolated attempt Home', async () => {
    const driver = harnessDriver('pi-cli');
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(async () => ({
        exitCode: 0,
        stdout: 'raw output\n',
        stderr: '',
      })),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta',
      driver,
      runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(),
      modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts',
      processRunner,
    });

    const result = await adapter.execute(executorInput('attempt-1'));

    expect(driver.materializeHome).toHaveBeenCalledWith({
      attemptId: 'attempt-1',
      revisionId: 'revision-10',
      agentClassId: 'quality-beta',
      bindingFingerprint: authorizedExecutorBindingFingerprint(authorizedBinding()),
      attemptsRoot: '/runtime/attempts',
      environment: {},
      evidenceToolsAvailable: true,
      providerRef: 'deepseek',
      modelId: 'deepseek-v4-pro',
    });
    expect(driver.buildLaunch).toHaveBeenCalledWith(expect.objectContaining({
      prompt: expect.stringContaining('Operative goal: Implement the selected slice'),
      cwd: '/workspace/attempt-1',
      runtimeHomePath: '/runtime/attempts/attempt-1/home',
      providerRef: 'deepseek',
      modelId: 'deepseek-v4-pro',
      executionTarget: 'host',
    }));
    expect(processRunner.run).toHaveBeenCalledWith(expect.objectContaining({
      attemptId: 'attempt-1',
      command: 'selected-driver-command',
      args: ['--execute'],
      cwd: '/workspace/attempt-1',
      environment: expect.objectContaining({
        DRIVER_HOME: 'materialized',
        DRIVER_LAUNCH: 'selected',
        METACLAW_EVIDENCE_MCP_URL: 'http://127.0.0.1:31000/mcp',
        METACLAW_EVIDENCE_JSON_URL: 'http://127.0.0.1:31000/evidence',
        METACLAW_EVIDENCE_TOKEN: 'evidence-token',
      }),
    }));
    expect(driver.parseResult).toHaveBeenCalledWith({
      exitCode: 0,
      stdout: 'raw output\n',
      stderr: '',
    });
    expect(result).toMatchObject({
      success: true,
      output: 'normalized output',
      exitCode: 0,
    });
  });

  it('keeps a shell-capable Harness launch for read-only Workspace attempts', async () => {
    const driver = harnessDriver('pi-cli');
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(async () => ({ exitCode: 0, stdout: 'checked\n', stderr: '' })),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta',
      driver,
      runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(),
      modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts',
      processRunner,
    });
    const input = executorInput('attempt-read-only');
    input.context.currentSubtask.deliveryKind = 'report';
    input.context.workspaceContext.accessMode = 'read';

    await adapter.execute(input);

    expect(driver.buildLaunch).toHaveBeenCalledWith(expect.objectContaining({
      workspaceAccess: 'read',
      responseOnly: false,
    }));
  });

  it('fails closed before materializing a Home when attempt execution input is missing', async () => {
    const driver = harnessDriver('codex-cli');
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta',
      driver,
      runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(),
      modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts',
      processRunner,
    });
    const input = executorInput('attempt-1');
    delete input.executionBinding;

    const result = await adapter.execute(input);

    expect(result).toMatchObject({
      success: false,
      output: '',
      error: 'execution binding is required',
      failure: {
        kind: 'configuration',
        scope: 'agent_class',
        code: 'execution_binding_missing',
      },
    });
    expect(driver.materializeHome).not.toHaveBeenCalled();
    expect(processRunner.run).not.toHaveBeenCalled();
  });

  it('runs response-only correction in an isolated no-workspace process', async () => {
    const driver = harnessDriver('pi-cli', {
      success: true,
      output: 'normalized output',
    }, true);
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(async () => ({
        exitCode: 0,
        stdout: 'raw metadata\n',
        stderr: '',
      })),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta',
      driver,
      runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(),
      modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts',
      processRunner,
    });

    const result = await adapter.executeResponseOnly?.({
      attemptId: 'attempt-correction',
      prompt: 'return completion metadata only',
      maxBytes: 1024,
    });

    expect(adapter.executeResponseOnly).toBeDefined();
    expect(driver.materializeHome).toHaveBeenCalledWith({
      attemptId: 'attempt-correction',
      revisionId: 'revision-10',
      agentClassId: 'quality-beta',
      bindingFingerprint: authorizedExecutorBindingFingerprint(authorizedBinding()),
      attemptsRoot: '/runtime/attempts',
      environment: {},
      providerRef: 'deepseek',
      modelId: 'deepseek-v4-pro',
    });
    expect(driver.buildLaunch).toHaveBeenCalledWith(expect.objectContaining({
      prompt: 'return completion metadata only',
      cwd: '/runtime/attempts/attempt-correction/home',
      runtimeHomePath: '/runtime/attempts/attempt-correction/home',
      providerRef: 'deepseek',
      modelId: 'deepseek-v4-pro',
      responseOnly: true,
      executionTarget: 'host',
    }));
    expect(processRunner.run).toHaveBeenCalledWith(expect.objectContaining({
      attemptId: 'attempt-correction',
      cwd: '/runtime/attempts/attempt-correction/home',
      environment: {
        DRIVER_HOME: 'materialized',
        DRIVER_LAUNCH: 'selected',
      },
    }));
    expect(result).toMatchObject({
      success: true,
      output: 'normalized output',
    });
  });

  it('normalizes child-process failures through the selected driver and delegates abort', async () => {
    const driver = harnessDriver('custom-driver', {
      success: false,
      output: '',
      error: 'normalized failure',
    });
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(async () => ({
        exitCode: 23,
        stdout: 'partial',
        stderr: 'raw failure',
      })),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta',
      driver,
      runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(),
      modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts',
      processRunner,
    });

    const result = await adapter.execute(executorInput('attempt-23'));
    adapter.abort('attempt-23');

    expect(driver.parseResult).toHaveBeenCalledWith({
      exitCode: 23,
      stdout: 'partial',
      stderr: 'raw failure',
    });
    expect(result).toMatchObject({
      success: false,
      output: '',
      error: 'normalized failure',
      exitCode: 23,
    });
    expect(processRunner.abort).toHaveBeenCalledWith('attempt-23');
  });

  it('forwards only driver-parsed structured progress from child output', async () => {
    const driver = harnessDriver('pi-cli');
    driver.parseProgressLine = vi.fn(input => input.line.includes('tool_execution_start')
      ? { kind: 'skill', text: 'Executor started tool: web_search' }
      : null);
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(async input => {
        input.onLine?.('{"type":"message_update","secret":"hidden"}', 'stdout');
        input.onLine?.('{"type":"tool_execution_start"}', 'stdout');
        return { exitCode: 0, stdout: 'raw output\n', stderr: '' };
      }),
      abort: vi.fn(),
    };
    const progress = vi.fn();
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta',
      driver,
      runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(),
      modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts',
      processRunner,
    });
    const input = executorInput('attempt-progress');
    input.onProgress = progress;

    await adapter.execute(input);

    expect(progress).toHaveBeenCalledTimes(1);
    expect(progress).toHaveBeenCalledWith({
      kind: 'skill',
      text: 'Executor started tool: web_search',
    });
  });

  it('reports tool-call stalls and stops the Attempt when the same call keeps stalling', async () => {
    const driver = harnessDriver('pi-cli', { success: false, output: '', error: 'process exited with code null' });
    const stallFact = (index: number) => ({
      event: 'interrupted' as const,
      toolCallId: `call_${index}`,
      toolName: 'bash',
      command: 'python3 links.py https://cloud.tencent.com/document/product/1759',
      stalledMs: 300_000,
      processGroup: 800 + index,
      at: '2026-11-02T02:00:00.000Z',
    });
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(async input => {
        for (let index = 1; index <= TOOL_STALL_FUSE_COUNT; index += 1) input.onToolStall?.(stallFact(index));
        return { exitCode: null, stdout: '', stderr: '' };
      }),
      abort: vi.fn(),
    };
    const progress = vi.fn();
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta', driver, runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(), modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts', processRunner,
    });
    const input = executorInput('attempt-stall-fuse');
    input.onProgress = progress;

    const result = await adapter.execute(input);

    // Every stall is an attributable progress fact, not a health heartbeat.
    expect(progress).toHaveBeenCalledTimes(TOOL_STALL_FUSE_COUNT);
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'status',
      text: expect.stringContaining('cloud.tencent.com'),
    }));
    expect(progress.mock.calls[0]![0]).not.toHaveProperty('operationHealth');
    // The Attempt stops on the fuse instead of looping, and names the cause.
    expect(processRunner.abort).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ success: false });
    expect(result.error).toContain('执行失败');
    expect(result.error).toContain(`已中断 ${TOOL_STALL_FUSE_COUNT} 次`);
    expect(result.error).toContain('请重新执行任务');
    expect(result.diagnostics?.toolStalls).toHaveLength(TOOL_STALL_FUSE_COUNT);
  });

  it('stops immediately when a stalled call has no provable process group', async () => {
    const driver = harnessDriver('pi-cli', { success: false, output: '', error: 'process exited with code null' });
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(async input => {
        input.onToolStall?.({
          event: 'stalled', toolCallId: 'call_1', toolName: 'bash', command: 'sleep 900',
          stalledMs: 300_000, skipReason: '未找到属于该工具调用的进程组',
          at: '2026-11-02T02:00:00.000Z',
        });
        return { exitCode: null, stdout: '', stderr: '' };
      }),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta', driver, runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(), modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts', processRunner,
    });

    const result = await adapter.execute(executorInput('attempt-stall-unattributable'));

    // Waiting longer would hang silently, so the Attempt ends with the reason.
    expect(processRunner.abort).toHaveBeenCalledWith('attempt-stall-unattributable');
    expect(result.error).toContain('无法确认其进程归属');
    expect(result.error).toContain('请重新执行任务');
  });

  it('leaves a single interrupted stall to the guard and keeps the Attempt running', async () => {
    const driver = harnessDriver('pi-cli');
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(async input => {
        input.onToolStall?.({
          event: 'interrupted', toolCallId: 'call_1', toolName: 'bash',
          command: 'curl https://example.com', stalledMs: 300_000, processGroup: 801,
          at: '2026-11-02T02:00:00.000Z',
        });
        return { exitCode: 0, stdout: 'raw output\n', stderr: '' };
      }),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta', driver, runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(), modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts', processRunner,
    });

    const result = await adapter.execute(executorInput('attempt-stall-recovered'));

    expect(processRunner.abort).not.toHaveBeenCalled();
    expect(result).toMatchObject({ success: true });
  });

  it('returns a separately streamed final answer when bounded stdout no longer contains it', async () => {
    const driver = harnessDriver('pi-cli') as HarnessDriver & {
      parseResultLine?(input: HarnessProgressLineInput): string | null;
    };
    driver.parseResultLine = vi.fn(input => (
      input.line.includes('"message_end"') ? 'Complete final answer' : null
    ));
    driver.parseResult = vi.fn((input: HarnessResultInput & { streamedOutput?: string | null }) => ({
      success: true,
      output: input.streamedOutput ?? 'truncated diagnostic tail',
    }));
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(async input => {
        input.onLine?.('{"type":"message_end","message":{"role":"assistant"}}', 'stdout');
        return { exitCode: 0, stdout: 'truncated diagnostic tail', stderr: '' };
      }),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta',
      driver,
      runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(),
      modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts',
      processRunner,
    });

    const result = await adapter.execute(executorInput('attempt-streamed-final'));

    expect(result).toMatchObject({
      success: true,
      output: 'Complete final answer',
    });
  });

  it('never certifies an open provisional assistant stream as successful', async () => {
    const driver = harnessDriver('pi-cli');
    driver.createResultStreamTracker = () => ({
      observe: vi.fn(),
      snapshot: () => ({
        output: 'Interrupted report body',
        provisional: true,
        diagnostics: {
          lastEventKind: 'message_update:text_delta',
          turnIndex: 3,
          assistantStreamOpen: true,
          safeTextBytes: 23,
        },
      }),
    });
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(async input => {
        input.onLine?.('{"type":"message_update"}', 'stdout');
        return { exitCode: 0, stdout: '', stderr: '' };
      }),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta',
      driver,
      runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(),
      modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts',
      processRunner,
    });

    const result = await adapter.execute(executorInput('attempt-open-stream'));

    expect(result).toMatchObject({
      success: false,
      output: 'Interrupted report body',
      error: 'Harness adapter assistant response stream ended before completion',
      failure: {
        kind: 'adapter',
        code: 'executor_adapter_failed',
      },
      diagnostics: { provisionalOutput: true },
    });
  });

  it('passes the configured idle watchdog to the local process runner', async () => {
    const driver = harnessDriver('codex-cli');
    const processRunner: LocalCliChildProcessRunner = {
      run: vi.fn(async () => ({
        exitCode: 0,
        stdout: 'raw output\n',
        stderr: '',
      })),
      abort: vi.fn(),
    };
    const adapter = new LocalCliExecutorAdapter({
      agentClassId: 'quality-beta',
      driver,
      runtimeBinding: runtimeBinding(),
      authorizedBinding: authorizedBinding(),
      modelId: 'deepseek-v4-pro',
      attemptsRoot: '/runtime/attempts',
      idleTimeoutMs: 123_000,
      processRunner,
    });

    await adapter.execute(executorInput('attempt-watchdog'));

    expect(processRunner.run).toHaveBeenCalledWith(expect.objectContaining({
      attemptId: 'attempt-watchdog',
      idleTimeoutMs: 123_000,
    }));
  });

  it('does not inherit host Agent homes into a local CLI process', async () => {
    const spawnProcess = vi.fn((_command, _args, options) => {
      expect(options.env).not.toHaveProperty('HOME');
      expect(options.env).not.toHaveProperty('CODEX_HOME');
      expect(options.env).not.toHaveProperty('PI_CODING_AGENT_DIR');
      expect(options.env).not.toHaveProperty('OPENAI_API_KEY');
      expect(options.env).toMatchObject({
        PATH: '/usr/bin',
        DRIVER_HOME: '/runtime/attempts/attempt-1/home',
      });
      return completedChildProcess();
    });
    const runner = new SpawnLocalCliChildProcessRunner({ processGroupExists: () => false,
      spawnProcess,
      hostEnvironment: {
        PATH: '/usr/bin',
        HOME: '/Users/host',
        CODEX_HOME: '/Users/host/.codex',
        PI_CODING_AGENT_DIR: '/Users/host/.pi/agent',
        OPENAI_API_KEY: 'host-secret',
      },
    });

    await runner.run({
      attemptId: 'attempt-1',
      command: 'selected-driver-command',
      args: [],
      cwd: '/workspace/attempt-1',
      environment: {
        DRIVER_HOME: '/runtime/attempts/attempt-1/home',
      },
    });
    expect(spawnProcess).toHaveBeenCalledTimes(1);
  });

  it('retains final stdout events when a JSON stream exceeds the capture limit', async () => {
    const finalEvent = `${JSON.stringify({
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'Final answer' }],
      },
    })}\n`;
    const spawnProcess = vi.fn(() => streamingChildProcess([
      'x'.repeat(16 * 1024 * 1024),
      finalEvent,
    ]));
    const runner = new SpawnLocalCliChildProcessRunner({ processGroupExists: () => false, spawnProcess });

    const result = await runner.run({
      attemptId: 'attempt-large-json-stream',
      command: 'pi',
      args: [],
      cwd: '/workspace/attempt-large-json-stream',
      environment: {},
    });

    expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(16 * 1024 * 1024);
    expect(result.stdout.endsWith(finalEvent)).toBe(true);
  });

  it('streams the complete raw child output independently from the bounded diagnostic tail', async () => {
    const prefix = 'x'.repeat(16 * 1024 * 1024);
    const finalEvent = '{"type":"message_end","message":{"role":"assistant"}}\n';
    const spawnProcess = vi.fn(() => streamingChildProcess([prefix, finalEvent]));
    const runner = new SpawnLocalCliChildProcessRunner({ processGroupExists: () => false, spawnProcess });
    const rawChunks: string[] = [];

    const result = await runner.run({
      attemptId: 'attempt-complete-raw-stream',
      command: 'pi',
      args: [],
      cwd: '/workspace/attempt-complete-raw-stream',
      environment: {},
      onRawChunk: chunk => rawChunks.push(Buffer.from(chunk).toString('utf8')),
    });

    expect(rawChunks.join('')).toBe(`${prefix}${finalEvent}`);
    expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(16 * 1024 * 1024);
  });

  it('escalates repeated aborts without resetting the deadline and waits for confirmed exit', async () => {
    vi.useFakeTimers();
    try {
      const child = controllableChildProcess();
      const signalProcess = vi.fn();
      const runner = new SpawnLocalCliChildProcessRunner({ processGroupExists: () => false,
        spawnProcess: () => child, signalProcess, terminationGraceMs: 100,
      });
      const pending = runner.run({
        attemptId: 'attempt-abort', command: 'codex', args: [],
        cwd: '/workspace', environment: {}, idleTimeoutMs: 50,
      });
      const settled = vi.fn();
      void pending.then(settled);
      runner.abort('attempt-abort');
      await vi.advanceTimersByTimeAsync(60);
      runner.abort('attempt-abort');
      child.emitStdout('still active\n');
      await vi.advanceTimersByTimeAsync(40);
      expect(signalProcess.mock.calls).toEqual([[-123, 'SIGTERM'], [-123, 'SIGKILL']]);
      expect(settled).not.toHaveBeenCalled();
      child.emitExit(null);
      expect(await pending).toMatchObject({
        diagnostics: { terminationSource: 'abort', sigkillSentAt: expect.any(String) },
      });
      await vi.advanceTimersByTimeAsync(1000);
      expect(signalProcess).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('observes prolonged silence without killing a process that may be doing legitimate work', async () => {
    vi.useFakeTimers();
    try {
      const child = controllableChildProcess();
      const signalProcess = vi.fn();
      const onHealth = vi.fn();
      const runner = new SpawnLocalCliChildProcessRunner({ processGroupExists: () => false, spawnProcess: () => child, signalProcess,
        probeOperation: async () => ({ state: 'unknown', evidence: 'Process exists' }) });
      const pending = runner.run({ attemptId: 'silent', command: 'pi', args: [], cwd: '/workspace', environment: {}, idleTimeoutMs: 300, onHealth });
      await vi.advanceTimersByTimeAsync(1800);
      expect(onHealth).toHaveBeenCalledWith(expect.objectContaining({ state: 'unknown' }));
      expect(signalProcess).not.toHaveBeenCalled();
      child.emitExit(0);
      await expect(pending).resolves.toMatchObject({ exitCode: 0, diagnostics: { terminationSource: 'process_exit' } });
    } finally { vi.useRealTimers(); }
  });

  it('surfaces the Harness guard stall facts recorded beside the attempt Home', async () => {
    vi.useFakeTimers();
    const home = await mkdtemp(join(tmpdir(), 'stall-facts-'));
    try {
      const child = controllableChildProcess();
      const factsPath = join(home, '.metaclaw-tool-stall.jsonl');
      const fact = {
        event: 'interrupted', toolCallId: 'call_1', toolName: 'bash',
        command: 'python3 links.py https://cloud.tencent.com/document/product/1759',
        stalledMs: 300_000, processGroup: 801, at: '2026-11-02T02:00:00.000Z',
      };
      const onToolStall = vi.fn();
      const runner = new SpawnLocalCliChildProcessRunner({
        processGroupExists: () => false, spawnProcess: () => child, signalProcess: vi.fn(),
      });
      const pending = runner.run({
        attemptId: 'stall-facts', command: 'pi', args: [], cwd: '/workspace',
        environment: { METACLAW_TOOL_STALL_FACTS: factsPath }, onToolStall,
      });
      await writeFile(factsPath, `${JSON.stringify(fact)}\n`);
      await vi.advanceTimersByTimeAsync(1_500);
      expect(onToolStall).toHaveBeenCalledWith(fact);
      // A partially written trailing line is not a fact yet.
      await writeFile(factsPath, '{"event":"interrup', { flag: 'a' });
      await vi.advanceTimersByTimeAsync(1_500);
      expect(onToolStall).toHaveBeenCalledTimes(1);
      child.emitExit(0);
      await pending;
    } finally {
      vi.useRealTimers();
      await rm(home, { recursive: true, force: true });
    }
  });

  it('renews the idle timeout when stdout or stderr remains active', async () => {
    vi.useFakeTimers();
    try {
      const child = controllableChildProcess();
      const signalProcess = vi.fn((_pid: number, signal: NodeJS.Signals) => {
        if (signal === 'SIGTERM') queueMicrotask(() => child.emitExit(null));
      });
      const runner = new SpawnLocalCliChildProcessRunner({ processGroupExists: () => false, spawnProcess: () => child, signalProcess });

      const resultPromise = runner.run({
        attemptId: 'attempt-active-output',
        command: 'codex',
        args: [],
        cwd: '/workspace/attempt-active-output',
        environment: {},
        idleTimeoutMs: 300,
      });
      await vi.advanceTimersByTimeAsync(250);
      child.emitStdout('still active\n');
      await vi.advanceTimersByTimeAsync(250);
      expect(signalProcess).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(50);
      child.emitExit(0);
      await resultPromise;
      expect(signalProcess).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not expire the idle watchdog while a Harness operation is active', async () => {
    vi.useFakeTimers();
    try {
      const child = controllableChildProcess();
      const signalProcess = vi.fn((_pid: number, signal: NodeJS.Signals) => {
        if (signal === 'SIGTERM') queueMicrotask(() => child.emitExit(null));
      });
      const runner = new SpawnLocalCliChildProcessRunner({ processGroupExists: () => false, spawnProcess: () => child, signalProcess });

      const resultPromise = runner.run({
        attemptId: 'attempt-active-operation',
        command: 'pi',
        args: [],
        cwd: '/workspace/attempt-active-operation',
        environment: {},
        idleTimeoutMs: 300,
        onLine: line => line === 'operation-started'
          ? { type: 'operation_started', operationId: 'pi-tool:tool_1' }
          : line === 'operation-finished'
            ? { type: 'operation_finished', operationId: 'pi-tool:tool_1' }
            : undefined,
      });
      child.emitStdout('operation-started\n');
      await vi.advanceTimersByTimeAsync(1_000);

      expect(signalProcess).not.toHaveBeenCalled();

      child.emitStdout('operation-finished\n');
      await vi.advanceTimersByTimeAsync(299);
      expect(signalProcess).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      child.emitExit(0);
      await resultPromise;
      expect(signalProcess).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

function completedChildProcess() {
  const listeners = new Map<string, (...args: any[]) => void>();
  const stream = { on: vi.fn() };
  const child = {
    pid: 123,
    stdout: stream,
    stderr: stream,
    once: vi.fn((event: string, listener: (...args: any[]) => void) => {
      listeners.set(event, listener);
      if (event === 'exit') queueMicrotask(() => listener(0));
      return child;
    }),
    kill: vi.fn(),
  };
  return child;
}

function streamingChildProcess(stdoutChunks: string[]) {
  let stdoutListener: ((chunk: string) => void) | null = null;
  const child = {
    pid: 123,
    stdout: {
      on: vi.fn((event: string, listener: (chunk: string) => void) => {
        if (event === 'data') stdoutListener = listener;
      }),
    },
    stderr: { on: vi.fn() },
    once: vi.fn((event: string, listener: (...args: any[]) => void) => {
      if (event === 'exit') {
        queueMicrotask(() => {
          for (const chunk of stdoutChunks) stdoutListener?.(chunk);
          listener(0);
        });
      }
      return child;
    }),
    kill: vi.fn(),
  };
  return child;
}

function controllableChildProcess() {
  let stdoutListener: ((chunk: string) => void) | null = null;
  let exitListener: ((code: number | null) => void) | null = null;
  const child = {
    pid: 123,
    stdout: {
      on: vi.fn((event: string, listener: (chunk: string) => void) => {
        if (event === 'data') stdoutListener = listener;
      }),
    },
    stderr: { on: vi.fn() },
    once: vi.fn((event: string, listener: (...args: any[]) => void) => {
      if (event === 'exit') exitListener = listener;
      return child;
    }),
    kill: vi.fn(),
    emitStdout(chunk: string) {
      stdoutListener?.(chunk);
    },
    emitExit(code: number | null) {
      exitListener?.(code);
    },
  };
  return child;
}

function runtimeBinding(): RuntimePrivateConfigurationBinding {
  return {
    revisionId: 'revision-10',
    bindingFingerprint: authorizedExecutorBindingFingerprint(authorizedBinding()),
  };
}

function authorizedBinding(): AuthorizedExecutorBinding {
  return {
    agentClassRef: 'quality-beta',
    harnessRef: 'pi-cli',
    providerRef: 'deepseek',
    modelRef: 'deepseek-deepseek-v4-pro',
    permissionProfileRef: 'public-web-research',
    configurationRevision: 'revision-10',
  };
}

function harnessDriver(
  id: string,
  parsedResult: ReturnType<HarnessDriver['parseResult']> = {
    success: true,
    output: 'normalized output',
  },
  supportsResponseOnly = false,
): HarnessDriver {
  return {
    id,
    ...(supportsResponseOnly ? { supportsResponseOnly: true } : {}),
    probe: vi.fn(async () => ({ available: true })),
    materializeHome: vi.fn(async input => ({
      homePath: `${input.attemptsRoot}/${input.attemptId}/home`,
      environment: { DRIVER_HOME: 'materialized' },
    })),
    buildLaunch: vi.fn(input => ({
      command: 'selected-driver-command',
      args: ['--execute'],
      cwd: input.cwd,
      environment: { DRIVER_LAUNCH: 'selected' },
    })),
    parseResult: vi.fn(() => parsedResult),
  };
}

function executorInput(attemptId: string): ExecutorInput {
  const workspacePath = `/workspace/${attemptId}`;
  return {
    context: {
      taskBackground: {
        id: 'task-1',
        title: 'Server upgrade',
        goal: 'Complete Task 10',
        instruction: 'background_only',
      },
      currentSubtask: {
        id: 'subtask-1',
        title: 'Local CLI adapter',
        goal: 'Implement the selected slice',
        deliveryKind: 'edit',
        requiredCapabilities: [],
        acceptance: [],
      },
      incomingHandoffs: [],
      outgoingHandoffRequirements: [],
      selectedEvidence: [],
      outOfScopeSiblings: [],
      workspaceContext: {
        allowFilesystem: true,
        workingDirectory: workspacePath,
        targetPaths: [workspacePath],
      },
      identity: {
        executionId: 'execution-1',
        taskId: 'task-1',
        subtaskId: 'subtask-1',
        attemptId,
        workUnitId: 'work-unit-1',
      },
      completionContract: {
        marker: COMPLETION_MARKER_V3,
        schemaVersion: 3,
      },
      evidenceTools: {
        availability: 'available',
        reason: 'unit test',
        binding: {
          mcpUrl: 'http://127.0.0.1:31000/mcp',
          jsonUrl: 'http://127.0.0.1:31000/evidence',
          bearerToken: 'evidence-token',
        },
      },
    },
    executionBinding: {
      attemptId,
      taskId: 'task-1',
      generationId: 'generation-1',
      subtaskId: 'subtask-1',
      workUnitId: 'work-unit-1',
      leaseToken: 'lease-1',
      idempotencyKey: 'dispatch-1',
      workspacePath,
      workspaceId: 'workspace-1',
      sourcePath: '/source',
      inputsPath: '/inputs',
      handoffsPath: '/handoffs',
      gitMetadataPath: null,
      controlNetwork: 'metaclaw-control',
      capabilityBinding: null,
    },
  };
}
