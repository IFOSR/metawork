import { describe, expect, it, vi } from 'vitest';
import { SpanRouterModel } from '../../src/routing/span-router-model.js';
import type { RouteRequest } from '../../src/routing/router.js';
import type { SpanRoutingEvaluator } from '../../src/routing/span-routing-types.js';

const request: RouteRequest = {
  taskId: 'task-1',
  generationId: 'generation-1',
  subtaskId: 'subtask-1',
  graphRevision: 2,
  attemptOrdinal: 1,
  goal: 'produce the requested report',
  acceptance: ['report exists'],
  configurationRevision: 'config-1',
  candidates: [
    { agentClassRef: 'executor-a', providerRef: 'provider-a', modelRef: 'model-a', permissionProfileRef: 'profile-a' },
    { agentClassRef: 'executor-b', providerRef: 'provider-b', modelRef: 'model-b', permissionProfileRef: 'profile-b' },
  ],
  excluded: [],
  modelCatalog: [
    { providerRef: 'provider-a', modelRef: 'model-a', modelId: 'model-a' },
    { providerRef: 'provider-b', modelRef: 'model-b', modelId: 'model-b' },
  ],
};

describe('SpanRouterModel', () => {
  it('tells the decision model which skills each candidate carries', async () => {
    const evaluate = vi.fn<SpanRoutingEvaluator['evaluate']>(async input => ({
      subtasks: [{
        subtaskId: input.requests[0]!.subtaskId,
        candidateSetFingerprint: input.requests[0]!.candidateSetFingerprint,
        status: 'advised',
        resolvedModel: 'jev-v1',
        candidates: [
          { candidateId: 'c000', agentClassRef: 'executor-a', providerRef: 'provider-a', modelRef: 'model-a', probability: 0.9 },
          { candidateId: 'c001', agentClassRef: 'executor-b', providerRef: 'provider-b', modelRef: 'model-b', probability: 0.1 },
        ],
      }],
    }));
    const model = new SpanRouterModel({ evaluator: { evaluate } });

    await model.decide({
      ...request,
      candidates: [
        { ...request.candidates[0]!, skills: [{ name: 'zhixiang-knowledge', description: '企业知识库检索' }], responsibility: '检索企业知识库' },
        request.candidates[1]!,
      ],
    }, new AbortController().signal);

    const sent = evaluate.mock.calls[0]![0];
    const state = sent.requests[0]!.request.state as {
      candidates: Record<string, { skills?: { name: string; description: string }[]; responsibility?: string }>;
    };
    expect(state.candidates['c000']!.skills).toEqual([{ name: 'zhixiang-knowledge', description: '企业知识库检索' }]);
    expect(state.candidates['c000']!.responsibility).toBe('检索企业知识库');
    // The criteria text is what the model reads; it must name the skill.
    const criteria = (sent.requests[0]!.request.questions as {
      candidates: { criteria: Record<string, string> };
    }).candidates.criteria;
    expect(criteria['c000']).toContain('zhixiang-knowledge');
  });

  it('selects the exact binding with the highest advised probability', async () => {
    const evaluate = vi.fn<SpanRoutingEvaluator['evaluate']>(async input => ({
      subtasks: [{
        subtaskId: input.requests[0]!.subtaskId,
        candidateSetFingerprint: input.requests[0]!.candidateSetFingerprint,
        status: 'advised',
        resolvedModel: 'jev-v1',
        candidates: [
          { candidateId: 'c000', agentClassRef: 'executor-a', providerRef: 'provider-a', modelRef: 'model-a', probability: 0.2 },
          { candidateId: 'c001', agentClassRef: 'executor-b', providerRef: 'provider-b', modelRef: 'model-b', probability: 0.8 },
        ],
      }],
    }));
    const model = new SpanRouterModel({ evaluator: { evaluate } });

    await expect(model.decide(request, new AbortController().signal)).resolves.toMatchObject({
      selectedAgentClassRef: 'executor-b',
      selectedProviderRef: 'provider-b',
      selectedModelRef: 'model-b',
    });
    expect(evaluate).toHaveBeenCalledWith(expect.objectContaining({
      configurationRevision: 'config-1',
      requests: [expect.objectContaining({
        subtaskId: 'subtask-1',
        request: expect.objectContaining({
          candidates: expect.arrayContaining([
            expect.objectContaining({ agentClassRef: 'executor-a' }),
            expect.objectContaining({ agentClassRef: 'executor-b' }),
          ]),
        }),
      })],
    }));
  });

  it('returns no-candidate when the evaluator cannot advise', async () => {
    const model = new SpanRouterModel({
      evaluator: {
        evaluate: async input => ({
          subtasks: [{
            subtaskId: input.requests[0]!.subtaskId,
            candidateSetFingerprint: input.requests[0]!.candidateSetFingerprint,
            status: 'fallback',
            reason: 'span_timeout',
          }],
        }),
      },
    });

    await expect(model.decide(request, new AbortController().signal)).resolves.toMatchObject({
      selectedAgentClassRef: null,
      rationale: expect.stringContaining('no route selected'),
    });
  });

  it('redacts task secrets before sending state to the decision model', async () => {
    let observedGoal = '';
    const model = new SpanRouterModel({
      evaluator: {
        evaluate: async input => {
          observedGoal = String((input.requests[0]!.request.state.subtask as { goal: string }).goal);
          return {
            subtasks: [{
              subtaskId: input.requests[0]!.subtaskId,
              candidateSetFingerprint: input.requests[0]!.candidateSetFingerprint,
              status: 'fallback',
              reason: 'span_http_error',
            }],
          };
        },
      },
    });
    await model.decide({ ...request, goal: 'use apiKey=secret-value to produce the report' }, new AbortController().signal);
    expect(observedGoal).toContain('apiKey=[REDACTED]');
    expect(observedGoal).not.toContain('secret-value');
  });
});

describe('SpanRouterModel candidate facts', () => {
  it('gives the decision model the Skills each candidate carries and the ones the subtask requires', async () => {
    const evaluate = vi.fn<SpanRoutingEvaluator['evaluate']>(async input => ({
      subtasks: [{
        subtaskId: input.requests[0]!.subtaskId,
        candidateSetFingerprint: input.requests[0]!.candidateSetFingerprint,
        status: 'advised',
        resolvedModel: 'jev-v1',
        candidates: [
          { candidateId: 'c000', agentClassRef: 'executor-a', providerRef: 'provider-a', modelRef: 'model-a', probability: 0.9 },
          { candidateId: 'c001', agentClassRef: 'executor-b', providerRef: 'provider-b', modelRef: 'model-b', probability: 0.1 },
        ],
      }],
    }));
    const model = new SpanRouterModel({ evaluator: { evaluate } });

    await model.decide({
      ...request,
      requiredSkills: ['zhixiang-knowledge'],
      candidates: [
        { ...request.candidates[0]!, skills: [{ name: 'zhixiang-knowledge', description: '企业知识库检索' }] },
        { ...request.candidates[1]!, skills: [] },
      ],
    }, new AbortController().signal);

    const state = evaluate.mock.calls[0]![0].requests[0]!.request.state as {
      subtask: { requiredSkills?: string[] };
      candidates: Record<string, { skills?: { name: string; description: string }[] }>;
    };
    expect(state.subtask.requiredSkills).toEqual(['zhixiang-knowledge']);
    expect(state.candidates['c000']!.skills).toEqual([{ name: 'zhixiang-knowledge', description: '企业知识库检索' }]);
    // A candidate without Skills stays visible as such instead of being
    // silently treated as equivalent to one that carries them.
    expect(state.candidates['c001']!.skills).toBeUndefined();
  });
});

describe('SpanRouterModel candidate facts', () => {
  it('gives the decision model the same use-case facts the dispatch ordering uses', async () => {
    const evaluate = vi.fn<SpanRoutingEvaluator['evaluate']>(async input => ({
      subtasks: [{
        subtaskId: input.requests[0]!.subtaskId,
        candidateSetFingerprint: input.requests[0]!.candidateSetFingerprint,
        status: 'advised',
        resolvedModel: 'jev-v1',
        candidates: [
          { candidateId: 'c000', agentClassRef: 'executor-a', providerRef: 'provider-a', modelRef: 'model-a', probability: 0.9 },
          { candidateId: 'c001', agentClassRef: 'executor-b', providerRef: 'provider-b', modelRef: 'model-b', probability: 0.1 },
        ],
      }],
    }));
    const model = new SpanRouterModel({ evaluator: { evaluate } });

    await model.decide({
      ...request,
      candidates: [
        {
          ...request.candidates[0]!,
          primaryUseCases: ['公开网络调研与来源核验'],
          avoidUseCases: ['公司内部制度与规章条款查询'],
        },
        request.candidates[1]!,
      ],
    }, new AbortController().signal);

    const sent = evaluate.mock.calls[0]![0];
    const state = sent.requests[0]!.request.state as {
      candidates: Record<string, { primaryUseCases?: string[]; avoidUseCases?: string[] }>;
    };
    // 决策模型与兜底排序必须读同一份角色事实，否则两条路径会选出不同角色。
    expect(state.candidates['c000']!.primaryUseCases).toEqual(['公开网络调研与来源核验']);
    expect(state.candidates['c000']!.avoidUseCases).toEqual(['公司内部制度与规章条款查询']);
    const criteria = (sent.requests[0]!.request.questions as {
      candidates: { criteria: Record<string, string> };
    }).candidates.criteria;
    expect(criteria['c000']).toContain('公开网络调研与来源核验');
    expect(criteria['c000']).toContain('公司内部制度与规章条款查询');
  });
});

describe('SpanRouterModel preference order', () => {
  it('tells the decision model that the candidate order is the Planner preference chain', async () => {
    const evaluate = vi.fn<SpanRoutingEvaluator['evaluate']>(async input => ({
      subtasks: [{
        subtaskId: input.requests[0]!.subtaskId,
        candidateSetFingerprint: input.requests[0]!.candidateSetFingerprint,
        status: 'advised',
        resolvedModel: 'jev-v1',
        candidates: [
          { candidateId: 'c000', agentClassRef: 'executor-a', providerRef: 'provider-a', modelRef: 'model-a', probability: 0.9 },
          { candidateId: 'c001', agentClassRef: 'executor-b', providerRef: 'provider-b', modelRef: 'model-b', probability: 0.1 },
        ],
      }],
    }));
    const model = new SpanRouterModel({ evaluator: { evaluate } });
    await model.decide(request, new AbortController().signal);

    const sent = evaluate.mock.calls[0]![0];
    const criteria = (sent.requests[0]!.request.questions as {
      candidates: { criteria: Record<string, string> };
    }).candidates.criteria;
    // 授权绑定顺序就是 Planner 的偏好链（准入期已按声明重排）：
    // 首位是首选，模型只在明显更优时才偏离。
    expect(criteria['c000']).toContain("The candidates are listed in the Planner's preference order");
  });
});
