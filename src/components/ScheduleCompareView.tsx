import React, { useState } from 'react';
import { SwapOutlined } from '@ant-design/icons';

const COMPARE_SLOTS = [
  { day: 'Пн', pair: '1 пара (09:00)', a: 'Компьютерный дизайн (ПР)', b: 'Свободно' },
  { day: 'Пн', pair: '3 пара (12:40)', a: 'Свободно', b: 'Свободно' },
  { day: 'Ср', pair: '1 пара (09:00)', a: 'Инструменты девопс (ПР)', b: 'Инструменты девопс (ПР)' },
  { day: 'Ср', pair: '5 пара (16:20)', a: 'Свободно', b: 'Свободно' },
  { day: 'Чт', pair: '1 пара (09:00)', a: 'СПО (ПР)', b: 'Программирование корпоративных систем (ПР)' },
  { day: 'Сб', pair: '3 пара (12:40)', a: 'Фреймворки (ПР)', b: 'Свободно' },
];

const OPTIONS = ['ЭФБО-13-24', 'ЭФБО-17-24', 'Гиматдинов Д. М.'];

export const ScheduleCompareView: React.FC = () => {
  const [leftGroup, setLeftGroup] = useState(OPTIONS[0]);
  const [rightGroup, setRightGroup] = useState(OPTIONS[1]);

  return (
    <div className="pulse-card">
      <div className="pulse-card-header" style={{ flexWrap: 'wrap' }}>
        <h1 className="pulse-page-title">Сравнение расписаний</h1>
        <div className="pulse-header-actions" style={{ flexWrap: 'wrap' }}>
          <select
            className="pulse-select"
            value={leftGroup}
            onChange={(e) => setLeftGroup(e.target.value)}
          >
            {OPTIONS.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
          <SwapOutlined style={{ color: 'rgba(255,255,255,0.45)' }} />
          <select
            className="pulse-select"
            value={rightGroup}
            onChange={(e) => setRightGroup(e.target.value)}
          >
            {OPTIONS.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table className="pulse-table">
          <thead>
            <tr>
              <th>День / Пара</th>
              <th>{leftGroup}</th>
              <th>{rightGroup}</th>
              <th>Статус</th>
            </tr>
          </thead>
          <tbody>
            {COMPARE_SLOTS.map((slot) => {
              const bothFree = slot.a === 'Свободно' && slot.b === 'Свободно';
              return (
                <tr key={`${slot.day}-${slot.pair}`}>
                  <td>
                    <strong>{slot.day}</strong> · {slot.pair}
                  </td>
                  <td>{slot.a}</td>
                  <td>{slot.b}</td>
                  <td>
                    {bothFree ? (
                      <span className="lesson-type-pill is-pr" style={{ backgroundColor: '#49aa19' }}>
                        Общее окно
                      </span>
                    ) : (
                      <span className="lesson-pair-pill">Занято</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
