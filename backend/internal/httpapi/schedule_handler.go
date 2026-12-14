package httpapi

import (
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"pulse-backend/internal/client/schedule"
	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

func (s *Server) handleScheduleSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	target := r.URL.Query().Get("target")

	items, source, err := s.schedule.Search(r.Context(), q, target)
	if err != nil {
		status, code, msg := mapDomainErrStatus(err)
		s.writeError(w, status, code, msg)
		return
	}
	if items == nil {
		items = []domain.ScheduleTarget{}
	}
	s.writeJSON(w, http.StatusOK, map[string]any{
		"items":  items,
		"source": source,
	})
}

func (s *Server) handleGetSchedule(w http.ResponseWriter, r *http.Request) {
	targetQuery := strings.TrimSpace(r.URL.Query().Get("target"))
	if targetQuery == "" {
		if user, _, ok := s.authenticateRequest(r); ok {
			if prefs, err := s.store.GetPreferences(r.Context(), user.ID, user.GroupTitle); err == nil && prefs.ActiveGroup != "" {
				targetQuery = prefs.ActiveGroup
			} else if user.GroupTitle != "" {
				targetQuery = user.GroupTitle
			}
		}
	}
	if targetQuery == "" {
		targetQuery = "ЭФБО-13-24"
	}

	from, to, err := parseDateRange(r.URL.Query().Get("from"), r.URL.Query().Get("to"), s.nowFn())
	if err != nil {
		s.writeError(w, http.StatusBadRequest, "ERR_INVALID_RANGE", err.Error())
		return
	}

	res, err := s.schedule.GetSchedule(r.Context(), targetQuery, from, to)
	if err != nil {
		status, code, msg := mapDomainErrStatus(err)
		s.writeError(w, status, code, msg)
		return
	}
	normalizeScheduleResult(&res)
	s.writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleCompareSchedule(w http.ResponseWriter, r *http.Request) {
	rawTargets := strings.TrimSpace(r.URL.Query().Get("targets"))
	if rawTargets == "" {
		s.writeError(w, http.StatusBadRequest, "ERR_INVALID_INPUT", "Укажите targets через запятую (например ЭФБО-13-24,ЭФБО-17-24)")
		return
	}

	var targets []string
	for _, p := range strings.Split(rawTargets, ",") {
		if t := strings.TrimSpace(p); t != "" {
			targets = append(targets, t)
		}
	}
	if len(targets) == 0 || len(targets) > 8 {
		s.writeError(w, http.StatusBadRequest, "ERR_INVALID_INPUT", "Укажите от 1 до 8 целей для сравнения")
		return
	}

	from, to, err := parseDateRange(r.URL.Query().Get("from"), r.URL.Query().Get("to"), s.nowFn())
	if err != nil {
		s.writeError(w, http.StatusBadRequest, "ERR_INVALID_RANGE", err.Error())
		return
	}

	results := make([]domain.ScheduleResult, len(targets))
	errs := make([]error, len(targets))
	var wg sync.WaitGroup
	for idx, targetQuery := range targets {
		wg.Add(1)
		go func(i int, tq string) {
			defer wg.Done()
			res, err := s.schedule.GetSchedule(r.Context(), tq, from, to)
			if err == nil {
				normalizeScheduleResult(&res)
			}
			results[i] = res
			errs[i] = err
		}(idx, targetQuery)
	}
	wg.Wait()

	for _, err := range errs {
		if err != nil {
			status, code, msg := mapDomainErrStatus(err)
			s.writeError(w, status, code, msg)
			return
		}
	}

	freeSlots := computeCommonFreeSlots(results, from, to)
	s.writeJSON(w, http.StatusOK, domain.ScheduleCompareResult{
		From:            from.In(config.MoscowLoc).Format("2006-01-02"),
		To:              to.In(config.MoscowLoc).Format("2006-01-02"),
		Schedules:       results,
		CommonFreeSlots: freeSlots,
	})
}

func normalizeScheduleResult(res *domain.ScheduleResult) {
	if res.Lessons == nil {
		res.Lessons = []domain.LessonItem{}
	}
	if res.LessonsByDate == nil {
		if len(res.Lessons) > 0 {
			res.LessonsByDate = schedule.GroupLessonsByDate(res.Lessons)
		} else {
			res.LessonsByDate = map[string][]domain.LessonItem{}
		}
	}
}

func computeCommonFreeSlots(schedules []domain.ScheduleResult, from, to time.Time) []domain.FreeSlot {
	busy := make(map[string]bool)
	for _, sched := range schedules {
		for _, l := range sched.Lessons {
			key := fmt.Sprintf("%s#%d", l.DateISO, l.PairNumber)
			busy[key] = true
		}
	}

	fromMSK := from.In(config.MoscowLoc)
	toMSK := to.In(config.MoscowLoc)
	startDay := time.Date(fromMSK.Year(), fromMSK.Month(), fromMSK.Day(), 0, 0, 0, 0, config.MoscowLoc)
	endDay := time.Date(toMSK.Year(), toMSK.Month(), toMSK.Day(), 0, 0, 0, 0, config.MoscowLoc)

	// Cap compare free slot scan at 31 days to keep responses fast and bounded.
	if endDay.Sub(startDay) > 31*24*time.Hour {
		endDay = startDay.AddDate(0, 0, 31)
	}

	var slots []domain.FreeSlot
	for d := startDay; !d.After(endDay); d = d.AddDate(0, 0, 1) {
		if d.Weekday() == time.Sunday {
			continue
		}
		dateISO := d.Format("2006-01-02")
		for pair := 1; pair <= 6; pair++ {
			if busy[fmt.Sprintf("%s#%d", dateISO, pair)] {
				continue
			}
			tStart, tEnd := schedule.BellSlotTimes(pair)
			slots = append(slots, domain.FreeSlot{
				DateISO:    dateISO,
				PairNumber: pair,
				TimeStart:  tStart,
				TimeEnd:    tEnd,
			})
		}
	}
	if slots == nil {
		return []domain.FreeSlot{}
	}
	return slots
}

func parseDateRange(fromRaw, toRaw string, now time.Time) (time.Time, time.Time, error) {
	nowMSK := now.In(config.MoscowLoc)
	from := time.Date(nowMSK.Year(), nowMSK.Month(), nowMSK.Day(), 0, 0, 0, 0, config.MoscowLoc).AddDate(0, 0, -3)
	to := from.AddDate(0, 0, 21)
	to = time.Date(to.Year(), to.Month(), to.Day(), 23, 59, 59, 0, config.MoscowLoc)

	if strings.TrimSpace(fromRaw) != "" {
		parsed, err := parseFlexTime(fromRaw, false)
		if err != nil {
			return time.Time{}, time.Time{}, fmt.Errorf("некорректный параметр from: %w", err)
		}
		from = parsed
	}
	if strings.TrimSpace(toRaw) != "" {
		parsed, err := parseFlexTime(toRaw, true)
		if err != nil {
			return time.Time{}, time.Time{}, fmt.Errorf("некорректный параметр to: %w", err)
		}
		to = parsed
	}
	if to.Before(from) {
		return time.Time{}, time.Time{}, fmt.Errorf("параметр to не может быть раньше from")
	}
	return from, to, nil
}

func parseFlexTime(raw string, endOfDay bool) (time.Time, error) {
	s := strings.TrimSpace(raw)
	if len(s) == 10 {
		t, err := time.ParseInLocation("2006-01-02", s, config.MoscowLoc)
		if err != nil {
			return time.Time{}, err
		}
		if endOfDay {
			return time.Date(t.Year(), t.Month(), t.Day(), 23, 59, 59, 0, config.MoscowLoc), nil
		}
		return t, nil
	}
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return time.Time{}, err
	}
	return t.In(config.MoscowLoc), nil
}
