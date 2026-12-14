import { BankOutlined, UserOutlined, RightOutlined } from '@ant-design/icons';
import { feed, office, Go, isStaff } from './api';

export function EventRole({ go }: { go: Go }) {
  const staff = isStaff();
  function switchTo(role: 'staff' | 'student') {
    sessionStorage.setItem('pulse.events.role', role);
    go(role === 'staff' ? office : feed);
  }
  return (
    <section className="ev ev-role">
      <div>
        <h2>Мероприятия</h2>
        <small>Демо · выберите роль для этой вкладки</small>
      </div>
      <div className="ev-switch">
        <button className="pulse-btn" aria-pressed={!staff} onClick={() => switchTo('student')}>
          <UserOutlined />
          Студент
        </button>
        <button className="pulse-btn" aria-pressed={staff} onClick={() => switchTo('staff')}>
          <BankOutlined />
          Учебный отдел
        </button>
      </div>
    </section>
  );
}
export function StaffLink({ go }: { go: Go }) {
  return (
    <section className="ev ev-strip">
      <button className="ev-mini" onClick={() => go(office)}>
        <BankOutlined />
        Проверка сертификатов
        <RightOutlined />
      </button>
    </section>
  );
}
