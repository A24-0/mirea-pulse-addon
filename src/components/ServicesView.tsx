import React from 'react';
import {
  BankOutlined,
  BulbOutlined,
  CloudOutlined,
  DesktopOutlined,
  FileTextOutlined,
  QuestionCircleOutlined,
  ReadOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { QUICK_SERVICES } from '../data/quickServices';

interface ServicesViewProps {
  savedSchedulesCount: number;
  onNavigate: (path: string) => void;
}

const DIGITAL_UNIVERSITY = [
  { title: 'ЛКС', url: 'https://lk.mirea.ru/', icon: <UserOutlined /> },
  { title: 'Облачное хранилище', url: 'https://cloud.mirea.ru/', icon: <CloudOutlined /> },
  { title: 'Учебный портал дист. обучения', url: 'https://online-edu.mirea.ru/', icon: <DesktopOutlined /> },
  { title: 'Информационный библиотечный центр', url: 'https://ibc.mirea.ru/', icon: <ReadOutlined /> },
  { title: 'Сервис инициативных идей студентов', url: 'https://vote.mirea.ru/', icon: <BulbOutlined /> },
  { title: 'Справочник студента', url: 'https://student.mirea.ru/help/', icon: <QuestionCircleOutlined /> },
  { title: 'Студенческий офис', url: 'https://student.mirea.ru/services/', icon: <TeamOutlined /> },
  { title: 'Фонд целевого капитала', url: 'https://fund.mirea.ru/', icon: <BankOutlined /> },
  { title: 'Воинская обязанность', url: 'https://ump.mirea.ru/', icon: <SafetyCertificateOutlined /> },
];

export const ServicesView: React.FC<ServicesViewProps> = ({
  savedSchedulesCount,
  onNavigate,
}) => {
  return (
    <div className="pulse-card">
      <div className="pulse-card-header" style={{ marginBottom: 20 }}>
        <h1 className="pulse-page-title">Сервисы</h1>
      </div>

      <div className="services-grid">
        {QUICK_SERVICES.map((srv) => {
          const badge = srv.id === 'my-schedule' && savedSchedulesCount > 0 ? savedSchedulesCount : undefined;
          return (
            <div key={srv.id} className="service-card-wrap">
              {badge !== undefined && <span className="service-card-badge">{badge}</span>}
              <button
                type="button"
                className="service-card-gradient"
                style={{ background: srv.gradient, width: '100%' }}
                onClick={() => onNavigate(srv.path)}
              >
                <span className="service-card-mini-icon">{srv.icon}</span>
                <span className="service-card-watermark">{srv.icon}</span>
                <h3 className="service-card-title">{srv.title}</h3>
              </button>
            </div>
          );
        })}
      </div>

      <div className="services-section-divider">
        <h2 className="services-section-title">Цифровой университет</h2>

        <div className="services-grid">
          {DIGITAL_UNIVERSITY.map((item) => (
            <a
              key={item.title}
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="service-card-outline"
            >
              <span className="service-outline-art">
                {item.icon || <FileTextOutlined />}
              </span>
              <h3 className="service-outline-title">{item.title}</h3>
            </a>
          ))}
        </div>
      </div>
    </div>
  );
};
