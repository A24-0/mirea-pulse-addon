import { Rewards } from './Rewards';
import { useEffect, useState } from 'react';
import { ThunderboltOutlined, ReloadOutlined } from '@ant-design/icons';
import * as apiClient from '../api/client';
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
    studyXp?: number;
    error?: string;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    let active = true;
    setResult(null);
    const fetchStudyXp =
      'getStudyXp' in apiClient && typeof apiClient.getStudyXp === 'function'
        ? apiClient.getStudyXp
        : null;
    const studyXpPromise = fetchStudyXp
      ? fetchStudyXp(controller.signal)
          .then((s) => s.studyXp || 0)
          .catch(() => 0)
      : Promise.resolve(0);
    Promise.all([apiClient.getPersonalGamification(controller.signal), studyXpPromise])
      .then(([data, studyXp]) => {
        if (active) setResult({ userId, data, studyXp });
      })
      .catch(() => {
        if (active) setResult({ userId, error: 'Не удалось загрузить личный прогресс' });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [userId, retry]);

  useEffect(() => {
    if (!userId) return;
    const onStudyXpUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ totalStudyXp?: number }>).detail;
      if (typeof detail?.totalStudyXp === 'number') {
        setResult((prev) =>
          prev && prev.userId === userId && prev.data
            ? { ...prev, studyXp: detail.totalStudyXp }
            : prev
        );
      } else {
        setRetry((value) => value + 1);
      }
    };
    window.addEventListener('pulse:study-xp-updated', onStudyXpUpdated);
    return () => window.removeEventListener('pulse:study-xp-updated', onStudyXpUpdated);
  }, [userId]);

  if (!userId) return null;
  const current = result?.userId === userId ? result : null;
  const data = current?.data;
  const studyXp = current?.studyXp ?? 0;
  const xpPerLevel = data?.xpPerLevel || 100;
  const totalXp = data ? data.totalXp + studyXp : 0;
  const level = data ? (studyXp > 0 ? Math.floor(totalXp / xpPerLevel) + 1 : data.level) : 1;
  const xpInLevel = data ? (studyXp > 0 ? totalXp % xpPerLevel : data.xpInLevel) : 0;
  const xpRemaining = data ? (studyXp > 0 ? xpPerLevel - xpInLevel : data.xpRemaining) : xpPerLevel;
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
              <span>Уровень {level}</span>
            </span>
            <strong>
              {totalXp} <span>XP всего</span>
            </strong>
          </div>
          <div
            className="personal-progress-track"
            role="progressbar"
            aria-label="XP до следующего уровня"
            aria-valuemin={0}
            aria-valuemax={xpPerLevel}
            aria-valuenow={xpInLevel}
          >
            <div style={{ width: `${(xpInLevel / xpPerLevel) * 100}%` }} />
          </div>
          <div className="personal-progress-caption">
            <span>
              До уровня {level + 1}: {xpRemaining} XP
            </span>
            <span>
              {studyXp > 0
                ? `Сдачи: ${data.totalXp} · Учёба: ${studyXp} XP`
                : data.dataSource === 'demo'
                  ? 'Демо-профиль'
                  : 'За сдачи вовремя'}
            </span>
          </div>
          {!compact && <Rewards count={data.rewardedAssignments} study={studyXp} level={level} />}
        </>
      )}
    </section>
  );
}
