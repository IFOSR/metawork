import { describe, expect, it } from 'vitest';
import { inferRoutingCapabilitiesFromText } from '../../src/routing/routing-capability-semantics.js';

describe('capability semantics inference', () => {
  it('infers web research from both 公共网络 and 公开网络 wordings', () => {
    // 措辞不能决定能力是否存在：两种常见写法都必须命中同一个能力，
    // 否则角色自述的交接项/适用场景会在排序与手册发布里静默失效。
    for (const wording of [
      '公共网络研究与来源核验',
      '需要来源支撑的公开网络调研与事实核验',
      '搜索并获取当前价格数据',
      '公开网络调研与来源核验',
    ]) {
      expect(inferRoutingCapabilitiesFromText(wording)).toContain('current-web-research');
    }
  });

  it('infers document processing and workspace engineering from role phrasing', () => {
    expect(inferRoutingCapabilitiesFromText('工作区文件处理与日常事务')).toContain('document-processing');
    expect(inferRoutingCapabilitiesFromText('会议通知与文案撰写')).toEqual([]);
    expect(inferRoutingCapabilitiesFromText('调研报告与结论撰写')).toContain('document-processing');
  });

  it('returns nothing for sentences that name no capability', () => {
    expect(inferRoutingCapabilitiesFromText('')).toEqual([]);
    expect(inferRoutingCapabilitiesFromText('帮我写一段 80 字左右的会议通知')).toEqual([]);
  });
});
