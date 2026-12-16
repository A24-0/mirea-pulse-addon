import React from 'react';
import {
  AndroidOutlined,
  ArrowLeftOutlined,
  IdcardOutlined,
  MobileOutlined,
} from '@ant-design/icons';
import { User } from '../types';

interface DigitalPassViewProps {
  user: User | null;
  activeGroup: string;
  onBack: () => void;
}

export const DigitalPassView: React.FC<DigitalPassViewProps> = ({
  user,
  activeGroup,
  onBack,
}) => {
  const displayName = user?.displayName || 'Гость (Демо)';
  const studentCode = user?.studentCode || '00Д0000';

  return (
    <div className="pulse-card">
      <div className="pulse-card-header" style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className="pulse-back-icon-btn"
            onClick={onBack}
            aria-label="Назад"
          >
            <ArrowLeftOutlined />
          </button>
          <h1 className="pulse-page-title">NFC-пропуск</h1>
        </div>
      </div>

      <div className="detail-two-col">
        <div className="detail-panel digital-pass-hero">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <IdcardOutlined style={{ color: 'var(--ant-color-primary)', fontSize: 18 }} />
            <h2 className="detail-section-title" style={{ margin: 0 }}>
              Данные пропуска
            </h2>
          </div>

          <div className="detail-rows">
            <div className="detail-row">
              <span className="detail-label">Студент</span>
              <span className="detail-value">{displayName}</span>
            </div>
            <div className="detail-row">
              <span className="detail-label">Шифр</span>
              <span className="detail-value digital-pass-code">
                {studentCode} ({activeGroup})
              </span>
            </div>
            <div className="detail-row">
              <span className="detail-label">Статус</span>
              <span className="nfc-status-pill">
                <span className="nfc-status-dot" aria-hidden="true" />
                <span>{user ? 'Активный' : 'Демо-режим'}</span>
              </span>
            </div>
          </div>
        </div>

        <div className="detail-panel digital-pass-info-card">
          <h2 className="detail-section-title">К вашему аккаунту привязан активный пропуск</h2>
          <p style={{ margin: '0 0 20px', color: 'var(--ant-color-text-secondary)', fontSize: 14 }}>
            Подключите электронную версию пропуска, чтобы использовать ваше устройство для прохода в
            университет.
          </p>

          <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 600 }}>Установка приложения</h3>
          <p style={{ margin: '0 0 18px', color: 'var(--ant-color-text-secondary)', fontSize: 14 }}>
            Функция NFC поддерживается большинством{' '}
            <span style={{ color: 'var(--pulse-success-text)', fontWeight: 500 }}>
              <AndroidOutlined /> Android
            </span>
            -устройств. Для её использования скачайте приложение из магазина.
          </p>

          <a
            href="https://www.rustore.ru/catalog/app/ru.mirea.pulse"
            target="_blank"
            rel="noreferrer"
            className="rustore-badge"
          >
            <MobileOutlined style={{ fontSize: 22 }} />
            <div>
              <div style={{ fontSize: 11, opacity: 0.75, lineHeight: 1.2 }}>Скачать из</div>
              <div style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.2 }}>RuStore</div>
            </div>
          </a>
        </div>
      </div>
    </div>
  );
};
