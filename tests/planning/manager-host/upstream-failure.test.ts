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

  it('names an account-level rejection instead of a credential problem', () => {
    const translated = describeUpstreamFailure(
      '403: {"message":"Access forbidden: account overdue, please check your unpaid order",'
      + '"type":"permission_error","code":"forbidden"}',
    );
    // 403 是账户被拒（欠费/额度），不是"没填 key" —— 指向要修的地方不同。
    expect(translated).toContain('欠费');
    expect(translated).toContain('MODEL_API_KEY');
    expect(translated).not.toContain('设置页配置该 Provider 的 API Key');
  });

  it('leaves unrelated failures alone', () => {
    const raw = 'rate limit exceeded, retry later';
    expect(describeUpstreamFailure(raw)).toBe(raw);
  });
});
