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
  initialTab = 'demo',
  currentUser,
  onSuccess,
}) => {
  const [tab, setTab] = useState<AuthModalTab>(initialTab);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [twoFACode, setTwoFACode] = useState('');
  const [moodleSession, setMoodleSession] = useState('');
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<AuthChallengeInfo | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setErrorMsg(null);
      setChallenge(null);
      setTwoFACode('');
    }
  }, [open, initialTab]);

  if (!open) return null;

  const handleDemoLogin = async (accountId: string) => {
    setSubmittingId(accountId);
    setErrorMsg(null);
    setChallenge(null);
    try {
      const resp = await login({ mode: 'demo', accountId });
      onSuccess(resp);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
        setChallenge(err.challenge ?? null);
      } else {
        setErrorMsg('Не удалось выполнить вход в демо-аккаунт');
      }
    } finally {
      setSubmittingId(null);
    }
  };

  const handleMireaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setErrorMsg('Введите логин и пароль от учётной записи МИРЭА');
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
      setPassword('');
      onSuccess(resp);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
        setChallenge(err.challenge ?? null);
      } else {
        setErrorMsg('Ошибка авторизации МИРЭА');
      }
    } finally {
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
        setErrorMsg(err.message);
        setChallenge(err.challenge ?? null);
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
        setErrorMsg('Не удалось проверить MoodleSession');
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

        <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--ant-color-text-secondary)' }}>
          Выберите демо-профиль для мгновенного старта или войдите через аккаунт РТУ МИРЭА / СДО.
        </p>

        {/* Auth mode tabs */}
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
            <span>SDO Session</span>
          </button>
        </div>

        {errorMsg && (
          <div className="pulse-alert-error" role="alert">
            <div style={{ fontWeight: 500 }}>{errorMsg}</div>
            {challenge && (
              <div style={{ marginTop: 6, fontSize: 12, opacity: 0.9 }}>
                <div>
                  Требуется подтверждение ({challenge.kind}): {challenge.message}
                </div>
                {challenge.actionUrl && !challenge.challengeId && (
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
                Загрузка демо-аккаунтов...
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
                return (
                  <button
                    key={acc.id}
                    type="button"
                    disabled={submittingId !== null}
                    className={`auth-demo-card ${isCurrent ? 'is-current' : ''}`}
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
                            Вход...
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
                );
              })
            )}
          </div>
        )}

        {/* Tab 2: Real MIREA SSO Login */}
        {tab === 'mirea' && challenge?.challengeId && (
          <form onSubmit={handle2FASubmit} className="auth-form">
            <label className="auth-field-label">
              <span>{challenge.kind === 'max_otp' ? 'Код из MAX' : challenge.kind === 'email_code' ? 'Код из электронной почты' : 'Код подтверждения (OTP)'}</span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                className="pulse-input"
                placeholder={challenge.kind === 'max_otp' ? 'Введите код из сообщения в MAX' : 'Введите код из письма или приложения...'}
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
                style={{ flex: 1, height: 38 }}
                disabled={submittingId !== null}
              >
                {submittingId === 'mirea_2fa' ? <LoadingOutlined /> : <SafetyCertificateOutlined />}
                <span>{submittingId === 'mirea_2fa' ? 'Проверка кода...' : 'Подтвердить код'}</span>
              </button>
              <button
                type="button"
                className="pulse-btn"
                style={{ height: 38 }}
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
                autoComplete="username"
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
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={submittingId !== null}
              />
            </label>
            <button
              type="submit"
              className="pulse-btn pulse-btn-primary"
              style={{ width: '100%', height: 38, marginTop: 4 }}
              disabled={submittingId !== null}
            >
              {submittingId === 'mirea' ? <LoadingOutlined /> : <LoginOutlined />}
              <span>{submittingId === 'mirea' ? 'Проверка учётных данных...' : 'Войти через МИРЭА'}</span>
            </button>
          </form>
        )}

        {/* Tab 3: MoodleSession cookie login */}
        {tab === 'sdo_session' && (
          <form onSubmit={handleSdoSessionSubmit} className="auth-form">
            <div className="pulse-alert-info" style={{ marginTop: 0, marginBottom: 4, fontSize: 12 }}>
              <SafetyCertificateOutlined style={{ fontSize: 16, flexShrink: 0 }} />
              <span>
                Укажите значение cookie <code>MoodleSession</code> с портала{' '}
                <code>online-edu.mirea.ru</code> — система автоматически определит имя, учебную группу и
                включит живую синхронизацию дедлайнов СДО.
              </span>
            </div>
            <label className="auth-field-label">
              <span>MoodleSession</span>
              <input
                type="password"
                className="pulse-input"
                placeholder="Вставьте токен MoodleSession..."
                value={moodleSession}
                onChange={(e) => setMoodleSession(e.target.value)}
                disabled={submittingId !== null}
              />
            </label>
            <button
              type="submit"
              className="pulse-btn pulse-btn-primary"
              style={{ width: '100%', height: 38, marginTop: 4 }}
              disabled={submittingId !== null}
            >
              {submittingId === 'sdo_session' ? <LoadingOutlined /> : <KeyOutlined />}
              <span>
                {submittingId === 'sdo_session'
                  ? 'Проверка сессии СДО...'
                  : 'Войти по MoodleSession'}
              </span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
