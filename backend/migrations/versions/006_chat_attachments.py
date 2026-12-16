from alembic import op

revision = "006"
down_revision = "005"


def upgrade():
    op.execute("""CREATE TABLE chat_attachments (
        message bigint PRIMARY KEY REFERENCES team_messages(id) ON DELETE CASCADE,
        filename text NOT NULL, content bytea NOT NULL,
        CHECK(octet_length(content) BETWEEN 1 AND 10485760)
    )""")


def downgrade():
    op.execute("DROP TABLE chat_attachments")
