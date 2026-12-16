package httpapi

import (
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

type standing struct {
	Name  string `json:"name"`
	Me    bool   `json:"me"`
	Score int    `json:"score"`
	Place int    `json:"place"`
}

var practiceTitle = regexp.MustCompile(`(?i)(^|[^а-яёa-z])(пр([^а-яёa-z]|$)|пз([^а-яёa-z]|$)|практ(ик|ич)|лаборатор|лр([^а-яёa-z]|$)|practice|lab\b)`)

func weekStart(now time.Time, offset int) time.Time {
	m := now.In(config.MoscowLoc)
	return time.Date(m.Year(), m.Month(), m.Day()-(int(m.Weekday())+6)%7-7*offset, 0, 0, 0, 0, config.MoscowLoc)
}

func (s *Server) weekly(w http.ResponseWriter, r *http.Request) {
	u, _ := currentUser(r)
	if u.GroupTitle == "" || u.Role == domain.RoleOfficer {
		s.writeError(w, 403, "NO_GROUP", "Нужна учебная группа")
		return
	}
	offset := 0
	if raw := r.URL.Query().Get("back"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 || n > 52 {
			s.writeError(w, 400, "WEEK", "Недопустимая неделя")
			return
		}
		offset = n
	}
	now := s.nowFn()
	start := weekStart(now, offset)
	end := start.AddDate(0, 0, 7)
	ctx := r.Context()
	fail := func() { s.writeError(w, 500, "RATING", "Не удалось загрузить рейтинг") }
	people, err := s.store.ListGroupStudents(ctx, u.GroupTitle, u.AuthSource == domain.AuthSourceDemo)
	if err != nil {
		fail()
		return
	}
	deadlines, err := s.store.ListGroupDeadlines(ctx, u.GroupTitle)
	if err != nil {
		fail()
		return
	}
	works := map[string]domain.AlignedDeadline{}
	for _, d := range deadlines {
		if d.Kind == "assign" && d.SdoDueAt != nil && !d.IsStaleSdoDue && practiceTitle.MatchString(d.Title) && strings.HasPrefix(d.SdoModID, "demo-") == (u.AuthSource == domain.AuthSourceDemo) {
			works[d.SdoModID] = d
		}
	}
	rows := []standing{}
	for _, person := range people {
		subs, err := s.store.ListStudentSubmissions(ctx, person.ID)
		if err != nil {
			fail()
			return
		}
		parts := strings.Fields(person.DisplayName)
		name := "Студент"
		if len(parts) > 0 {
			name = parts[0]
			parts = parts[1:]
		}
		for _, part := range parts {
			name += fmt.Sprintf(" %c.", []rune(part)[0])
		}
		row := standing{Name: name, Me: person.ID == u.ID}
		for _, sub := range subs {
			d, ok := works[sub.SdoModID]
			if !ok || sub.CourseID != d.CourseID || sub.SubmittedAt == nil || sub.SubmittedAt.Before(start) || !sub.SubmittedAt.Before(end) {
				continue
			}
			act := domain.SdoActivity{SdoModID: sub.SdoModID, SubmittedAt: sub.SubmittedAt, SdoDueAt: d.SdoDueAt, IsSubmitted: sub.IsSubmitted, AnswerStatus: sub.AnswerStatus}
			if domain.EligibleForSubmissionXP(act, now) {
				row.Score++
			}
		}
		rows = append(rows, row)
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Score > rows[j].Score })
	for i := range rows {
		rows[i].Place = i + 1
		if i > 0 && rows[i].Score == rows[i-1].Score {
			rows[i].Place = rows[i-1].Place
		}
	}
	s.writeJSON(w, 200, map[string]any{"title": u.GroupTitle, "start": start.Format("02.01.2006"), "end": end.AddDate(0, 0, -1).Format("02.01.2006"), "rows": rows})
}
