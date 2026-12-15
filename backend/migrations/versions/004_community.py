from alembic import op

revision = "004"
down_revision = "003"


def upgrade():
    for table in [
        """community_profiles (
            student text PRIMARY KEY, label text NOT NULL, cohort text NOT NULL
        )""",
        """teams (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            event_id text REFERENCES events NOT NULL, title text NOT NULL,
            description text NOT NULL, UNIQUE(event_id,id), UNIQUE(event_id,title)
        )""",
        """team_members (
            student text NOT NULL, event_id text NOT NULL, team bigint NOT NULL,
            PRIMARY KEY(student,event_id),
            FOREIGN KEY(student,event_id) REFERENCES participation ON DELETE CASCADE,
            FOREIGN KEY(event_id,team) REFERENCES teams(event_id,id) ON DELETE CASCADE
        )""",
        """team_messages (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            event_id text NOT NULL REFERENCES events, team bigint,
            author text NOT NULL, body text NOT NULL, sent timestamptz NOT NULL DEFAULT now(),
            FOREIGN KEY(event_id,team) REFERENCES teams(event_id,id) ON DELETE CASCADE
        )""",
        """team_tasks (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            team bigint NOT NULL REFERENCES teams ON DELETE CASCADE, stage text NOT NULL,
            title text NOT NULL, assignee text NOT NULL, due timestamptz NOT NULL,
            done boolean NOT NULL DEFAULT false
        )""",
    ]:
        op.execute("CREATE TABLE " + table)
    op.execute("CREATE INDEX team_chat ON team_messages(event_id,team,id)")
    op.execute("CREATE INDEX team_plan ON team_tasks(team,due)")
    op.execute("CREATE INDEX stream_profiles ON community_profiles(cohort)")


def downgrade():
    op.execute("DROP TABLE team_tasks,team_messages,team_members,teams,community_profiles")
