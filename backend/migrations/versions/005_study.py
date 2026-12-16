from alembic import op

revision = "005"
down_revision = "004"


def upgrade():
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    for table in [
        """study_courses (
            moodle_course_id bigint PRIMARY KEY,
            subject_name text NOT NULL,
            status text NOT NULL DEFAULT 'ready',
            progress_pct int NOT NULL DEFAULT 0,
            stage_message text NOT NULL DEFAULT '',
            content_hash text NOT NULL DEFAULT '',
            source_count int NOT NULL DEFAULT 0,
            quick_ref_md text NOT NULL DEFAULT '',
            exam_traps_json jsonb NOT NULL DEFAULT '[]'::jsonb,
            warning_text text NOT NULL DEFAULT '',
            is_demo boolean NOT NULL DEFAULT false,
            last_synced_at timestamptz,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )""",
        """study_group_courses (
            group_title text NOT NULL,
            moodle_course_id bigint NOT NULL REFERENCES study_courses(moodle_course_id) ON DELETE CASCADE,
            discovered_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (group_title, moodle_course_id)
        )""",
        """study_sources (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            moodle_course_id bigint NOT NULL REFERENCES study_courses(moodle_course_id) ON DELETE CASCADE,
            moodle_mod_id text NOT NULL,
            section_name text NOT NULL DEFAULT '',
            title text NOT NULL,
            source_kind text NOT NULL DEFAULT 'html',
            sdo_url text NOT NULL,
            content_hash text NOT NULL,
            char_count int NOT NULL DEFAULT 0,
            parse_status text NOT NULL DEFAULT 'ok',
            updated_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (moodle_course_id, moodle_mod_id)
        )""",
        """study_chunks (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            moodle_course_id bigint NOT NULL REFERENCES study_courses(moodle_course_id) ON DELETE CASCADE,
            source_id bigint NOT NULL REFERENCES study_sources(id) ON DELETE CASCADE,
            chunk_index int NOT NULL,
            locator_json jsonb NOT NULL DEFAULT '{}'::jsonb,
            chunk_text text NOT NULL,
            embedding vector(1024),
            UNIQUE (source_id, chunk_index)
        )""",
        """study_chapters (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            moodle_course_id bigint NOT NULL REFERENCES study_courses(moodle_course_id) ON DELETE CASCADE,
            position int NOT NULL,
            title text NOT NULL,
            overview text NOT NULL DEFAULT '',
            est_minutes int NOT NULL DEFAULT 10,
            lesson_md text NOT NULL DEFAULT '',
            summary_md text NOT NULL DEFAULT '',
            flashcards_json jsonb NOT NULL DEFAULT '[]'::jsonb,
            citations_json jsonb NOT NULL DEFAULT '[]'::jsonb,
            UNIQUE (moodle_course_id, position)
        )""",
        """study_questions (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            chapter_id bigint NOT NULL REFERENCES study_chapters(id) ON DELETE CASCADE,
            concept_key text NOT NULL,
            concept_title text NOT NULL,
            question_type text NOT NULL DEFAULT 'recall',
            difficulty text NOT NULL DEFAULT 'medium',
            stem text NOT NULL,
            options_json jsonb NOT NULL DEFAULT '[]'::jsonb,
            correct_id text NOT NULL,
            hint text NOT NULL DEFAULT '',
            explanation text NOT NULL DEFAULT '',
            verified_quote text NOT NULL DEFAULT '',
            source_title text NOT NULL DEFAULT '',
            source_url text NOT NULL DEFAULT '',
            locator_json jsonb NOT NULL DEFAULT '{}'::jsonb
        )""",
        """student_chapter_progress (
            student_key text NOT NULL,
            user_id text NOT NULL,
            chapter_id bigint NOT NULL REFERENCES study_chapters(id) ON DELETE CASCADE,
            status text NOT NULL DEFAULT 'unlocked',
            best_score_pct int NOT NULL DEFAULT 0,
            attempts_count int NOT NULL DEFAULT 0,
            distinct_pass_days jsonb NOT NULL DEFAULT '[]'::jsonb,
            last_attempt_at timestamptz,
            PRIMARY KEY (student_key, chapter_id)
        )""",
        """student_concept_state (
            student_key text NOT NULL,
            moodle_course_id bigint NOT NULL REFERENCES study_courses(moodle_course_id) ON DELETE CASCADE,
            concept_key text NOT NULL,
            concept_title text NOT NULL,
            attempts int NOT NULL DEFAULT 0,
            correct_count int NOT NULL DEFAULT 0,
            status text NOT NULL DEFAULT 'unmeasured',
            error_note text NOT NULL DEFAULT '',
            interval_days double precision NOT NULL DEFAULT 1.0,
            ease double precision NOT NULL DEFAULT 2.5,
            streak int NOT NULL DEFAULT 0,
            lapses int NOT NULL DEFAULT 0,
            due_at timestamptz,
            last_review_at timestamptz,
            PRIMARY KEY (student_key, moodle_course_id, concept_key)
        )""",
        """student_quiz_attempts (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            idempotency_key text UNIQUE,
            student_key text NOT NULL,
            user_id text NOT NULL,
            moodle_course_id bigint NOT NULL REFERENCES study_courses(moodle_course_id) ON DELETE CASCADE,
            chapter_id bigint REFERENCES study_chapters(id) ON DELETE CASCADE,
            mode text NOT NULL DEFAULT 'chapter_quiz',
            answers_json jsonb NOT NULL DEFAULT '{}'::jsonb,
            correct_count int NOT NULL DEFAULT 0,
            total_count int NOT NULL DEFAULT 0,
            score_pct int NOT NULL DEFAULT 0,
            xp_awarded int NOT NULL DEFAULT 0,
            created_at timestamptz NOT NULL DEFAULT now()
        )""",
        """student_study_xp (
            student_key text NOT NULL,
            user_id text NOT NULL,
            reward_kind text NOT NULL,
            entity_id text NOT NULL,
            amount int NOT NULL CHECK (amount > 0),
            awarded_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (student_key, reward_kind, entity_id)
        )""",
    ]:
        op.execute("CREATE TABLE " + table)

    op.execute("CREATE INDEX ix_study_chunks_course ON study_chunks(moodle_course_id)")
    op.execute("CREATE INDEX ix_study_questions_chapter ON study_questions(chapter_id)")
    op.execute("CREATE INDEX ix_study_concept_due ON student_concept_state(student_key, due_at)")
    op.execute("CREATE INDEX ix_study_xp_student ON student_study_xp(student_key)")


def downgrade():
    op.execute(
        "DROP TABLE student_study_xp, student_quiz_attempts, student_concept_state, "
        "student_chapter_progress, study_questions, study_chapters, study_chunks, "
        "study_sources, study_group_courses, study_courses"
    )
