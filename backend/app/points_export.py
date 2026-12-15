import json

from sqlalchemy import text

from .db import engine


def approved(db):
    rows = db.execute(text("""
        SELECT c.id, c.student, c.event_id, c.points, c.reviewed_at
        FROM certificates c JOIN community_profiles p USING(student)
        JOIN events e ON e.id=c.event_id
        WHERE c.status='approved' AND c.points>0 AND c.reviewed_at IS NOT NULL
          AND p.cohort LIKE 'live:%' AND e.source NOT LIKE 'https://example.org/%'
        ORDER BY c.id
    """))
    for row in rows:
        yield dict(key=f"pulse-certificate-{row.id}", student=row.student,
                   event=row.event_id, points=row.points, reviewedAt=row.reviewed_at.isoformat())


if __name__ == "__main__":
    with engine.connect() as conn:
        for record in approved(conn):
            print(json.dumps(record, ensure_ascii=False))
