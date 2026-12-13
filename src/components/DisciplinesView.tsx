import React, { useMemo, useState } from 'react';
import { FilterOutlined, SearchOutlined } from '@ant-design/icons';
import { DISCIPLINES_SEED } from '../data/pulseData';

export const DisciplinesView: React.FC = () => {
  const [semester, setSemester] = useState<number>(5);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [controlFilter, setControlFilter] = useState<'ALL' | 'ЗАЧ' | 'ЭКЗ'>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);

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
    <div className="pulse-card">
      <div className="pulse-card-header" style={{ flexWrap: 'wrap' }}>
        <h1 className="pulse-page-title">Дисциплины</h1>

        <div className="pulse-header-actions" style={{ flexWrap: 'wrap' }}>
          <span className="lesson-pair-pill">ЭФБО-13-24 (активный)</span>

          <select
            className="pulse-select"
            value={semester}
            onChange={(e) => setSemester(Number(e.target.value))}
            aria-label="Семестр"
          >
            <option value={5}>5 семестр (Актуальный семестр)</option>
            <option value={4}>4 семестр</option>
          </select>

          <button
            type="button"
            className="pulse-btn"
            onClick={() => setSearchOpen((v) => !v)}
          >
            <SearchOutlined />
            <span>Поиск дисциплины</span>
          </button>

          <button
            type="button"
            className="pulse-btn"
            onClick={() =>
              setControlFilter((f) => (f === 'ALL' ? 'ЗАЧ' : f === 'ЗАЧ' ? 'ЭКЗ' : 'ALL'))
            }
          >
            <FilterOutlined />
            <span>{controlFilter === 'ALL' ? 'Все' : controlFilter}</span>
          </button>
        </div>
      </div>

      {searchOpen && (
        <div style={{ marginBottom: 16 }}>
          <input
            type="text"
            className="pulse-input"
            placeholder="Введите название дисциплины..."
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
            const pct = Math.min(100, Math.round((d.score / d.maxScore) * 100));
            const passed = d.score >= d.passThreshold;
            return (
              <button
                key={d.id}
                type="button"
                className="discipline-card"
                onClick={() => setSelectedId(d.id === selectedId ? null : d.id)}
              >
                <div className="lesson-card-top">
                  <div className="lesson-badges">
                    <span className={`lesson-type-pill ${d.controlType === 'ЭКЗ' ? 'is-dop' : 'is-lk'}`}>
                      {d.controlType}
                    </span>
                    <span className="lesson-pair-pill">
                      {d.termIndex} из {d.totalTerms}
                    </span>
                  </div>
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 500,
                      color: passed ? '#49aa19' : '#faad14',
                    }}
                  >
                    {d.forecast}
                  </span>
                </div>

                <h3 className="discipline-title">{d.title}</h3>

                <div className="brs-row">
                  <span>
                    БРС <b>{d.score}</b> из {d.maxScore}
                  </span>
                  {d.attendanceBonus && (
                    <span style={{ color: 'rgba(255,255,255,0.45)', fontSize: 12 }}>
                      За одно посещение +{d.attendanceBonus} балла
                    </span>
                  )}
                </div>

                <div className="brs-bar-track">
                  <div
                    className="brs-bar-fill"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: passed ? '#1668dc' : '#dc4446',
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      )}

      {selected && (
        <div className="detail-subbox" style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>{selected.title}</strong>
            <span className="lesson-pair-pill">
              Порог зачёта: {selected.passThreshold}
              {selected.fiveThreshold ? ` · Порог «5»: ${selected.fiveThreshold}` : ''}
            </span>
          </div>
          <div style={{ marginTop: 8, color: 'rgba(255,255,255,0.65)', fontSize: 13 }}>
            Текущий балл БРС: {selected.score} из {selected.maxScore} · {selected.forecast}
          </div>
        </div>
      )}
    </div>
  );
};
