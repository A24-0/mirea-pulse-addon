package httpapi

import "net/http"

// Personal progress is calculated exclusively from the authenticated user's
// durable reward ledger. Other students' results are never queried or returned.
func (s *Server) handleGetPersonalGamification(w http.ResponseWriter, r *http.Request) {
	user, _ := currentUser(r)
	rewards, err := s.store.ListSubmissionXP(r.Context(), user.ID)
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
