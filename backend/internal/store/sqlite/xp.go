package sqlite

import (
	"context"
	"strings"
	"time"

	"pulse-backend/internal/domain"
)

// AwardSubmissionXP accepts server-collected SDO data only. The unique ledger
// survives submission cache replacement, restarts and reward policy changes.
func (s *Store) AwardSubmissionXP(ctx context.Context, userID string, activities []domain.SdoActivity, amount int, now time.Time) error {
	uid := strings.TrimSpace(userID)
	if uid == "" || amount < 0 {
		return domain.ErrInvalidInput
	}
	if amount == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, act := range activities {
		if !eligibleForSubmissionXP(act, now) {
			continue
		}
		_, err = tx.ExecContext(ctx, `
INSERT INTO submission_xp (user_id, sdo_mod_id, course_id, amount, submitted_at, due_at, awarded_at)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(user_id, sdo_mod_id) DO NOTHING`,
			uid, strings.TrimSpace(act.SdoModID), act.CourseID, amount,
			act.SubmittedAt.UTC().Format(time.RFC3339Nano),
			act.SdoDueAt.UTC().Format(time.RFC3339Nano),
			now.UTC().Format(time.RFC3339Nano))
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}

func eligibleForSubmissionXP(act domain.SdoActivity, now time.Time) bool {
	if strings.TrimSpace(act.SdoModID) == "" || act.SubmittedAt == nil || act.SdoDueAt == nil {
		return false
	}
	if act.SubmittedAt.IsZero() || act.SdoDueAt.IsZero() || act.SubmittedAt.After(*act.SdoDueAt) || act.SubmittedAt.After(now) {
		return false
	}
	return act.IsSubmitted || domain.IsActiveSubmissionStatus(act.AnswerStatus) || domain.IsQuizFinishedStatus(act.AnswerStatus)
}

func (s *Store) ListSubmissionXP(ctx context.Context, userID string) (map[string]int, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT sdo_mod_id, amount FROM submission_xp WHERE user_id = ?`, strings.TrimSpace(userID))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]int)
	for rows.Next() {
		var id string
		var amount int
		if err := rows.Scan(&id, &amount); err != nil {
			return nil, err
		}
		out[id] = amount
	}
	return out, rows.Err()
}
