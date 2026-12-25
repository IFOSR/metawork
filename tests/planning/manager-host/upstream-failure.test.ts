import { describe, expect, it } from 'vitest';
import { describeUpstreamFailure } from '../../../src/planning/manager-host/manager-agent.js';

describe('upstream failure translation', () => {
  it('turns a provider 401 into an actionable hint', () => {
    const translated = describeUpstreamFailure(
      '401: {"error":{"code":"401","message":"令牌已过期或验证不正确"}}',
    );
    // 用户要能看出这是凭据问题，而不是模型能力或任务内容问题。
    expect(translated).toContain('凭据');
    expect(translated).toContain('设置页');
    expect(translated).toContain('401');
  });

  it('leaves unrelated failures alone', () => {
    const raw = 'rate limit exceeded, retry later';
    expect(describeUpstreamFailure(raw)).toBe(raw);
  });
});
