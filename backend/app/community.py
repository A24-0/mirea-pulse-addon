import re
from typing import Literal

from fastapi import APIRouter, Cookie, Depends, Header, HTTPException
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
    demo = user.get("authSource") == "demo" or not group
    parts = (user.get("displayName") or "").split() or ["Студент"]
    label = parts[0] + "".join(" " + word[0] + "." for word in parts[1:3])
    db.execute(text("""
        INSERT INTO community_profiles(student,label,cohort) VALUES (:id,:label,:cohort)
        ON CONFLICT(student) DO UPDATE SET label=excluded.label,cohort=excluded.cohort
        WHERE (community_profiles.label,community_profiles.cohort) IS DISTINCT FROM
              (excluded.label,excluded.cohort)
    """), dict(id=user["id"], label=label, cohort=("demo:" if demo else "live:") + (stream or user["id"])))
    return user["id"]


@router.get("/rating")
def rating(user=Depends(member), db=Depends(connection)):
    cohort = db.scalar(text("SELECT cohort FROM community_profiles WHERE student=:u"), {"u": user})
    rows = db.execute(text("""
        SELECT label AS name, p.student=:u AS me, sum(coalesce(c.points,0)) AS score,
               count(*) AS results, rank() OVER(ORDER BY sum(coalesce(c.points,0)) DESC) AS place
        FROM community_profiles p JOIN certificates c USING(student)
        WHERE p.cohort=:cohort AND c.status='approved'
        GROUP BY p.student,p.label ORDER BY place,label
    """), dict(u=user, cohort=cohort)).mappings().all()
    return dict(title=cohort.split(":", 1)[1], rows=rows)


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
        members=rows("""SELECT m.student AS id,label AS name FROM team_members m
            JOIN community_profiles p USING(student) WHERE team=:team ORDER BY label"""),
        messages=rows("""SELECT * FROM (
            SELECT id,team,label AS name,author=:u AS me,body,sent,
                   row_number() OVER(PARTITION BY team ORDER BY id DESC) AS pos
            FROM team_messages JOIN community_profiles ON author=student
            WHERE event_id=:e AND split_part(cohort,':',1)=:space AND (team IS NULL OR team=:team)
            ) recent WHERE pos<=80 ORDER BY id"""),
        tasks=rows("""SELECT t.id,t.title,t.done,t.due,m.student AS assignee,s.id AS "stageId",s.title AS stage,s.due_at AS deadline,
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
        valid = execute("""SELECT 1 FROM stages s
            JOIN team_members m ON m.event_id=s.event_id
            JOIN events e ON e.id=s.event_id
            WHERE s.event_id=:e AND s.id=:stage AND m.team=:team AND m.student=:assignee
            AND :due<=e.ends_at AND (s.due_at IS NULL OR :due<=s.due_at) AND :due>now()""")
        if not valid.first():
            raise HTTPException(422, "Выберите участника команды и будущий срок до окончания этапа")
        if data.target is None:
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
