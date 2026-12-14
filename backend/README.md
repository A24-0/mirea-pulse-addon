# Пульс МИРЭА · API мероприятий

Из каталога backend запустите демостенд на localhost. Сохраните DB_PASSWORD для повторного запуска с тем же томом. Используйте буквы и цифры.

```sh
export DB_PASSWORD=$(openssl rand -hex 20)
export PULSE_DEMO=1
docker compose up -d --build --wait
docker compose exec api python -m app.import_events demo.json
curl http://localhost:8000/health
```

[Интерактивная документация](http://localhost:8000/docs) описывает параметры и тела запросов. Пример содержит вымышленные сведения. Для согласованных источников подготовьте JSON по структуре demo.json. Импорт заменяет список этапов каждого указанного события целиком. Сохраняйте id при изменении даты. Время передавайте с часовым поясом. Сбор публикаций с сайтов вручную. Регистрация у организатора по registration остаётся отдельным действием.

## Проверка от лица студента

В локальном деморежиме используйте заголовок X-API-Key со значением demo-student или demo-staff. Без PULSE_DEMO=1 демонстрационные ключи отключены. Для нескольких тестовых пользователей задайте PULSE_USERS в формате student:идентификатор:ключ,staff:идентификатор:ключ с разными ключами. Это тестовые роли до интеграции с вузом. Используйте только синтетические данные.

1. GET /api/events?subject=Программирование и GET /api/events/data-lab возвращают каталог и этапы. Пример актуален до марта 2027 года.
2. POST /api/events/data-lab/participation дважды возвращает created сначала true, затем false. Сотрудник видит одну запись в GET /api/staff/notifications. Доставка внутренняя.
   DELETE /api/events/data-lab/participation отменяет активное участие и убирает его сроки и уведомление.
3. Для календаря используйте GET /api/me/milestones. Сопоставляйте данные по eventId и stageId, обновляйте dueAt, удаляйте исчезнувшие элементы при полной синхронизации. Этап без даты остаётся только в карточке. Измените дату в JSON и повторите импорт.
4. Для проверки сертификата после регистрации переместите ends_at в прошлое и повторите импорт. POST /api/events/data-lab/certificates принимает multipart-поле file до 5 МиБ. Проверяются MIME и сигнатура PDF, PNG или JPEG. Файл хранится в PostgreSQL. Проверки подлинности документа нет.
5. Сотрудник открывает GET /api/staff/certificates и скачивает /api/staff/certificates/{id}/file. POST /api/staff/certificates/{id}/decision принимает {"status":"approved","result":"Зачтено","points":5} либо {"status":"rejected","result":"Нужна подпись"}. Вместо явного points можно настроить PULSE_DEFAULT_POINTS. Без обоих значений баллы при одобрении остаются null. Итог доступен через GET /api/me/certificates. Повторное решение отклоняется. Записи в СДО и начисления XP нет.

## Подбор мероприятий

Установите в локальной Ollama модели bge-m3 и qwen2.5:3b. Для запуска вне Docker адрес по умолчанию http://127.0.0.1:11434. Для контейнера проверьте доступность Ollama через host.docker.internal. Передайте направление и названия дисциплин из DisciplineItem.title повторяющимися параметрами subjects. Подбор не требует персональных данных.

```sh
curl -G http://localhost:8000/api/me/recommendations -H 'X-API-Key: demo-student' --data-urlencode 'direction=Информатика' --data-urlencode 'subjects=Базы данных'
```

BGE-M3 используется для семантического поиска. Qwen выбирает основания рекомендации из подготовленных вариантов. API проверяет выбор и возвращает только подтверждённые формулировки. При недоступности моделей остаётся подбор по интересам и дисциплинам. Параметр interests можно передавать несколько раз.


## Локальная разработка

Нужны Python 3.12 и PostgreSQL с расширением vector. Задайте DATABASE_URL и TEST_DATABASE_URL для разных баз в формате postgresql+psycopg://user:password@localhost/db. Имя тестовой БД заканчивается на _test.

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
DATABASE_URL="$TEST_DATABASE_URL" alembic upgrade head
python -m pytest -q
uvicorn app.main:app
```

Тесты откатывают изменения после каждого сценария и подменяют модель. Реальный подбор проверяется отдельно командой выше.
