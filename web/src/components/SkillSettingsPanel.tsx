import { useCallback, useEffect, useState } from 'react';
import type { SkillCatalog, SkillView } from '../api/types';

export interface SkillSettingsPanelProps {
  /** 设置页已有的 API 客户端（提供技能相关端点）。 */
  api: {
    listSkills(): Promise<SkillCatalog>;
    saveSkillCredential(input: { credential: string; value: string }): Promise<{ ok: boolean }>;
    verifySkill(name: string): Promise<{ ok: boolean; verifiable: boolean; detail: string }>;
    registerUserSkill(input: { name: string; path: string }): Promise<{ ok: boolean }>;
    unregisterUserSkill(name: string): Promise<{ ok: boolean }>;
  };
  disabled?: boolean;
  /** 配置修订变化时刷新清单与凭据状态。 */
  configurationRevision?: string;
}

/**
 * 「技能」区块。
 *
 * 技能是自包含的包（说明书 + 脚本 + 凭据声明）。这里列出本机可用的
 * 技能、展示每个技能需要哪些凭据，并让用户填写、测试连通性。
 *
 * 凭据是**账户级**的：共享实例下每个成员填自己的值，互不串用。
 */
export function SkillSettingsPanel({ api, disabled, configurationRevision }: SkillSettingsPanelProps) {
  const [catalog, setCatalog] = useState<SkillCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<Record<string, { ok: boolean; detail: string }>>({});
  const [userSkillName, setUserSkillName] = useState('');
  const [userSkillPath, setUserSkillPath] = useState('');

  const refresh = useCallback(() => {
    return api.listSkills()
      .then(value => { setCatalog(value); setError(null); })
      .catch(failure => setError((failure as Error).message));
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh, configurationRevision]);

  const save = async (credential: string, value: string) => {
    setBusy(credential);
    try {
      await api.saveSkillCredential({ credential, value });
      setDrafts(current => {
        const next = { ...current };
        delete next[credential];
        return next;
      });
      await refresh();
      setError(null);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const verify = async (skill: SkillView) => {
    setBusy(skill.name);
    try {
      const result = await api.verifySkill(skill.name);
      setVerifyResult(current => ({
        ...current,
        [skill.name]: {
          ok: result.ok,
          detail: result.ok
            ? (result.detail || '连接正常')
            : `连接失败：${result.detail}`,
        },
      }));
    } catch (failure) {
      setVerifyResult(current => ({
        ...current,
        [skill.name]: { ok: false, detail: `连接测试失败：${(failure as Error).message}` },
      }));
    } finally {
      setBusy(null);
    }
  };

  const addUserSkill = async () => {
    setBusy('user-skill');
    try {
      await api.registerUserSkill({ name: userSkillName.trim(), path: userSkillPath.trim() });
      setUserSkillName('');
      setUserSkillPath('');
      await refresh();
      setError(null);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const removeUserSkill = async (name: string) => {
    setBusy(name);
    try {
      await api.unregisterUserSkill(name);
      await refresh();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const skills = catalog?.skills ?? [];

  return (
    <section className="skill-settings" aria-labelledby="skill-settings-heading">
      <div className="section-heading skill-settings-heading">
        <div>
          <h3 id="skill-settings-heading">技能</h3>
          <p>技能是自包含的能力包（说明书 + 脚本 + 凭据声明）。填好凭据后，在「智能体」里为对应角色勾选即可使用。</p>
        </div>
        <span className="skill-count">{skills.length} 个可用</span>
      </div>

      {error && (
        <p className="skill-settings-error" role="alert">{error}</p>
      )}

      {skills.length === 0 && !error && (
        <p className="skill-settings-empty">本机暂无可用技能。发布包内的技能会出现在这里；也可以添加一个本地技能目录。</p>
      )}

      <div className="skill-list">
        {skills.map(skill => {
          const result = verifyResult[skill.name];
          return (
            <article className="skill-card" key={skill.name}>
              <header className="skill-card-head">
                <div className="skill-card-title">
                  <code className="skill-name">{skill.name}</code>
                  {skill.origin === 'user' && <span className="skill-chip skill-chip-local">本地</span>}
                  {skill.credentials.length === 0 && <span className="skill-chip skill-chip-quiet">无需凭据</span>}
                </div>
                <p className="skill-card-desc">{skill.description}</p>
              </header>

              {skill.credentials.length > 0 && (
                <div className="skill-credentials">
                  {skill.credentials.map(credential => (
                    <div className="skill-credential" key={credential.credential}>
                      <div className="skill-credential-head">
                        <code className="skill-credential-var">{credential.envVar}</code>
                        <span className={`skill-chip ${credential.configured ? 'skill-chip-ok' : 'skill-chip-warn'}`}>
                          {credential.configured ? '已配置' : '未配置'}
                        </span>
                      </div>
                      <div className="skill-credential-row">
                        <input
                          className="skill-credential-input"
                          type="password"
                          autoComplete="off"
                          aria-label={`${credential.envVar} 的值`}
                          disabled={disabled || busy === credential.credential}
                          placeholder={credential.configured ? '已配置，留空保持不变' : '粘贴 API Key'}
                          value={drafts[credential.credential] ?? ''}
                          onChange={event => setDrafts(current => ({
                            ...current,
                            [credential.credential]: event.target.value,
                          }))}
                        />
                        <button
                          type="button"
                          className="ghost-button"
                          disabled={disabled || busy === credential.credential || !(drafts[credential.credential] ?? '').trim()}
                          onClick={() => void save(credential.credential, drafts[credential.credential] ?? '')}
                        >
                          保存
                        </button>
                        {credential.configured && (
                          <button
                            type="button"
                            className="ghost-button"
                            disabled={disabled || busy === credential.credential}
                            onClick={() => void save(credential.credential, '')}
                          >
                            清除
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <footer className="skill-card-foot">
                {skill.verifiable ? (
                  <button
                    type="button"
                    className="skill-link-button"
                    disabled={disabled || busy === skill.name}
                    onClick={() => void verify(skill)}
                  >
                    {busy === skill.name ? '测试中…' : '测试连接'}
                  </button>
                ) : (
                  <span className="skill-card-note">该技能未声明连通性测试</span>
                )}
                {skill.origin === 'user' && (
                  <button
                    type="button"
                    className="ghost-button danger-button"
                    disabled={disabled || busy === skill.name}
                    onClick={() => void removeUserSkill(skill.name)}
                  >
                    移除
                  </button>
                )}
                {result && (
                  <span className={`skill-verify ${result.ok ? 'skill-verify-ok' : 'skill-verify-bad'}`}>
                    {result.detail}
                  </span>
                )}
              </footer>
            </article>
          );
        })}
      </div>

      <article className="skill-card skill-card-add">
        <header className="skill-card-head">
          <div className="skill-card-title">
            <code className="skill-name">添加本地技能</code>
          </div>
          <p className="skill-card-desc">
            从本机任意目录加载一个技能包。目录内需有 <code>SKILL.md</code>，文件名前沿写清「做什么、何时用」。
          </p>
        </header>
        <div className="skill-add-grid">
          <label className="skill-add-field">
            <span>名称</span>
            <input
              className="skill-credential-input"
              disabled={disabled}
              placeholder="小写字母、数字和连字符"
              value={userSkillName}
              onChange={event => setUserSkillName(event.target.value)}
            />
          </label>
          <label className="skill-add-field">
            <span>目录绝对路径</span>
            <input
              className="skill-credential-input"
              disabled={disabled}
              placeholder="/path/to/skill"
              value={userSkillPath}
              onChange={event => setUserSkillPath(event.target.value)}
            />
          </label>
        </div>
        <footer className="skill-card-foot">
          <button
            type="button"
            className="ghost-button"
            disabled={disabled || busy === 'user-skill' || !userSkillName.trim() || !userSkillPath.trim()}
            onClick={() => void addUserSkill()}
          >
            {busy === 'user-skill' ? '添加中…' : '添加'}
          </button>
        </footer>
      </article>

      {catalog && catalog.rejections.length > 0 && (
        <details className="skill-rejections">
          <summary>{catalog.rejections.length} 个技能包无法加载</summary>
          <ul>
            {catalog.rejections.map(rejection => (
              <li key={rejection.rootPath}>
                <code>{rejection.rootPath}</code>
                <span>{rejection.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
