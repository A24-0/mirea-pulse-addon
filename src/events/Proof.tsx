import { useState } from 'react';
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons';
import { api, Certificate, date, request, useApi } from './api';
import { Feedback } from './Strip';

const studentName = (key: string) =>
  ({
    'demo-student': 'Демостудент',
    'demo-efbo-13': 'Студентов А. Б.',
    'demo-efbo-17': 'Иванова М. С.',
    'demo-starosta-13': 'Смирнов А. И.',
  } as Record<string, string>)[key] ?? key;
function notify() {
  const ch = new BroadcastChannel('pulse-participation');
  ch.postMessage('certificate');
  ch.close();
}
export function Proof({
  id,
  cert,
  reload,
}: {
  id: string;
  cert?: Certificate;
  reload: () => void;
}) {
  const [file, setFile] = useState<File>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (cert)
    return (
      <div className="ev-why" role="status">
        <b>
          {cert.status === 'pending'
            ? 'Сертификат на проверке'
            : cert.status === 'approved'
              ? 'Сертификат зачтён'
              : 'Сертификат отклонён'}
        </b>
        {cert.result || 'Решение учебного отдела появится здесь.'}
        {cert.points !== null && <div>Баллы: {cert.points}</div>}
      </div>
    );
  async function send() {
    if (!file) return;
    if (file.size > 5242880) {
      setError('Размер файла превышает 5 МБ');
      return;
    }
    const form = new FormData();
    form.append('file', file);
    setBusy(true);
    setError('');
    try {
      await api('/events/' + id + '/certificates', form);
      notify();
      reload();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <div>
      <h3>Подгрузить сертификат</h3>
      <small>Тестовый PDF, PNG или JPEG до 5 МБ</small>
      <input
        aria-label="Сертификат"
        type="file"
        accept=".pdf,.png,.jpg,.jpeg"
        onChange={(e) => {
          setError('');
          setFile(e.currentTarget.files?.[0]);
        }}
      />
      <button className="pulse-btn pulse-btn-primary" disabled={!file || busy} onClick={send}>
        <UploadOutlined />
        {busy ? 'Отправляем…' : 'Отправить на проверку'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

type Notice = {
  id: string;
  dateGroup: string;
  time: string;
  title: string;
  body: string;
  targetPath: string;
};
export function Office() {
  const policy = useApi<{points: number | null}>('/staff/certificates/policy');
  const queue = useApi<Certificate[]>('/staff/certificates');
  const notices = useApi<Notice[]>('/staff/notifications');
  const [search, setSearch] = useState('');
  const filtered =
    queue.data?.filter((c) =>
      [c.title, studentName(c.student), ...c.subjects]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    ) ?? [];
  const [message, setMessage] = useState('');
  return (
    <>
      <div className="ev-row">
        <h1 className="pulse-page-title">Учебный отдел</h1>
        <button
          className="pulse-btn"
          onClick={() => {
            queue.refresh();
            notices.refresh();
          }}
        >
          Обновить
        </button>
      </div>
      <small>Демо · сотрудник учебного отдела</small>
      {message && (
        <p className="ev-why" role="status">
          {message}
        </p>
      )}
      <div className="ev-detail">
        <section>
          <h2>Проверка сертификатов · {queue.data?.length ?? 0}</h2>
          {!!queue.data?.length && (
            <input
              type="search"
              aria-label="Поиск заявок"
              placeholder="Студент, мероприятие или предмет"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
          {!queue.data || queue.error ? (
            <Feedback {...queue} />
          ) : filtered.length ? (
            filtered.map((c) => (
              <Review
                key={c.id}
                c={c}
                standard={policy.data?.points ?? null}
                done={() => {
                  setMessage('Решение сохранено. Студент увидит его в карточке мероприятия.');
                  queue.refresh();
                }}
              />
            ))
          ) : (
            <p>{queue.data.length ? 'Заявок по этому запросу нет' : 'Нет заявок на проверку'}</p>
          )}
        </section>
        <aside>
          <h2>Уведомления об участии</h2>
          {!notices.data || notices.error ? (
            <Feedback {...notices} />
          ) : notices.data.length ? (
            notices.data.map((n) => (
              <div key={n.id} className="ev-notice">
                <b>{n.title}</b>
                <div>
                  {n.body.replace(/^(demo-[a-z0-9-]+) /, (_, key) => studentName(key) + ' ')}
                </div>
                <small>
                  {n.dateGroup} · {n.time} МСК
                </small>
              </div>
            ))
          ) : (
            <p>Новых уведомлений пока нет.</p>
          )}
        </aside>
      </div>
    </>
  );
}
const drafts = new Map<number, { reject: boolean; points?: string; result: string }>();
function Review({ c, done, standard }: { c: Certificate; done: () => void; standard: number | null }) {
  const [draft, setDraft] = useState(
    () => drafts.get(c.id) ?? { reject: false, result: '' },
  );
  const { reject } = draft;
  const amount = draft.points ?? (standard === null ? '' : String(standard));
  const [confirm, setConfirm] = useState(false);
  function edit(changes: Partial<typeof draft>) {
    setConfirm(false);
    const next = { ...draft, ...changes };
    drafts.set(c.id, next);
    setDraft(next);
  }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const url = '/staff/certificates/' + c.id;
  async function download() {
    try {
      const res = await request(url + '/file');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'Сертификат-' + c.id + '.' + blob.type.split('/')[1];
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        const result = String(values.get('result')).trim();
        if (!result) {
          setError('Укажите результат проверки');
          return;
        }
        if (!confirm) {
          setError('');
          setConfirm(true);
          return;
        }
        setBusy(true);
        setError('');
        try {
          await api(url + '/decision', {
            status: reject ? 'rejected' : 'approved',
            result,
            points: reject ? 0 : Number(amount),
          });
          drafts.delete(c.id);
          notify();
          done();
        } catch (e) {
          setError((e as Error).message);
          setBusy(false);
        }
      }}
    >
      <div className="ev-review-name">
        <span>Заявка № {c.id}</span>
        <b>На проверке</b>
      </div>
      <h3>{c.title}</h3>
      <small>
        {studentName(c.student)} · {date(c.submittedAt)} МСК
      </small>
      <p>{c.subjects.join(' · ')}</p>
      <button type="button" className="pulse-btn" onClick={download}>
        <DownloadOutlined />
        Скачать сертификат
      </button>
      <label>
        Решение
        <select
          value={reject ? 'no' : 'yes'}
          onChange={(e) => edit({ reject: e.target.value === 'no' })}
        >
          <option value="yes">Зачесть</option>
          <option value="no">Отклонить</option>
        </select>
      </label>
      {!reject && standard !== null && <small>По настройкам учебного отдела · {standard} баллов. Начисление после подтверждения.</small>}
      {!reject && (
        <label>
          Баллы
          <input
            value={amount}
            onChange={(e) => edit({ points: e.target.value })}
            name="points"
            type="number"
            min="0"
            max="10000"
            required
          />
        </label>
      )}
      <label>
        Комментарий студенту
        <textarea
          value={draft.result}
          onChange={(e) => edit({ result: e.target.value })}
          placeholder={reject ? 'Объясните причину отказа' : 'Укажите, за что зачтён результат'}
          name="result"
          required
          maxLength={1000}
        />
      </label>
      {confirm && <div className="ev-decision" role="status">
        <b>{studentName(c.student)} · {reject ? 'Отклонить заявку' : 'Зачесть баллы · ' + amount}</b>
        <p>{draft.result}</p>
        <small>После подтверждения изменить решение нельзя.</small>
        <button type="button" className="ev-link" disabled={busy} onClick={() => setConfirm(false)}>Вернуться к правке</button>
      </div>}
      <button className="pulse-btn pulse-btn-primary" disabled={busy}>
        {busy ? 'Сохраняем…' : confirm ? 'Подтвердить решение' : 'Проверить решение'}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
