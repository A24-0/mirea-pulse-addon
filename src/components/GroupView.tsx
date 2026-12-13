import React, { useState } from 'react';
import { CheckOutlined, CopyOutlined, MailOutlined } from '@ant-design/icons';
import { GROUP_ROSTER_DEMO } from '../data/pulseData';

export const GroupView: React.FC = () => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const text = GROUP_ROSTER_DEMO.map((s) => `${s.num}. ${s.name}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="pulse-card">
      <div className="pulse-card-header">
        <h1 className="pulse-page-title">Учебная группа</h1>
      </div>

      <div className="detail-two-col">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="detail-panel">
            <h2 className="detail-section-title">Информация об обучении</h2>
            <div className="detail-rows">
              <div className="detail-row">
                <span className="detail-label">Мой шифр</span>
                <span className="detail-value">24И0001 (демо)</span>
              </div>
              <div className="detail-row">
                <span className="detail-label">Группа</span>
                <span className="detail-value">ЭФБО-13-24</span>
              </div>
              <div className="detail-row">
                <span className="detail-label">Направление подготовки</span>
                <span className="detail-value">09.03.04 Программная инженерия</span>
              </div>
              <div className="detail-row">
                <span className="detail-label">Выпускающее подразделение</span>
                <span className="detail-value">Кафедра индустриального программирования</span>
              </div>
              <div className="detail-row">
                <span className="detail-label">Вышестоящее подразделение</span>
                <span className="detail-value">ИПТИП</span>
              </div>
            </div>
          </div>

          <div className="detail-panel">
            <h2 className="detail-section-title">Контакты для связи</h2>
            <div className="detail-rows">
              <div className="detail-row">
                <span className="detail-label">Куратор</span>
                <a href="mailto:curator@edu.mirea.ru" className="detail-link-btn">
                  Куратор группы (демо) <MailOutlined style={{ fontSize: 12 }} />
                </a>
              </div>
            </div>
          </div>
        </div>

        <div className="detail-panel">
          <div className="detail-panel-head">
            <h2 className="detail-section-title" style={{ margin: 0 }}>
              Список группы ({GROUP_ROSTER_DEMO.length})
            </h2>
            <button type="button" className="pulse-btn" onClick={handleCopy}>
              {copied ? <CheckOutlined style={{ color: '#49aa19' }} /> : <CopyOutlined />}
              <span>{copied ? 'Скопировано' : 'Копировать'}</span>
            </button>
          </div>

          <div className="roster-list">
            {GROUP_ROSTER_DEMO.map((st) => (
              <div key={st.id} className="roster-row">
                <span className="roster-name">
                  <span className="roster-num">{st.num}.</span> {st.name}
                  {st.isStarosta && (
                    <span
                      className="lesson-type-pill is-lk"
                      style={{ marginLeft: 8, height: 20, fontSize: 11, padding: '0 8px' }}
                    >
                      Староста
                    </span>
                  )}
                </span>
                <a href={`mailto:${st.email}`} className="detail-link-btn" style={{ fontSize: 12 }}>
                  <MailOutlined />
                </a>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
