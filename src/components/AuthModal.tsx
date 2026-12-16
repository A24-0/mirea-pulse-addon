import React, { useEffect, useState } from 'react';
import {
  CloseOutlined,
  KeyOutlined,
  LoadingOutlined,
  LoginOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { ApiError, login } from '../api/client';
import { AuthChallengeInfo, AuthLoginResponse, DemoAccount, User } from '../types';
import { formatRoleLabel } from '../utils/dateFormat';

export type AuthModalTab = 'demo' | 'mirea' | 'sdo_session';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  demoAccounts: DemoAccount[];
  loadingAccounts: boolean;
  accountsError: string | null;
  liveAuthEnabled?: boolean;
  passwordRequired?: boolean;
  initialTab?: AuthModalTab;
  currentUser: User | null;
  onSuccess: (resp: AuthLoginResponse) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  onClose,
  demoAccounts,
  loadingAccounts,
  accountsError,
  liveAuthEnabled = false,
  passwordRequired = false,
  initialTab = 'demo',
  currentUser,
  onSuccess,
}) => {
  const effectiveInitialTab: AuthModalTab = liveAuthEnabled ? initialTab : 'demo';
  const [tab, setTab] = useState<AuthModalTab>(effectiveInitialTab);
  const [selectedDemoId, setSelectedDemoId] = useState<string | null>(null);
  const [demoPassword, setDemoPassword] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [twoFACode, setTwoFACode] = useState('');
  const [moodleSession, setMoodleSession] = useState('');
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<AuthChallengeInfo | null>(null);

  useEffect(() => {
    setUsername('');
    setPassword('');
    setDemoPassword('');
    if (open) {
      setTab(liveAuthEnabled ? initialTab : 'demo');
      setSelectedDemoId(null);
      setErrorMsg(null);
      setChallenge(null);
      setTwoFACode('');
    }
  }, [open, initialTab, liveAuthEnabled]);

  if (!open) return null;

  const handleDemoLogin = async (accountId: string, providedPassword?: string) => {
    if (passwordRequired && !providedPassword) {
      setSelectedDemoId(accountId);
      setErrorMsg(null);
      return;
    }
    setSubmittingId(accountId);
    setErrorMsg(null);
    setChallenge(null);
    try {
      const resp = await login({
        mode: 'demo',
        accountId,
        ...(providedPassword ? { password: providedPassword } : {}),
      });
      setDemoPassword('');
      setSelectedDemoId(null);
      onSuccess(resp);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
        setChallenge(err.challenge ?? null);
      } else {
        setErrorMsg('Не удалось войти в тестовый аккаунт. Попробуйте ещё раз');
      }
    } finally {
      setSubmittingId(null);
    }
  };

  const handleMireaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setErrorMsg('Введите логин и пароль от аккаунта МИРЭА');
      return;
    }
    setSubmittingId('mirea');
    setErrorMsg(null);
    setChallenge(null);
    try {
      const resp = await login({
        mode: 'mirea',
        username: username.trim(),
        password,
      });
      onSuccess(resp);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
        setChallenge(err.challenge ?? null);
        if (err.challenge?.challengeId) {
          setTwoFACode('');
        }
      } else {
        setErrorMsg('Не удалось войти через МИРЭА. Проверьте логин и пароль');
      }
    } finally {
      setPassword('');
      setUsername('');
      setSubmittingId(null);
    }
  };

  const handle2FASubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge?.challengeId || !twoFACode.trim()) {
      setErrorMsg('Введите код подтверждения');
      return;
    }
    setSubmittingId('mirea_2fa');
    setErrorMsg(null);
    try {
      const resp = await login({
        mode: 'mirea_2fa',
        challengeId: challenge.challengeId,
        code: twoFACode.trim(),
      });
      setTwoFACode('');
      setChallenge(null);
      onSuccess(resp);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'ERR_2FA_REQUIRED' && err.challenge?.challengeId) {
          setErrorMsg('Код не принят или требуется повторное подтверждение. Введите актуальный код.');
          setChallenge(err.challenge);
          setTwoFACode('');
        } else {
          setErrorMsg(err.message);
          setChallenge(err.challenge ?? null);
        }
      } else {
        setErrorMsg('Не удалось подтвердить код');
      }
    } finally {
      setSubmittingId(null);
    }
  };

  const handleSdoSessionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moodleSession.trim()) {
      setErrorMsg('Вставьте значение cookie MoodleSession из СДО');
      return;
    }
    setSubmittingId('sdo_session');
    setErrorMsg(null);
    setChallenge(null);
    try {
      const resp = await login({
        mode: 'sdo_session',
        moodleSession: moodleSession.trim(),
      });
      setMoodleSession('');
      onSuccess(resp);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
        setChallenge(err.challenge ?? null);
      } else {
        setErrorMsg('Не удалось проверить сессию. Скопируйте MoodleSession заново');
      }
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div
      className="pulse-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div
        className="pulse-modal pulse-auth-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pulse-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <img src="/mirea-crest.png" alt="" style={{ width: 24, height: 24, objectFit: 'contain' }} />
            <h2 id="auth-modal-title" className="pulse-modal-title">
              Вход в Пульс МИРЭА
            </h2>
          </div>
          <button
            type="button"
            className="pulse-btn pulse-btn-icon"
            onClick={onClose}
            aria-label="Закрыть"
          >
            <CloseOutlined />
          </button>
        </div>

        <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--ant-color-text-secondary)', lineHeight: 1.45 }}>
          {liveAuthEnabled
            ? 'Выберите тестовый профиль или войдите через аккаунт РТУ МИРЭА.'
            : passwordRequired
              ? 'Выберите тестовый профиль и введите пароль из закрытой инструкции стенда.'
              : 'Выберите тестовый профиль для демонстрации работы «Пульс.Навигатора» (синтетические данные).'}
        </p>

        {/* Auth mode tabs */}
        {liveAuthEnabled && (
        <div className="pulse-segmented" role="tablist" aria-label="Способ входа">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'demo'}
            className={`pulse-seg-btn ${tab === 'demo' ? 'is-active' : ''}`}
            onClick={() => {
              setTab('demo');
              setErrorMsg(null);
              setChallenge(null);
            }}
          >
            <TeamOutlined />
            <span>Демо-аккаунты</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'mirea'}
            className={`pulse-seg-btn ${tab === 'mirea' ? 'is-active' : ''}`}
            onClick={() => {
              setTab('mirea');
              setErrorMsg(null);
              setChallenge(null);
            }}
          >
            <LoginOutlined />
            <span>МИРЭА</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'sdo_session'}
            className={`pulse-seg-btn ${tab === 'sdo_session' ? 'is-active' : ''}`}
            onClick={() => {
              setTab('sdo_session');
              setErrorMsg(null);
              setChallenge(null);
            }}
          >
            <KeyOutlined />
            <span>Сессия СДО</span>
          </button>
        </div>
        )}

        {errorMsg && (
          <div
            className={challenge?.challengeId ? 'pulse-alert-info' : 'pulse-alert-error'}
            role="alert"
            style={challenge?.challengeId ? { marginTop: 0, marginBottom: 12, display: 'block' } : undefined}
          >
            <div style={{ fontWeight: 500 }}>{errorMsg}</div>
            {challenge && !challenge.challengeId && (
              <div style={{ marginTop: 6, fontSize: 12, opacity: 0.9 }}>
                <div>
                  Требуется подтверждение ({challenge.kind}): {challenge.message}
                </div>
                {challenge.actionUrl && (
                  <a
                    href={challenge.actionUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="detail-link-btn"
                    style={{ marginTop: 4, fontSize: 12 }}
                  >
                    Открыть страницу подтверждения
                  </a>
                )}
              </div>
            )}
          </div>
        )}

        {/* Tab 1: Demo Accounts */}
        {tab === 'demo' && (
          <div className="auth-demo-list">
            {loadingAccounts ? (
              <div className="empty-day-card" style={{ padding: 24 }}>
                <LoadingOutlined style={{ marginRight: 8 }} />
                Загружаем демо-аккаунты…
              </div>
            ) : accountsError ? (
              <div className="pulse-alert-warning" style={{ marginBottom: 0 }}>
                {accountsError}
              </div>
            ) : demoAccounts.length === 0 ? (
              <div className="empty-day-card" style={{ padding: 24 }}>
                Список демо-аккаунтов пуст
              </div>
            ) : (
              demoAccounts.map((acc) => {
                const isCurrent = currentUser?.id === acc.id;
                const isBusy = submittingId === acc.id;
                const isSelectedForPass = passwordRequired && selectedDemoId === acc.id;
                return (
                  <div key={acc.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <button
                      type="button"
                      disabled={submittingId !== null}
                      className={`auth-demo-card ${isCurrent || isSelectedForPass ? 'is-current' : ''}`}
                      onClick={() => handleDemoLogin(acc.id)}
                    >
                      <div className="auth-demo-card-top">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                          <UserOutlined style={{ color: 'var(--ant-color-primary)' }} />
                          <span>{acc.displayName}</span>
                        </span>
                        <span className="lesson-pair-pill" style={{ fontSize: 12 }}>
                          {isBusy ? (
                            <>
                              <LoadingOutlined style={{ marginRight: 6 }} />
                              Входим…
                            </>
                          ) : (
                            acc.groupTitle
                          )}
                        </span>
                      </div>
                      <div className="auth-demo-card-meta">
                        <span className="auth-role-badge">{formatRoleLabel(acc.role)}</span>
                        <span style={{ color: 'var(--ant-color-text-tertiary)' }}>{acc.studentCode}</span>
                        {isCurrent && <span className="nfc-status-pill">Текущий</span>}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ant-color-text-secondary)', marginTop: 4 }}>
                        {acc.description}
                      </div>
                    </button>
                    {isSelectedForPass && (
                      <form
                        className="auth-form"
                        style={{ display: 'flex', gap: 8, marginBottom: 4 }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!demoPassword.trim()) {
                            setErrorMsg('Введите пароль тестового аккаунта');
                            return;
                          }
                          void handleDemoLogin(acc.id, demoPassword);
                        }}
                      >
                        <input
                          type="password"
                          className="pulse-input"
                          style={{ flex: 1, height: 38 }}
                          placeholder="Пароль тестового аккаунта"
                          value={demoPassword}
                          onChange={(e) => setDemoPassword(e.target.value)}
                          disabled={submittingId !== null}
                          autoFocus
                        />
                        <button
                          type="submit"
                          className="pulse-btn pulse-btn-primary"
                          style={{ height: 38, padding: '0 16px' }}
                          disabled={submittingId !== null}
                        >
                          Войти
                        </button>
                      </form>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab 2: Real MIREA SSO Login */}
        {tab === 'mirea' && challenge?.challengeId && (
          <form onSubmit={handle2FASubmit} className="auth-form">
            <label className="auth-field-label">
              <span>{challenge.kind === 'max_otp' ? 'Код из MAX' : challenge.kind === 'email_code' ? 'Код из электронной почты' : 'Код подтверждения из приложения'}</span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                className="pulse-input"
                placeholder="Например, 482910"
                value={twoFACode}
                onChange={(e) => setTwoFACode(e.target.value)}
                disabled={submittingId !== null}
                autoFocus
              />
            </label>
            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
              <button
                type="submit"
                className="pulse-btn pulse-btn-primary"
                style={{ flex: 1, height: 40 }}
                disabled={submittingId !== null || !twoFACode.trim()}
              >
                {submittingId === 'mirea_2fa' ? <LoadingOutlined /> : <SafetyCertificateOutlined />}
                <span>{submittingId === 'mirea_2fa' ? 'Проверяем код…' : 'Подтвердить код'}</span>
              </button>
              <button
                type="button"
                className="pulse-btn"
                style={{ height: 40 }}
                disabled={submittingId !== null}
                onClick={() => {
                  setChallenge(null);
                  setErrorMsg(null);
                  setTwoFACode('');
                }}
              >
                Назад
              </button>
            </div>
          </form>
        )}

        {tab === 'mirea' && !challenge?.challengeId && (
          <form onSubmit={handleMireaSubmit} className="auth-form">
            <label className="auth-field-label">
              <span>Логин или Email МИРЭА</span>
              <input
                type="text"
                className="pulse-input"
                placeholder="login@edu.mirea.ru"
                autoComplete="off" spellCheck={false} autoCapitalize="none"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={submittingId !== null}
              />
            </label>
            <label className="auth-field-label">
              <span>Пароль</span>
              <input
                type="password"
                className="pulse-input"
                placeholder="••••••••"
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={submittingId !== null}
              />
            </label>
            <button
              type="submit"
              className="pulse-btn pulse-btn-primary"
              style={{ width: '100%', height: 40, marginTop: 4 }}
              disabled={submittingId !== null || !username.trim() || !password}
            >
              {submittingId === 'mirea' ? <LoadingOutlined /> : <LoginOutlined />}
              <span>{submittingId === 'mirea' ? 'Проверяем данные…' : 'Войти через МИРЭА'}</span>
            </button>
          </form>
        )}

        {/* Tab 3: MoodleSession cookie login */}
        {tab === 'sdo_session' && (
          <form onSubmit={handleSdoSessionSubmit} className="auth-form">
            <div className="pulse-alert-info auth-sdo-steps" style={{ marginTop: 0, marginBottom: 4, fontSize: 12 }}>
              <SafetyCertificateOutlined style={{ fontSize: 16, flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>Как получить токен сессии</div>
                <ol className="auth-steps-list">
                  <li>
                    Откройте портал <strong>online-edu.mirea.ru</strong> и войдите в аккаунт.
                  </li>
                  <li>
                    В инструментах разработчика откройте вкладку <strong>Application</strong> →{' '}
                    <strong>Cookies</strong> и скопируйте значение <code>MoodleSession</code>.
                  </li>
                  <li>
                    Вставьте его в поле ниже. Имя, учебная группа и дедлайны СДО подтянутся автоматически.
                  </li>
                </ol>
              </div>
            </div>
            <label className="auth-field-label">
              <span>Значение MoodleSession</span>
              <input
                type="password"
                className="pulse-input"
                placeholder="Вставьте значение cookie"
                value={moodleSession}
                onChange={(e) => setMoodleSession(e.target.value)}
                disabled={submittingId !== null}
              />
            </label>
            <button
              type="submit"
              className="pulse-btn pulse-btn-primary"
              style={{ width: '100%', height: 40, marginTop: 4 }}
              disabled={submittingId !== null || !moodleSession.trim()}
            >
              {submittingId === 'sdo_session' ? <LoadingOutlined /> : <KeyOutlined />}
              <span>
                {submittingId === 'sdo_session'
                  ? 'Проверяем сессию…'
                  : 'Войти по сессии СДО'}
              </span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
