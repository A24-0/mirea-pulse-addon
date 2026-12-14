import { useEffect, useState } from 'react';
import { ThunderboltOutlined, ReloadOutlined } from '@ant-design/icons';
import { getPersonalGamification } from '../api/client';
import { PersonalGamification } from '../types';
import './PersonalProgressCard.css';

export function PersonalProgressCard({
  userId,
  compact = false,
}: {
  userId?: string;
  compact?: boolean;
}) {
  const [result, setResult] = useState<{
    userId: string;
    data?: PersonalGamification;
    error?: string;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    let active = true;
    setResult(null);
    getPersonalGamification(controller.signal)
      .then((data) => {
        if (active) setResult({ userId, data });
      })
      .catch(() => {
        if (active) setResult({ userId, error: 'Не удалось загрузить личный прогресс' });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [userId, retry]);
  if (!userId) return null;
  const current = result?.userId === userId ? result : null;
  const data = current?.data;
  return (
    <section
      className={`personal-progress ${compact ? 'is-compact' : ''}`}
      aria-label="Личный прогресс"
      data-testid="personal-progress"
    >
      {!current && <span role="status">Загружаем личный прогресс…</span>}
      {current?.error && (
        <div className="personal-progress-error">
          <span role="alert">{current.error}</span>
          <button
            type="button"
            className="pulse-btn pulse-btn-icon"
            aria-label="Повторить загрузку личного прогресса"
            onClick={() => setRetry((value) => value + 1)}
          >
            <ReloadOutlined />
          </button>
        </div>
      )}
      {data && (
        <>
          <div className="personal-progress-row">
            <span className="personal-progress-level">
              <ThunderboltOutlined aria-hidden="true" />
              <span>Уровень {data.level}</span>
            </span>
            <strong>
              {data.totalXp} <span>XP всего</span>
            </strong>
          </div>
          <div
            className="personal-progress-track"
            role="progressbar"
            aria-label="XP до следующего уровня"
            aria-valuemin={0}
            aria-valuemax={data.xpPerLevel}
            aria-valuenow={data.xpInLevel}
          >
            <div style={{ width: `${(data.xpInLevel / data.xpPerLevel) * 100}%` }} />
          </div>
          <div className="personal-progress-caption">
            <span>
              До уровня {data.level + 1}: {data.xpRemaining} XP
            </span>
            <span>{data.dataSource === 'demo' ? 'Демо-профиль' : 'За сдачи вовремя'}</span>
          </div>
        </>
      )}
    </section>
  );
}
