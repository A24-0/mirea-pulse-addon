import React, { useMemo, useState } from 'react';
import {
  ArrowLeftOutlined,
  CheckOutlined,
  CopyOutlined,
  CrownOutlined,
  DownOutlined,
  MailOutlined,
  UpOutlined,
} from '@ant-design/icons';
import { GROUP_ROSTER_DEMO } from '../data/pulseData';
import { GroupStudent, User } from '../types';

interface GroupViewProps {
  isMobile?: boolean;
  user: User | null;
  activeGroup: string;
  onBack?: () => void;
}

export const GroupView: React.FC<GroupViewProps> = ({
  isMobile = false,
  user,
  activeGroup,
  onBack,
}) => {
  const [copied, setCopied] = useState(false);
  const [infoOpen, setInfoOpen] = useState(true);
  const [contactsOpen, setContactsOpen] = useState(true);

  const studentCode = user?.studentCode || '00Д0000';

  const roster: GroupStudent[] = useMemo(() => {
    return GROUP_ROSTER_DEMO.map((st, idx) => {
      if (idx === 0 && user) {
        return {
          ...st,
          name: user.displayName,
          email: user.email || st.email,
          isStarosta: user.role === 'starosta',
        };
      }
      return st;
    });
  }, [user]);

  const handleCopy = async () => {
    const text = roster.map((s) => `${s.num}. ${s.name}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (isMobile) {
    return (
      <div className="m-page-pad">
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
          <h1 className="m-page-title">Учебная группа</h1>
        </div>

        <div className="m-collapse-card">
          <button
            type="button"
            className="m-collapse-head"
            onClick={() => setInfoOpen((v) => !v)}
          >
            <span>Информация об обучении</span>
            {infoOpen ? <UpOutlined style={{ fontSize: 12 }} /> : <DownOutlined style={{ fontSize: 12 }} />}
          </button>
          {infoOpen && (
            <div className="m-collapse-body">
              <div className="m-info-stack">
                <div className="m-info-field">
                  <span className="m-info-label">Мой шифр</span>
                  <div className="m-info-val">{studentCode}</div>
                </div>
                <div className="m-info-field">
                  <span className="m-info-label">Группа</span>
                  <div className="m-info-val">{activeGroup}</div>
                </div>
                <div className="m-info-field">
                  <span className="m-info-label">Направление подготовки</span>
                  <div className="m-info-val">
                    09.03.02 Информационные системы и технологии
                  </div>
                </div>
                <div className="m-info-field">
                  <span className="m-info-label">Выпускающее подразделение</span>
                  <div className="m-info-val">Кафедра индустриального программирования</div>
                </div>
                <div className="m-info-field">
                  <span className="m-info-label">Вышестоящее подразделение</span>
                  <div className="m-info-val">ИПТИП</div>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="m-collapse-card">
          <button
            type="button"
            className="m-collapse-head"
            onClick={() => setContactsOpen((v) => !v)}
          >
            <span>Контакты для связи</span>
            {contactsOpen ? <UpOutlined style={{ fontSize: 12 }} /> : <DownOutlined style={{ fontSize: 12 }} />}
          </button>
          {contactsOpen && (
            <div className="m-collapse-body">
              <div className="m-info-field">
                <span className="m-info-label">Куратор</span>
                <a href="mailto:curator@edu.mirea.ru" className="detail-link-btn" style={{ marginTop: 4 }}>
                  curator@edu.mirea.ru <MailOutlined style={{ fontSize: 12 }} />
                </a>
              </div>
            </div>
          )}
        </div>

        <div className="m-section-card">
          <div className="detail-panel-head">
            <h2 className="detail-section-title" style={{ margin: 0 }}>
              Список группы ({roster.length})
            </h2>
            <button type="button" className="pulse-btn" onClick={handleCopy}>
              {copied ? <CheckOutlined style={{ color: '#49aa19' }} /> : <CopyOutlined />}
              <span>{copied ? 'Скопировано' : 'Копировать'}</span>
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {roster.map((st) => (
              <div key={st.id} className="m-student-cell">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="roster-num">{st.num}</span>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>{st.name}</span>
                  {st.isStarosta && (
                    <span className="m-crown-badge">
                      <CrownOutlined /> Староста
                    </span>
                  )}
                </div>
                <div style={{ marginTop: 4, paddingLeft: 18 }}>
                  <a href={`mailto:${st.email}`} className="detail-link-btn" style={{ fontSize: 13 }}>
                    {st.email}
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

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
                <span className="detail-value">{studentCode}</span>
              </div>
              <div className="detail-row">
                <span className="detail-label">Группа</span>
                <span className="detail-value">{activeGroup}</span>
              </div>
              <div className="detail-row">
                <span className="detail-label">Направление подготовки</span>
                <span className="detail-value">09.03.02 Информационные системы и технологии</span>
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
                  curator@edu.mirea.ru <MailOutlined style={{ fontSize: 12 }} />
                </a>
              </div>
            </div>
          </div>
        </div>

        <div className="detail-panel">
          <div className="detail-panel-head">
            <h2 className="detail-section-title" style={{ margin: 0 }}>
              Список группы ({roster.length})
            </h2>
            <button type="button" className="pulse-btn" onClick={handleCopy}>
              {copied ? <CheckOutlined style={{ color: '#49aa19' }} /> : <CopyOutlined />}
              <span>{copied ? 'Скопировано' : 'Копировать'}</span>
            </button>
          </div>

          <div className="roster-list">
            {roster.map((st) => (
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
