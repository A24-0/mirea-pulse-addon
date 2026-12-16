import re
from urllib.parse import quote
from typing import Literal

from fastapi import APIRouter, Cookie, Depends, Header, HTTPException, Form, Response, UploadFile
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from sqlalchemy import text

from .db import connection
from .roles import identity

router = APIRouter(prefix="/community")


def member(x_api_key: str = Header(""), authorization: str = Header(""),
           pulse_session: str | None = Cookie(None), db=Depends(connection)):
    user = identity(x_api_key, "student", authorization, pulse_session, profile=True)
    if isinstance(user, str):
        user = dict(id=user)
    group = (user.get("groupTitle") or "").strip().upper()
    stream = re.sub(r"-\d+-(\d{2,4})$", r"-\1", group)
    demo = user.get("authSource") == "demo"
    space = "demo:" if demo else "live:" if group else "local:"
    parts = (user.get("displayName") or "").split() or ["Студент"]
    label = parts[0] + "".join(" " + word[0] + "." for word in parts[1:3])
    db.execute(text("""
        INSERT INTO community_profiles(student,label,cohort) VALUES (:id,:label,:cohort)
        ON CONFLICT(student) DO UPDATE SET label=excluded.label,cohort=excluded.cohort
        WHERE (community_profiles.label,community_profiles.cohort) IS DISTINCT FROM
              (excluded.label,excluded.cohort)
    """), dict(id=user["id"], label=label, cohort=space + (stream or user["id"])))
    return user["id"]


@router.get("/rating")
def rating(user=Depends(member), db=Depends(connection)):
    cohort = db.scalar(text("SELECT cohort FROM community_profiles WHERE student=:u"), {"u": user})
    rows = db.execute(text("""
        WITH confirmed AS (
            SELECT p.student, p.label, coalesce(c.points,0) AS points
            FROM community_profiles p JOIN certificates c USING(student)
            WHERE p.cohort=:cohort AND c.status='approved'
            UNION ALL
            SELECT id, name, value FROM (VALUES
                ('sample-1','Соколова А. В.',10), ('sample-1','Соколова А. В.',5),
                ('sample-1','Соколова А. В.',5), ('sample-2','Ким М. О.',10),
                ('sample-2','Ким М. О.',5), ('sample-3','Орлов И. С.',10),
                ('sample-4','Лебедева В. А.',5), ('sample-4','Лебедева В. А.',5),
                ('sample-5','Волков Д. П.',5)
            ) AS examples(id,name,value) WHERE :demo
        )
        SELECT label AS name, student=:u AS me, sum(points) AS score,
               count(*) AS results, rank() OVER(ORDER BY sum(points) DESC) AS place
        FROM confirmed GROUP BY student,label ORDER BY place,label
    """), dict(u=user, cohort=cohort, demo=cohort.startswith("demo:"))).mappings().all()
    return dict(title=cohort.split(":", 1)[1], rows=rows, demo=cohort.startswith("demo:"))


class Action(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    action: Literal["create", "join", "leave", "message", "task", "toggle", "remove"]
    title: str = Field("", max_length=100)
    body: str = Field("", max_length=1000)
    target: int | None = None
    private: bool = False
    stage: str = Field("", max_length=200)
    assignee: str = Field("", max_length=250)
    due: AwareDatetime | None = None
    done: bool = False


def context(db, event, user, write=False):
    p = dict(e=event, u=user)
    if write:
        db.execute(text("SELECT id FROM events WHERE id=:e FOR UPDATE"), p)
    row = db.execute(text("""
        SELECT t.team, e.ends_at>now() AS active FROM participation p
        JOIN events e ON p.event_id=e.id LEFT JOIN team_members t USING(student,event_id)
        WHERE p.student=:u AND p.event_id=:e
    """), p).first()
    if not row:
        raise HTTPException(403, "Сначала отметьте участие")
    if write and not row.active:
        raise HTTPException(409, "Мероприятие завершено")
    space = db.scalar(text("SELECT split_part(cohort,':',1) FROM community_profiles WHERE student=:u"), p)
    return {**p, "team": row.team, "space": space}


@router.get("/{event}/room")
def room(event: str, user=Depends(member), db=Depends(connection)):
    p = context(db, event, user)

    def rows(sql):
        return db.execute(text(sql), p).mappings().all()

    return dict(
        team=p["team"],
        teams=rows("""SELECT t.id,title,description,count(*) AS size FROM teams t
            JOIN team_members m ON m.team=t.id JOIN community_profiles p ON p.student=m.student
            WHERE t.event_id=:e AND split_part(p.cohort,':',1)=:space GROUP BY t.id ORDER BY t.id"""),
        members=rows("""SELECT m.student AS id,label AS name,m.student=:u AS me FROM team_members m
            JOIN community_profiles p USING(student) WHERE team=:team ORDER BY label"""),
        messages=rows("""SELECT * FROM (
            SELECT id,team,label AS name,author=:u AS me,body,sent,filename,octet_length(content) AS bytes,
                   row_number() OVER(PARTITION BY team ORDER BY id DESC) AS pos
            FROM team_messages JOIN community_profiles ON author=student
            LEFT JOIN chat_attachments ON message=id
            WHERE event_id=:e AND split_part(cohort,':',1)=:space AND (team IS NULL OR team=:team)
            ) recent WHERE pos<=80 ORDER BY id"""),
        tasks=rows("""SELECT t.id,t.title,t.done,t.due,m.student AS assignee,s.id AS "stageId",CASE WHEN t.stage='' THEN 'Всё мероприятие' ELSE s.title END AS stage,s.due_at AS deadline,
            CASE WHEN m.student IS NULL THEN 'Нужен ответственный' ELSE p.label END AS name
            FROM team_tasks t LEFT JOIN stages s ON s.id=t.stage AND s.event_id=:e
            LEFT JOIN team_members m ON m.team=t.team AND m.student=t.assignee
            LEFT JOIN community_profiles p ON p.student=m.student
            WHERE t.team=:team ORDER BY t.done,t.due,t.id"""),
    )


@router.post("/{event}/room")
def change(event: str, data: Action, user=Depends(member), db=Depends(connection)):
    p = {**context(db, event, user, True), **data.model_dump()}
    act = data.action

    def execute(sql):
        return db.execute(text(sql), p)

    if act == "message":
        if not data.body or (data.private and not p["team"]):
            raise HTTPException(422, "Проверьте канал и текст сообщения")
        if not data.private:
            p["team"] = None
        team_cond = "team IS NULL" if p["team"] is None else "team=:team"
        dup = execute(f"""SELECT 1 FROM team_messages
            WHERE event_id=:e AND author=:u AND body=:body
              AND {team_cond}
              AND sent >= now() - interval '5 seconds'
            LIMIT 1""").first()
        if not dup:
            execute("INSERT INTO team_messages(event_id,team,author,body) VALUES (:e,:team,:u,:body)")
    elif act in ("join", "create"):
        if p["team"]:
            raise HTTPException(409, "Вы уже в команде")
        if act == "create":
            if not data.title:
                raise HTTPException(422, "Введите название команды")
            p["team"] = execute("""INSERT INTO teams(event_id,title,description) VALUES (:e,:title,:body)
                ON CONFLICT DO NOTHING RETURNING id""").scalar()
        else:
            p["team"] = execute("""SELECT team FROM team_members JOIN community_profiles USING(student)
                WHERE event_id=:e AND split_part(cohort,':',1)=:space
                AND team=:target LIMIT 1""").scalar()
        if not p["team"]:
            raise HTTPException(409, "Название занято или команда недоступна")
        execute("INSERT INTO team_members(student,event_id,team) VALUES (:u,:e,:team)")
    elif not p["team"]:
        raise HTTPException(403, "Вступите в команду")
    elif act == "leave":
        execute("DELETE FROM team_members WHERE event_id=:e AND student=:u")
        execute("DELETE FROM teams WHERE id=:team AND NOT EXISTS (SELECT 1 FROM team_members WHERE team=:team)")
    elif act == "task":
        if not data.title or not data.due:
            raise HTTPException(422, "Укажите задачу и срок")
        if not execute("SELECT 1 FROM team_members WHERE team=:team AND student=:assignee").first():
            raise HTTPException(422, "Выберите ответственного из команды")
        limits = execute("""SELECT now() AS current_time_msk, least(e.ends_at,s.due_at) AS cutoff
            FROM events e LEFT JOIN stages s ON s.event_id=e.id AND s.id=:stage
            WHERE e.id=:e AND (:stage='' OR s.id IS NOT NULL)""").first()
        if not limits:
            raise HTTPException(422, "Этап больше недоступен")
        if data.due <= limits.current_time_msk:
            raise HTTPException(422, "Срок уже прошёл. Выберите будущее время по Москве")
        if data.due > limits.cutoff:
            raise HTTPException(422, "Задача должна завершиться до окончания этапа или мероприятия")
        if data.target is None:
            dup_task = execute("""SELECT 1 FROM team_tasks
                WHERE team=:team AND stage=:stage AND title=:title AND assignee=:assignee AND due=:due
                LIMIT 1""").first()
            if not dup_task:
                execute("""INSERT INTO team_tasks(team,stage,title,assignee,due)
                    VALUES (:team,:stage,:title,:assignee,:due)""")
        elif not execute("""UPDATE team_tasks SET stage=:stage,title=:title,assignee=:assignee,due=:due
                WHERE team=:team AND id=:target""").rowcount:
            raise HTTPException(404, "Задача не найдена")
    else:
        sql = "DELETE FROM team_tasks" if act == "remove" else "UPDATE team_tasks SET done=:done"
        if not execute(sql + " WHERE id=:target AND team=:team").rowcount:
            raise HTTPException(404, "Задача не найдена")
    return {"ok": True}

@router.post("/{event}/room/files", status_code=201)
def attach(event: str, file: UploadFile, private: bool = Form(...), body: str = Form("", max_length=1000),
           user=Depends(member), db=Depends(connection)):
    p = context(db, event, user, True)
    if private and not p["team"]:
        raise HTTPException(403, "Вступите в команду")
    name = re.sub(r"[\\/\x00-\x1f]", "_", file.filename or "").strip()[:180]
    if not name or "." not in name or name.rsplit(".", 1)[-1].lower() not in {
        "pdf", "docx", "xlsx", "pptx", "csv", "txt", "md", "zip", "png", "jpg", "jpeg", "webp"
    }:
        raise HTTPException(422, "Выберите документ, изображение или ZIP")
    content = file.file.read(10485761)
    if not content or len(content) > 10485760:
        raise HTTPException(422, "Файл должен быть непустым и не больше 10 МБ")
    key = db.scalar(text("""INSERT INTO team_messages(event_id,team,author,body)
        VALUES (:e,:team,:u,:body) RETURNING id"""),
        {**p, "team": p["team"] if private else None, "body": body.strip()})
    db.execute(text("INSERT INTO chat_attachments VALUES (:id,:name,:content)"),
               dict(id=key, name=name, content=content))
    return {"id": key}


@router.get("/{event}/room/files/{key}")
def download(event: str, key: int, user=Depends(member), db=Depends(connection)):
    p = context(db, event, user)
    row = db.execute(text("""SELECT filename,content FROM team_messages m
        JOIN chat_attachments a ON a.message=m.id JOIN community_profiles p ON p.student=m.author
        WHERE m.event_id=:e AND m.id=:key AND (m.team IS NULL OR m.team=:team)
        AND split_part(p.cohort,':',1)=:space"""), {**p, "key": key}).first()
    if not row:
        raise HTTPException(404, "Файл не найден")
    return Response(bytes(row.content), media_type="application/octet-stream", headers={
        "Content-Disposition": "attachment; filename*=UTF-8''" + quote(row.filename, safe=""),
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    })


@router.get("/my-tasks")
def my_tasks(user=Depends(member), db=Depends(connection)):
    return db.execute(text("""
        SELECT t.id, t.title, t.due, m.event_id AS "eventId"
        FROM team_members m JOIN team_tasks t ON t.team=m.team AND t.assignee=m.student
        JOIN participation p ON p.student=m.student AND p.event_id=m.event_id
        WHERE m.student=:student AND NOT t.done ORDER BY t.due,t.id
    """), {"student": user}).mappings().all()
