import React, { useMemo, useState } from 'react';
import {
  ArrowLeftOutlined,
  ControlOutlined,
  FilterOutlined,
  NodeIndexOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { DISCIPLINES_SEED } from '../data/pulseData';
import { User } from '../types';

interface DisciplinesViewProps {
  isMobile?: boolean;
  user: User | null;
  activeGroup: string;
  onBack?: () => void;
  onOpenRoadmap?: (subject: string) => void;
}

export const DisciplinesView: React.FC<DisciplinesViewProps> = ({
  isMobile = false,
  user,
  activeGroup,
  onBack,
  onOpenRoadmap,
}) => {
  const [semester, setSemester] = useState<number>(5);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [controlFilter, setControlFilter] = useState<'ALL' | 'ЗАЧ' | 'ЭКЗ'>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const studentCode = user?.studentCode || '00Д0000';

  const filtered = useMemo(() => {
    return DISCIPLINES_SEED.filter((d) => {
      if (d.semester !== semester) return false;
      if (controlFilter !== 'ALL' && d.controlType !== controlFilter) return false;
      if (query.trim() && !d.title.toLowerCase().includes(query.trim().toLowerCase())) return false;
      return true;
    });
  }, [semester, controlFilter, query]);

  const selected = DISCIPLINES_SEED.find((d) => d.id === selectedId) || null;

  return (
    <div className={isMobile ? 'm-page-pad' : 'pulse-card'}>
      {isMobile ? (
        <>
          <div className="m-subpage-header">
            {onBack && (
              <button
                type="button"
                className="pulse-back-icon-btn"
                onClick={onBack}
                aria-label="Назад"
              >
                <ArrowLeftOutlined />
              </button>
            )}
            <h1 className="m-page-title">Дисциплины</h1>
          </div>

          {/* Mobile 2-Row BRS Toolbar */}
          <div className="m-brs-toolbar">
            <div className="m-brs-record-box">
              <span>
                {studentCode} ({activeGroup})
              </span>
              <span className="m-green-dot" />
              <span style={{ marginLeft: 'auto', opacity: 0.55 }}>⌄</span>
            </div>

            <div className="m-brs-row2">
              <select
                className="pulse-select"
                style={{ flex: 1, height: 38, borderRadius: 10 }}
                value={semester}
                onChange={(e) => setSemester(Number(e.target.value))}
                aria-label="Семестр"
              >
                <option value={5}>5 семестр (актуальный)</option>
                <option value={4}>4 семестр</option>
              </select>

              <button
                type="button"
                className={`pulse-btn pulse-btn-icon ${searchOpen ? 'is-selected-btn' : ''}`}
                style={{ width: 38, height: 38, borderRadius: 10 }}
                aria-label="Поиск"
                onClick={() => setSearchOpen((v) => !v)}
              >
                <SearchOutlined />
              </button>

              <button
                type="button"
                className={`pulse-btn pulse-btn-icon ${controlFilter !== 'ALL' ? 'is-selected-btn' : ''}`}
                style={{ width: 38, height: 38, borderRadius: 10 }}
                aria-label={`Фильтр по контролю: ${controlFilter === 'ALL' ? 'все' : controlFilter}`}
                title={`Фильтр: ${controlFilter === 'ALL' ? 'Все' : controlFilter}`}
                onClick={() =>
                  setControlFilter((f) => (f === 'ALL' ? 'ЗАЧ' : f === 'ЗАЧ' ? 'ЭКЗ' : 'ALL'))
                }
              >
                <ControlOutlined />
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="pulse-card-header" style={{ flexWrap: 'wrap' }}>
          <h1 className="pulse-page-title">Дисциплины</h1>

          <div className="pulse-header-actions" style={{ flexWrap: 'wrap' }}>
            <span className="lesson-pair-pill">{activeGroup} (активный)</span>

            <select
              className="pulse-select"
              value={semester}
              onChange={(e) => setSemester(Number(e.target.value))}
              aria-label="Семестр"
            >
              <option value={5}>5 семестр (Актуальный семестр)</option>
              <option value={4}>4 семестр</option>
            </select>

            <button type="button" className="pulse-btn" onClick={() => setSearchOpen((v) => !v)}>
              <SearchOutlined />
              <span>Поиск дисциплины</span>
            </button>

            <button
              type="button"
              className={`pulse-btn ${controlFilter !== 'ALL' ? 'is-selected-btn' : ''}`}
              onClick={() =>
                setControlFilter((f) => (f === 'ALL' ? 'ЗАЧ' : f === 'ЗАЧ' ? 'ЭКЗ' : 'ALL'))
              }
            >
              <FilterOutlined />
              <span>{controlFilter === 'ALL' ? 'Контроль: все' : `Контроль: ${controlFilter}`}</span>
            </button>
          </div>
        </div>
      )}

      {searchOpen && (
        <div style={{ marginBottom: 16 }}>
          <input
            type="text"
            className="pulse-input"
            placeholder="Поиск дисциплины"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="empty-day-card">Дисциплин по выбранным фильтрам нет</div>
      ) : (
        <div className="disciplines-grid">
          {filtered.map((d) => {
            const practiceScore = Math.round(d.score * 0.68 * 10) / 10;
            const attScore = Math.max(0, Math.round((d.score - practiceScore) * 10) / 10);
            const practicePct = Math.min(100, (practiceScore / d.maxScore) * 100);
            const attPct = Math.min(100 - practicePct, (attScore / d.maxScore) * 100);
            const thresholdPct = Math.min(95, (d.passThreshold / d.maxScore) * 100);
            const passed = d.score >= d.passThreshold || /зачтено/i.test(d.forecast);
            const atmoToneClass =
              d.passThreshold <= 0
                ? 'is-atmo-dusk'
                : passed
                  ? 'is-atmo-teal'
                  : 'is-atmo-ember';
            const needed = Math.max(
              0,
              Math.ceil((d.passThreshold - d.score) / (d.attendanceBonus || 2.5))
            );

            return (
              <div key={d.id} className={`discipline-card ${atmoToneClass}`}>
                <button
                  type="button"
                  className="discipline-card-body"
                  onClick={() => setSelectedId(d.id === selectedId ? null : d.id)}
                >
                  <div className="lesson-card-top">
                    <div className="lesson-badges">
                      <span
                        className={`lesson-type-pill ${d.controlType === 'ЭКЗ' ? 'is-lk' : 'is-dop'}`}
                      >
                        {d.controlType}
                      </span>
                      <span className="lesson-pair-pill">
                        {d.termIndex} из {d.totalTerms}
                      </span>
                    </div>
                    <span className="m-forecast-pill">{d.forecast}</span>
                  </div>

                  <h3 className="discipline-title">{d.title}</h3>
                  <div className="lesson-divider" />

                  <div className="brs-row">
                    <span style={{ color: 'var(--ant-color-text-tertiary)' }}>БРС</span>
                    <span className="discipline-score-val">
                      {d.score} из {d.maxScore}
                    </span>
                  </div>

                  <div className="m-brs-segmented-track">
                    <div className="m-brs-seg-purple" style={{ width: `${practicePct}%` }} />
                    <div className="m-brs-seg-green" style={{ width: `${attPct}%` }} />
                    {!passed && (
                      <div className="m-brs-threshold-marker" style={{ left: `${thresholdPct}%` }}>
                        <span className="m-brs-threshold-tag">Зачтено</span>
                      </div>
                    )}
                  </div>

                  {!passed && needed > 0 ? (
                    <div style={{ marginTop: 10, fontSize: 13 }}>
                      <div style={{ color: 'var(--ant-color-text-tertiary)' }}>
                        До «Зачтено» нужно
                      </div>
                      <div style={{ fontWeight: 600, marginTop: 2 }}>ещё {needed}</div>
                    </div>
                  ) : (
                    d.attendanceBonus && (
                      <div
                        style={{
                          marginTop: 8,
                          color: 'var(--ant-color-text-tertiary)',
                          fontSize: 12,
                        }}
                      >
                        За одно посещение +{d.attendanceBonus} балла
                      </div>
                    )
                  )}
                </button>

                {onOpenRoadmap && (
                  <div className="discipline-card-actions">
                    <button
                      type="button"
                      className="lesson-roadmap-btn"
                      data-testid="lesson-roadmap-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenRoadmap(d.title);
                      }}
                    >
                      <NodeIndexOutlined />
                      <span>Путь сдач</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {selected && (
        <div className="detail-subbox" style={{ marginTop: 16 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <strong>{selected.title}</strong>
            <span className="lesson-pair-pill">
              Порог зачёта: {selected.passThreshold}
              {selected.fiveThreshold ? ` · Порог «5»: ${selected.fiveThreshold}` : ''}
            </span>
          </div>
          <div style={{ marginTop: 8, color: 'var(--ant-color-text-secondary)', fontSize: 13 }}>
            Текущий балл БРС: <b>{selected.score}</b> из {selected.maxScore} · {selected.forecast}
          </div>
        </div>
      )}
    </div>
  );
};
