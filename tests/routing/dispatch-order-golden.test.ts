import { describe, expect, it } from 'vitest';
import type { KernelConfigurationView } from '../../src/configuration/types.js';
import type { WorkGraphSubtask } from '../../src/work-graph/types.js';
import { applyPreferredAgentClassOrder, planSubtaskCandidateGroups } from '../../src/routing/plan-routing-candidates.js';

/**
 * 派发顺序金样本。
 *
 * 这三个角色与三道题镜像本地实例的真实语义（2026-12-23 配置）。它们锁死
 * 「按职能与技能派发」的可观察行为：改排序函数、改目录投影或改角色配置后，
 * 跑一遍就知道派发顺序有没有漂移。改配置是有意行为时，同步更新这里的期望。
 *
 * 需要真机端到端验证时（含决策模型），另跑脚本向运行中的 Server 提三道题，
 * 并核对 route_decisions 与 attempt 回执 —— 本文件只锁确定性排序。
 */

const KB_EXECUTOR = 'executor-kb';
const GENERAL_EXECUTOR = 'executor-general';
const RESEARCH_EXECUTOR = 'executor-research';

/** 三个角色的职能语义，镜像本地实例的 primaryUseCases / avoidUseCases / skills。 */
function roleConfiguration(): KernelConfigurationView {
  const executor = (overrides: Record<string, unknown>) => ({
    kind: 'executor' as const,
    harnessRef: 'pi',
    driverId: 'pi-cli' as const,
    transport: 'local-cli' as const,
    modelPolicy: { mode: 'fixed' as const, modelRef: 'model-a' },
    permissionProfileRef: 'workspace',
    routingCapabilities: ['current-web-research', 'document-processing', 'workspace-engineering'],
    enabled: true,
    supportsProbe: true,
    supportsAbort: true,
    supportsContinuation: true,
    ...overrides,
  });
  return {
    revisionId: 'revision-golden',
    contentHash: 'sha256:golden',
    agentClasses: {
      [KB_EXECUTOR]: executor({
        skills: [{ name: 'zhixiang-knowledge', description: '企业知识库检索与原文引用' }],
        primaryUseCases: [
          '企业知识库原文引用与摘录',
          '公司内部制度与规章条款查询',
          '内部产品资料与业务规范问答',
          '考勤请假与假期制度查询',
          '报销福利与内部行政流程查询',
        ],
        avoidUseCases: ['公共网络调研与来源核验', '通用文案撰写与代码实现'],
      }),
      [GENERAL_EXECUTOR]: executor({
        skills: [],
        primaryUseCases: [
          '会议通知与文案撰写',
          '日常问答与信息整理',
          '文本创作、总结与改写',
          '工作区文件处理与日常事务',
        ],
        avoidUseCases: ['需要来源支撑的公开网络调研与事实核验', '公司内部制度与规章条款查询'],
      }),
      [RESEARCH_EXECUTOR]: executor({
        skills: [],
        primaryUseCases: [
          '公开网络调研与来源核验',
          '行情与市场数据研究',
          '产品比较与竞品分析',
          '调研报告与结论撰写',
        ],
        avoidUseCases: ['公司内部制度与规章条款查询', '通用文案撰写与日常事务处理'],
      }),
    },
    models: {
      'model-a': {
        providerRef: 'provider-a',
        modelId: 'test-model',
        capabilities: ['coding', 'tools'],
        reasoning: 'medium',
        enabled: true,
      },
    },
    providers: { 'provider-a': { enabled: true } },
    permissionProfiles: {
      workspace: { profileId: 'workspace-engineering', version: 1, parameters: {} },
    },
    runtimePolicy: {},
  } as unknown as KernelConfigurationView;
}

function subtask(overrides: Partial<WorkGraphSubtask>): WorkGraphSubtask {
  return {
    id: 'subtask-1',
    title: '',
    goal: '',
    dependencies: [],
    contextRefs: [],
    requiredCapabilities: ['document-processing'],
    executorBindings: [],
    deliveryKind: 'report',
    acceptance: [],
    riskLevel: 'low',
    ...overrides,
  } as WorkGraphSubtask;
}

/** 三道标准题（真题目标文本），用于锁死派发顺序。 */
const GOLDEN_CASES = {
  /** 内部制度题：技能硬过滤后只剩知识库 Executor。 */
  internalPolicy: subtask({
    title: '检索公司年假制度（天数与申请流程）',
    goal: '从企业知识库（知享）检索公司年假相关政策，包括：1) 年假天数规定 2) 年假申请流程、审批规则和注意事项。返回命中原文段落并标注来源文档。',
    requiredCapabilities: ['document-processing'],
    requiredSkills: ['zhixiang-knowledge'],
  }),
  /** 公网调研题：只有分析师自述「做公开网络调研」。 */
  publicResearch: subtask({
    title: '查询上海黄金交易所当前黄金价格',
    goal: '通过网络搜索获取上海黄金交易所（SGE）当前黄金价格数据，包括Au99.99等合约的最新价格（元/克），标注数据来源和更新时间。',
    requiredCapabilities: ['current-web-research'],
  }),
  /** 通用写作题：只有助理自述「文案撰写」。 */
  writing: subtask({
    title: '撰写会议通知',
    goal: '撰写约80字的会议通知，内容包含：周三上午十点、项目例会、参会对象、地点及准备要求',
    requiredCapabilities: ['workspace-engineering'],
  }),
};

const ROLE_NAMES: Record<string, string> = {
  [KB_EXECUTOR]: '知享助理',
  [GENERAL_EXECUTOR]: '助理',
  [RESEARCH_EXECUTOR]: '分析师',
};

describe('dispatch order golden sample', () => {
  const configuration = roleConfiguration();
  const orderOf = (subtask: WorkGraphSubtask) => planSubtaskCandidateGroups({ configuration, subtask })
    .map(group => ROLE_NAMES[group.agentClassRef] ?? group.agentClassRef);

  it('routes the internal-policy question to the knowledge-base Executor only', () => {
    // 技能硬过滤：不携带 zhixiang-knowledge 的角色不进候选。
    expect(orderOf(GOLDEN_CASES.internalPolicy)).toEqual(['知享助理']);
  });

  it('leads the public-research question with the Analyst', () => {
    // 兜底排序的第一位是职能匹配的角色；决策模型正常时也应在同源事实上得出一致结论。
    expect(orderOf(GOLDEN_CASES.publicResearch)[0]).toBe('分析师');
  });

  it('leads the writing question with the general Assistant', () => {
    expect(orderOf(GOLDEN_CASES.writing)[0]).toBe('助理');
  });

  it('lets a declared Planner preference override the ranked order', () => {
    // 偏好声明在准入期应用（applyPreferredAgentClassOrder）：只改顺序、不改
    // 资格 —— 技能过滤仍然生效，声明外的候选按原排序拼在尾部。
    const subtask = { ...GOLDEN_CASES.writing, preferredAgentClassRefs: [RESEARCH_EXECUTOR, GENERAL_EXECUTOR] };
    const groups = planSubtaskCandidateGroups({ configuration, subtask });
    const declared = applyPreferredAgentClassOrder(groups, subtask.preferredAgentClassRefs)
      .map(group => ROLE_NAMES[group.agentClassRef] ?? group.agentClassRef);
    expect(declared[0]).toBe('分析师');
    expect(declared).toContain('助理');
  });

  it('demotes the role that declared public-web research a hand-off', () => {
    const order = orderOf(GOLDEN_CASES.publicResearch);
    // 知享助理自述「公共网络调研与来源核验」为交接项：它仍可作为兜底，
    // 但不能排在自述做这件事的角色前面。
    expect(order[0]).toBe('分析师');
    expect(order.indexOf('知享助理')).toBeGreaterThan(0);
  });
});
