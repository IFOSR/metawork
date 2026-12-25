import { describe, expect, it } from 'vitest';
import type { ConfigurationCatalogAgentClass } from '../../../src/routing/types.js';
import {
  renderRoutingBrief,
  ROUTING_BRIEF_TOTAL_BUDGET,
} from '../../../src/planning/manager-host/routing-brief.js';

function role(index: number): ConfigurationCatalogAgentClass {
  return {
    id: `executor-${index}`,
    responsibility: `负责第 ${index} 号角色的职责说明。`.repeat(20),
    routingCapabilities: ['current-web-research', 'document-processing'],
    primaryUseCases: ['公开网络调研与来源核验', '行情与市场数据研究'],
    avoidUseCases: ['公司内部制度与规章条款查询'],
    skills: [{ name: `skill-${index}`, description: '技能描述：负责取回权威原文。'.repeat(10) }],
    capabilityPreferences: [],
    modelPolicy: { mode: 'fixed', modelRef: 'model-a' },
  } as unknown as ConfigurationCatalogAgentClass;
}

describe('Manager routing brief budget', () => {
  it('keeps the whole roster within its total budget as the role count grows', () => {
    for (const count of [1, 3, 10, 40]) {
      const lines = renderRoutingBrief(Array.from({ length: count }, (_, index) => role(index)));
      const detail = lines.slice(3).join('\n').length;
      expect(detail).toBeLessThanOrEqual(ROUTING_BRIEF_TOTAL_BUDGET);
    }
  });

  it('always names every Executor with its skills, however many there are', () => {
    const lines = renderRoutingBrief(Array.from({ length: 40 }, (_, index) => role(index)));
    for (let index = 0; index < 40; index += 1) {
      expect(lines.some(line => line.includes(`executor-${index}`))).toBe(true);
    }
  });

  it('drops the least important fields first when the per-role budget is tight', () => {
    const plenty = renderRoutingBrief([role(1)]).join('\n');
    const tight = renderRoutingBrief([role(1)], { totalBudget: 400, maxRoleBudget: 300 }).join('\n');
    // 标识与技能名永远在；预算紧张时先裁细节。
    expect(tight).toContain('executor-1');
    expect(tight).toContain('skill-1');
    expect(plenty).toContain('职责');
    expect(plenty).toContain('技能 skill-1');
    expect(tight.length).toBeLessThan(plenty.length);
  });

  it('is deterministic', () => {
    const roles = [role(1), role(2), role(3)];
    expect(renderRoutingBrief(roles)).toEqual(renderRoutingBrief(roles));
  });

  it('returns nothing when there is no Executor', () => {
    expect(renderRoutingBrief([])).toEqual([]);
  });
});

