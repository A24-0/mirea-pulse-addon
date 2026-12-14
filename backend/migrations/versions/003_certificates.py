from alembic import op

revision = "003"
down_revision = "002"


def upgrade():
    op.execute("""
    CREATE TABLE certificates (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        student text NOT NULL, event_id text NOT NULL,
        content bytea NOT NULL, mime text NOT NULL,
        submitted_at timestamptz NOT NULL DEFAULT now(),
        status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
        result text, points integer CHECK(points >= 0), reviewer text, reviewed_at timestamptz,
        FOREIGN KEY(student,event_id) REFERENCES participation,
        UNIQUE(student,event_id)
    )""")


def downgrade():
    op.execute("DROP TABLE certificates")
