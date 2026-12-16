from alembic import op

revision = "002"
down_revision = "001"


def upgrade():
    op.execute("""
    CREATE TABLE participation (
        student text, event_id text REFERENCES events,
        joined_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(student,event_id)
    )""")
    op.execute("""
    CREATE TABLE notifications (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        student text, event_id text, unread boolean DEFAULT true,
        UNIQUE (student,event_id),
        FOREIGN KEY (student,event_id) REFERENCES participation
    )""")


def downgrade():
    op.execute("DROP TABLE notifications, participation")
