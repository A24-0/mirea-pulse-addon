from alembic import op

revision = "001"
down_revision = None


def upgrade():
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.execute("""
    CREATE TABLE events (
        id text PRIMARY KEY, title text NOT NULL, description text NOT NULL,
        organizer text NOT NULL, source text NOT NULL CHECK (source LIKE 'https://%'),
        registration text, ends_at timestamptz NOT NULL,
        subjects text[] NOT NULL, embedding vector(1024)
    )
    """)
    op.execute("""
    CREATE TABLE stages (
        event_id text REFERENCES events, id text, title text NOT NULL,
        due_at timestamptz, PRIMARY KEY (event_id,id)
    )
    """)


def downgrade():
    op.execute("DROP TABLE stages, events")
