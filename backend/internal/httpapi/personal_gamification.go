package httpapi

import (
	"context"
	"net/http"
	"pulse-backend/internal/client/sdo"
	"pulse-backend/internal/domain"
)

func (s *Server) studentRewards(ctx context.Context, user domain.User) (map[string]int, error) {
	if user.AuthSource != domain.AuthSourceDemo {
		return s.store.ListSubmissionXP(ctx, user.ID)
	}
	rewards := map[string]int{}
	if s.cfg.OnTimeSubmissionXP <= 0 {
		return rewards, nil
	}
	now := s.nowFn()
	submissions, err := s.store.ListStudentSubmissions(ctx, user.ID)
	if err != nil {
		return nil, err
	}
	byID := map[string]domain.StudentSubmission{}
	for _, sub := range submissions {
		byID[sub.SdoModID] = sub
	}
	for _, act := range sdo.FallbackSdoActivities("", now) {
		sub, ok := byID[act.SdoModID]
		if !ok || sub.CourseID != act.CourseID {
			continue
		}
		act.SubmittedAt, act.IsSubmitted, act.AnswerStatus = sub.SubmittedAt, sub.IsSubmitted, sub.AnswerStatus
		if domain.EligibleForSubmissionXP(act, now) {
			rewards[act.SdoModID] = s.cfg.OnTimeSubmissionXP
		}
	}
	return rewards, nil
}

func (s *Server) handleGetPersonalGamification(w http.ResponseWriter, r *http.Request) {
	user, _ := currentUser(r)
	rewards, err := s.studentRewards(r.Context(), user)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "ERR_STORAGE", "Не удалось загрузить личный прогресс")
		return
	}
	total := 0
	for _, amount := range rewards {
		total += amount
	}
	step := s.cfg.XPPerLevel
	if step <= 0 {
		step = 100
	}
	s.writeJSON(w, http.StatusOK, map[string]any{
		"totalXp":             total,
		"level":               total/step + 1,
		"xpInLevel":           total % step,
		"xpPerLevel":          step,
		"xpRemaining":         step - total%step,
		"rewardedAssignments": len(rewards),
		"dataSource":          string(user.AuthSource),
	})
}
