package httpapi

import (
	"net/http"
	"strings"

	"pulse-backend/internal/domain"
)

func (s *Server) handleGetPreferences(w http.ResponseWriter, r *http.Request) {
	user, _ := currentUser(r)
	prefs, err := s.store.GetPreferences(r.Context(), user.ID, user.GroupTitle)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "ERR_STORE", "Не удалось прочитать настройки профиля")
		return
	}
	s.writeJSON(w, http.StatusOK, map[string]any{
		"preferences": prefs,
	})
}

func (s *Server) handleUpdatePreferences(w http.ResponseWriter, r *http.Request) {
	user, _ := currentUser(r)
	var patch domain.PreferencesPatch
	if err := s.decodeJSON(r, &patch); err != nil {
		s.writeError(w, http.StatusBadRequest, "ERR_INVALID_JSON", "Некорректный JSON настроек")
		return
	}

	if patch.CalendarMode != nil {
		switch *patch.CalendarMode {
		case domain.CalendarModeScheduleAndDeadlines, domain.CalendarModeDeadlinesOnly:
		default:
			s.writeError(w, http.StatusBadRequest, "ERR_INVALID_INPUT", "Недопустимый calendarMode (допустимо schedule_and_deadlines или deadlines_only)")
			return
		}
	}

	if patch.DeadlinePeriod != nil {
		days, isAll, ok := domain.ParseDeadlinePeriod(string(*patch.DeadlinePeriod))
		if !ok || isAll {
			s.writeError(w, http.StatusBadRequest, "ERR_INVALID_INPUT", "Недопустимый deadlinePeriod (допустимо today или <N>d от 1 до 365)")
			return
		}
		normalized := domain.PeriodCodeForDays(days)
		patch.DeadlinePeriod = &normalized
	}

	if patch.PeriodDays != nil {
		daysList := *patch.PeriodDays
		if len(daysList) != 3 {
			s.writeError(w, http.StatusBadRequest, "ERR_INVALID_INPUT", "periodDays должен содержать ровно 3 значения от 1 до 365")
			return
		}
		seen := make(map[int]struct{}, 3)
		for _, v := range daysList {
			if v < 1 || v > 365 {
				s.writeError(w, http.StatusBadRequest, "ERR_INVALID_INPUT", "Все значения periodDays должны быть в диапазоне от 1 до 365")
				return
			}
			if _, dup := seen[v]; dup {
				s.writeError(w, http.StatusBadRequest, "ERR_INVALID_INPUT", "Значения periodDays не должны повторяться")
				return
			}
			seen[v] = struct{}{}
		}
	}

	if patch.ActiveGroup != nil && strings.TrimSpace(*patch.ActiveGroup) == "" {
		s.writeError(w, http.StatusBadRequest, "ERR_INVALID_INPUT", "activeGroup не может быть пустым")
		return
	}

	updated, err := s.store.UpdatePreferences(r.Context(), user.ID, user.GroupTitle, patch)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "ERR_STORE", "Не удалось сохранить настройки профиля")
		return
	}
	s.writeJSON(w, http.StatusOK, map[string]any{
		"preferences": updated,
	})
}
