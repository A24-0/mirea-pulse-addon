import { useState } from 'react';
import { CheckCircleOutlined, DownOutlined, LockOutlined, TrophyOutlined } from '@ant-design/icons';
import './Rewards.css';

export function Rewards({ count, study, level }: { count: number; study: number; level: number }) {
  const [open, setOpen] = useState(false);
  const items = [
    { title: 'Первый шаг', hint: 'Сдать первую работу в срок', done: count >= 1 },
    { title: 'В ритме', hint: 'Сдать 3 работы в срок', done: count >= 3 },
    { title: 'Точно в срок', hint: 'Сдать 5 работ в срок', done: count >= 5 },
    { title: 'Эрудит', hint: 'Получить XP за самопроверку', done: study > 0 },
    { title: 'Новая высота', hint: 'Достичь 2-го уровня', done: level >= 2 },
  ];
  const earned = items.filter(item => item.done).length;
  return (
    <div className="profile-awards">
      <button
        type="button"
        aria-label={`Достижения: ${earned} из ${items.length}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <TrophyOutlined />
        Достижения
        <span className="profile-awards-count">{earned} из {items.length}</span>
        <DownOutlined />
      </button>
      {open && (
        <ul>
          {items.map(({ title, hint, done }) => (
            <li key={title}>
              {done ? <CheckCircleOutlined aria-label="Получено" /> : <LockOutlined aria-label="Закрыто" />}
              <span>{title}<small>{hint}</small></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
