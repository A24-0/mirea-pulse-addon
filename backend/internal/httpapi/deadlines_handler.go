package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"pulse-backend/internal/aligner"
	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

type sdoSyncRequest struct {
	Group         string  `json:"group,omitempty"`
	CourseIDs     []int64 `json:"courseIds,omitempty"`
	MoodleSession string  `json:"moodleSession,omitempty"`
	Now           string  `json:"now,omitempty"`
}

type groupDeadlinesSyncOutput struct {
	Deadlines  []domain.AlignedDeadline
	Activities []domain.SdoActivity
	CacheMeta  domain.GroupDeadlineCacheMeta
}

func (s *Server) handleGetDeadlines(w http.ResponseWriter, r *http.Request) {
	var authUser domain.User
	var authSess domain.Session
	var isAuth bool
	if u, sess, ok := s.authenticateRequest(r); ok {
		authUser, authSess, isAuth = u, sess, true
	}

	group := strings.TrimSpace(r.URL.Query().Get("group"))
	period := strings.TrimSpace(r.URL.Query().Get("period"))

	if isAuth {
		if prefs, err := s.store.GetPreferences(r.Context(), authUser.ID, authUser.GroupTitle); err == nil {
			if group == "" {
				group = prefs.ActiveGroup
			}
			if period == "" {
				period = string(prefs.DeadlinePeriod)
			}
		}
		if group == "" {
			group = authUser.GroupTitle
		}
	}

	if group == "" {
		group = "ЭФБО-13-24"
	}
	if period == "" {
		period = string(domain.DeadlinePeriod7D)
	}

	days, isAll, ok := domain.ParseDeadlinePeriod(period)
	if !ok {
		s.writeError(w, http.StatusBadRequest, "ERR_INVALID_PERIOD", "Недопустимый period (допустимо today, all или <N>d от 1 до 365)")
		return
	}
	period = strings.ToLower(strings.TrimSpace(period))

	now := s.nowFn()
	if nowParam := strings.TrimSpace(r.URL.Query().Get("now")); nowParam != "" {
		parsed, err := parseFlexTime(nowParam, false)
		if err != nil {
			s.writeError(w, http.StatusBadRequest, "ERR_INVALID_NOW", "Некорректный формат now (ожидается RFC3339 или YYYY-MM-DD)")
			return
		}
		now = parsed
	}
	nowMSK := now.In(config.MoscowLoc)

	var moodleSession string
	if isAuth && canUseUserMoodleSession(authUser, group) {
		moodleSession = authSess.MoodleSession
	}

	stored, freshActs, cacheMeta, err := s.ensureGroupDeadlines(r.Context(), group, moodleSession, nil, nowMSK, false)
	if err != nil {
		status, code, msg := mapDomainErrStatus(err)
		s.writeError(w, status, code, msg)
		return
	}

	var studentSummary *domain.StudentSubmissionSummary
	if isAuth {
		if freshActs != nil && strings.TrimSpace(moodleSession) != "" {
			if err := s.saveStudentSubmissionsFromActivities(r.Context(), authUser.ID, cacheMeta.Group, cacheMeta.Source, freshActs, nowMSK); err != nil {
				s.logger.Warn("save_student_submissions_failed", "userId", authUser.ID, "err", err)
			}
		} else {
			if err := s.ensureStudentSubmissions(r.Context(), authUser, moodleSession, group, nowMSK, false); err != nil {
				if errors.Is(err, domain.ErrSessionExpired) {
					status, code, msg := mapDomainErrStatus(err)
					s.writeError(w, status, code, msg)
					return
				}
				s.logger.Warn("ensure_student_submissions_failed", "userId", authUser.ID, "err", err)
			}
		}
		subs, _ := s.store.ListStudentSubmissions(r.Context(), authUser.ID)
		stored = overlayStudentSubmissions(stored, subs, nowMSK)
		var syncedAt *time.Time
		if syncMeta, found, err := s.store.GetStudentSubmissionSync(r.Context(), authUser.ID); err == nil && found {
			t := syncMeta.SyncedAt
			syncedAt = &t
		}
		studentSummary = computeStudentSummary(authUser.ID, group, stored, syncedAt)
	} else {
		stored = overlayStudentSubmissions(stored, nil, nowMSK)
	}

	startOfToday := time.Date(nowMSK.Year(), nowMSK.Month(), nowMSK.Day(), 0, 0, 0, 0, config.MoscowLoc)
	var windowEnd time.Time
	if !isAll {
		windowEnd = startOfToday.AddDate(0, 0, days)
	}

	filtered := make([]domain.AlignedDeadline, 0, len(stored))
	undatedCount := 0
	for _, d := range stored {
		if d.EffectiveDueAt == nil {
			undatedCount++
			continue
		}
		effMSK := d.EffectiveDueAt.In(config.MoscowLoc)
		d.Status = recomputeStatus(d.IsSubmitted, d.SubmittedAt, effMSK, nowMSK)

		if !isAll {
			if effMSK.Before(startOfToday) || !effMSK.Before(windowEnd) {
				continue
			}
		}
		filtered = append(filtered, d)
	}

	sort.Slice(filtered, func(i, j int) bool {
		if !filtered[i].EffectiveDueAt.Equal(*filtered[j].EffectiveDueAt) {
			return filtered[i].EffectiveDueAt.Before(*filtered[j].EffectiveDueAt)
		}
		return filtered[i].Title < filtered[j].Title
	})

	var windowEndStr string
	if !windowEnd.IsZero() {
		windowEndStr = windowEnd.Add(-time.Second).Format(time.RFC3339)
	}

	resp := map[string]any{
		"group":        group,
		"period":       period,
		"now":          nowMSK.Format(time.RFC3339),
		"windowStart":  startOfToday.Format(time.RFC3339),
		"windowEnd":    windowEndStr,
		"deadlines":    filtered,
		"totalCount":   len(filtered),
		"undatedCount": undatedCount,
		"cache":        cacheMeta,
	}
	if studentSummary != nil {
		resp["studentSummary"] = studentSummary
	}
	s.writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleSdoSync(w http.ResponseWriter, r *http.Request) {
	var req sdoSyncRequest
	if r.Body != nil {
		if err := s.decodeJSON(r, &req); err != nil && !errors.Is(err, io.EOF) {
			s.writeError(w, http.StatusBadRequest, "ERR_INVALID_JSON", "Некорректный JSON запроса синхронизации")
			return
		}
	}

	explicitMoodleSession := strings.TrimSpace(req.MoodleSession)
	moodleSession := explicitMoodleSession
	group := strings.TrimSpace(req.Group)

	var authUser domain.User
	var authSess domain.Session
	var isAuth bool
	if u, sess, ok := s.authenticateRequest(r); ok {
		authUser, authSess, isAuth = u, sess, true
		if group == "" {
			if prefs, err := s.store.GetPreferences(r.Context(), u.ID, u.GroupTitle); err == nil && prefs.ActiveGroup != "" {
				group = prefs.ActiveGroup
			} else {
				group = u.GroupTitle
			}
		}
	}

	if group == "" {
		group = "ЭФБО-13-24"
	}

	if isAuth && strings.TrimSpace(authUser.GroupTitle) != "" &&
		!strings.EqualFold(group, strings.TrimSpace(authUser.GroupTitle)) &&
		explicitMoodleSession == "" {
		s.writeError(
			w,
			http.StatusForbidden,
			"ERR_GROUP_MISMATCH",
			fmt.Sprintf("Ваша сессия СДО привязана к группе %s. Для живой синхронизации СДО группы %s войдите под студентом этой группы.", authUser.GroupTitle, group),
		)
		return
	}

	if moodleSession == "" && isAuth && canUseUserMoodleSession(authUser, group) {
		moodleSession = authSess.MoodleSession
	}
	// Personal rewards must use the identity verified at login, never a
	// replacement cookie supplied to this shared synchronization endpoint.
	if isAuth && explicitMoodleSession != "" && explicitMoodleSession != authSess.MoodleSession {
		s.writeError(w, http.StatusForbidden, "ERR_SESSION_MISMATCH", "Для смены аккаунта СДО войдите заново")
		return
	}

	now := s.nowFn()
	if strings.TrimSpace(req.Now) != "" {
		parsed, err := parseFlexTime(req.Now, false)
		if err != nil {
			s.writeError(w, http.StatusBadRequest, "ERR_INVALID_NOW", "Некорректный формат now")
			return
		}
		now = parsed
	}

	nowMSK := now.In(config.MoscowLoc)
	deadlines, freshActs, cacheMeta, err := s.ensureGroupDeadlines(r.Context(), group, moodleSession, req.CourseIDs, nowMSK, true)
	if err != nil {
		status, code, msg := mapDomainErrStatus(err)
		s.writeError(w, status, code, msg)
		return
	}

	var studentSummary *domain.StudentSubmissionSummary
	if isAuth {
		if freshActs != nil && strings.TrimSpace(moodleSession) != "" {
			if err := s.saveStudentSubmissionsFromActivities(r.Context(), authUser.ID, cacheMeta.Group, cacheMeta.Source, freshActs, nowMSK); err != nil {
				s.logger.Warn("save_student_submissions_on_sync_failed", "userId", authUser.ID, "err", err)
				s.writeError(w, http.StatusInternalServerError, "ERR_SUBMISSION_SYNC", "Не удалось сохранить сдачи и XP")
				return
			}
		} else if authUser.AuthSource == domain.AuthSourceDemo {
			_ = s.ensureStudentSubmissions(r.Context(), authUser, "", group, nowMSK, false)
		}
		subs, _ := s.store.ListStudentSubmissions(r.Context(), authUser.ID)
		deadlines = overlayStudentSubmissions(deadlines, subs, nowMSK)
		var syncedAt *time.Time
		if syncMeta, found, err := s.store.GetStudentSubmissionSync(r.Context(), authUser.ID); err == nil && found {
			t := syncMeta.SyncedAt
			syncedAt = &t
		}
		studentSummary = computeStudentSummary(authUser.ID, cacheMeta.Group, deadlines, syncedAt)
	} else {
		deadlines = overlayStudentSubmissions(deadlines, nil, nowMSK)
	}

	s.writeJSON(w, http.StatusOK, domain.SyncResult{
		Group:            cacheMeta.Group,
		Source:           cacheMeta.Source,
		SyncedActivities: cacheMeta.ActivitiesCount,
		AlignedCount:     cacheMeta.AlignedCount,
		Deadlines:        deadlines,
		SyncedAt:         cacheMeta.SyncedAt,
		ContentHash:      cacheMeta.ContentHash,
		Cached:           false,
		StudentSummary:   studentSummary,
	})
}

func (s *Server) handleGetProfileSubmissions(w http.ResponseWriter, r *http.Request) {
	user, _ := currentUser(r)
	sess, _ := currentSession(r)

	group := strings.TrimSpace(r.URL.Query().Get("group"))
	if group == "" {
		if prefs, err := s.store.GetPreferences(r.Context(), user.ID, user.GroupTitle); err == nil && strings.TrimSpace(prefs.ActiveGroup) != "" {
			group = strings.TrimSpace(prefs.ActiveGroup)
		} else {
			group = strings.TrimSpace(user.GroupTitle)
		}
	}
	if group == "" {
		group = "ЭФБО-13-24"
	}

	nowMSK := s.nowFn().In(config.MoscowLoc)
	var moodleSession string
	if canUseUserMoodleSession(user, group) {
		moodleSession = sess.MoodleSession
	}

	stored, freshActs, cacheMeta, err := s.ensureGroupDeadlines(r.Context(), group, moodleSession, nil, nowMSK, false)
	if err != nil {
		status, code, msg := mapDomainErrStatus(err)
		s.writeError(w, status, code, msg)
		return
	}

	if freshActs != nil && strings.TrimSpace(moodleSession) != "" {
		if err := s.saveStudentSubmissionsFromActivities(r.Context(), user.ID, cacheMeta.Group, cacheMeta.Source, freshActs, nowMSK); err != nil {
			s.logger.Warn("save_student_submissions_profile_failed", "userId", user.ID, "err", err)
		}
	} else {
		if err := s.ensureStudentSubmissions(r.Context(), user, moodleSession, group, nowMSK, false); err != nil {
			if errors.Is(err, domain.ErrSessionExpired) {
				status, code, msg := mapDomainErrStatus(err)
				s.writeError(w, status, code, msg)
				return
			}
			s.logger.Warn("ensure_student_submissions_profile_failed", "userId", user.ID, "err", err)
		}
	}

	subs, err := s.store.ListStudentSubmissions(r.Context(), user.ID)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "ERR_STORE", "Не удалось загрузить историю сдач")
		return
	}
	if subs == nil {
		subs = []domain.StudentSubmission{}
	}

	overlaid := overlayStudentSubmissions(stored, subs, nowMSK)
	var syncedAt *time.Time
	if syncMeta, found, err := s.store.GetStudentSubmissionSync(r.Context(), user.ID); err == nil && found {
		t := syncMeta.SyncedAt
		syncedAt = &t
	}
	summary := computeStudentSummary(user.ID, group, overlaid, syncedAt)

	s.writeJSON(w, http.StatusOK, map[string]any{
		"submissions":    subs,
		"studentSummary": summary,
	})
}

func (s *Server) ensureGroupDeadlines(
	ctx context.Context,
	group string,
	moodleSession string,
	courseIDs []int64,
	nowMSK time.Time,
	forceRefresh bool,
) ([]domain.AlignedDeadline, []domain.SdoActivity, domain.GroupDeadlineCacheMeta, error) {
	group = strings.TrimSpace(group)
	moodleSession = strings.TrimSpace(moodleSession)
	wantsLive := moodleSession != ""

	if !forceRefresh {
		meta, found, metaErr := s.store.GetGroupCacheMeta(ctx, group)
		stored, listErr := s.store.ListGroupDeadlines(ctx, group)
		needsLiveUpgrade := wantsLive && meta.Source != "live"
		if metaErr == nil && listErr == nil &&
			found &&
			nowMSK.Before(meta.ExpiresAt) &&
			meta.ContentHash != "" &&
			(len(stored) > 0 || meta.Source == "live") &&
			!needsLiveUpgrade {
			meta.Cached = true
			return stored, nil, meta, nil
		}
	}

	out, err := s.syncGroupDeadlines(ctx, group, moodleSession, courseIDs, nowMSK)
	if err != nil {
		return nil, nil, domain.GroupDeadlineCacheMeta{}, err
	}
	return out.Deadlines, out.Activities, out.CacheMeta, nil
}

func (s *Server) syncGroupDeadlines(
	ctx context.Context,
	group string,
	moodleSession string,
	courseIDs []int64,
	now time.Time,
) (groupDeadlinesSyncOutput, error) {
	modeKey := "fallback"
	if strings.TrimSpace(moodleSession) != "" {
		modeKey = "live"
	}
	key := strings.ToLower(strings.TrimSpace(group)) + ":" + modeKey
	if modeKey == "live" {
		// Activities contain personal submission data. Never share an in-flight
		// result across students, even when they belong to the same group.
		sessionHash := sha256.Sum256([]byte(moodleSession))
		key += ":" + hex.EncodeToString(sessionHash[:])
	}

	return s.deadlineSyncFlight.Do(ctx, key, func(callCtx context.Context) (groupDeadlinesSyncOutput, error) {
		semStart := s.cfg.SemesterStart
		if semStart.IsZero() {
			semStart = time.Date(now.Year(), 9, 1, 0, 0, 0, 0, config.MoscowLoc)
		}
		semEnd := semStart.AddDate(0, 5, 0)

		schedRes, err := s.schedule.GetSchedule(callCtx, group, semStart, semEnd)
		if err != nil {
			return groupDeadlinesSyncOutput{}, err
		}

		canonicalGroup := strings.TrimSpace(group)
		if schedRes.Target.TargetTitle != "" {
			canonicalGroup = strings.TrimSpace(schedRes.Target.TargetTitle)
		}

		activities, source, err := s.sdo.Collect(callCtx, moodleSession, courseIDs, now)
		if err != nil {
			return groupDeadlinesSyncOutput{}, err
		}
		if source == "live" {
			if err := s.store.UpsertSdoActivities(callCtx, activities); err != nil {
				return groupDeadlinesSyncOutput{}, err
			}
		} else {
			activities = s.resolveFallbackActivitiesForSchedule(callCtx, activities, schedRes.Lessons)
		}

		aligned := stripPersonalFields(aligner.AlignGroupDeadlines(canonicalGroup, activities, schedRes.Lessons, now))
		if err := s.store.UpsertGroupDeadlines(callCtx, canonicalGroup, aligned); err != nil {
			return groupDeadlinesSyncOutput{}, err
		}
		if canonicalGroup != group {
			_ = s.store.UpsertGroupDeadlines(callCtx, group, aligned)
		}

		contentHash := computeDeadlinesContentHash(canonicalGroup, activities, aligned)
		ttl := s.cfg.ScheduleCacheTTL
		if ttl <= 0 {
			ttl = 30 * time.Minute
		}
		syncedAt := now.UTC()
		meta := domain.GroupDeadlineCacheMeta{
			Group:           canonicalGroup,
			Source:          source,
			ContentHash:     contentHash,
			Cached:          false,
			SyncedAt:        syncedAt,
			ExpiresAt:       syncedAt.Add(ttl),
			ActivitiesCount: len(activities),
			AlignedCount:    len(aligned),
		}
		if err := s.store.UpsertGroupCacheMeta(callCtx, meta); err != nil {
			return groupDeadlinesSyncOutput{}, err
		}
		if canonicalGroup != group {
			aliasMeta := meta
			aliasMeta.Group = strings.TrimSpace(group)
			_ = s.store.UpsertGroupCacheMeta(callCtx, aliasMeta)
		}

		return groupDeadlinesSyncOutput{
			Deadlines:  aligned,
			Activities: activities,
			CacheMeta:  meta,
		}, nil
	})
}

func computeDeadlinesContentHash(group string, activities []domain.SdoActivity, aligned []domain.AlignedDeadline) string {
	type hashActivity struct {
		ActivityID string `json:"activityId"`
		CourseID   int64  `json:"courseId"`
		DueAt      string `json:"dueAt,omitempty"`
	}
	type hashAligned struct {
		ActivityID        string `json:"activityId"`
		CourseID          int64  `json:"courseId"`
		DueAt             string `json:"dueAt,omitempty"`
		EffectiveDueAt    string `json:"effectiveDueAt,omitempty"`
		AlignedClassDate  string `json:"alignedClassDate,omitempty"`
		AlignedPairNumber int    `json:"alignedPairNumber,omitempty"`
		Status            string `json:"status"`
		AlignmentStrategy string `json:"alignmentStrategy"`
	}

	normActs := make([]hashActivity, 0, len(activities))
	for _, a := range activities {
		normActs = append(normActs, hashActivity{
			ActivityID: strings.TrimSpace(a.SdoModID),
			CourseID:   a.CourseID,
			DueAt:      formatOptionalUTC(a.SdoDueAt),
		})
	}
	sort.Slice(normActs, func(i, j int) bool {
		if normActs[i].CourseID != normActs[j].CourseID {
			return normActs[i].CourseID < normActs[j].CourseID
		}
		if normActs[i].ActivityID != normActs[j].ActivityID {
			return normActs[i].ActivityID < normActs[j].ActivityID
		}
		return normActs[i].DueAt < normActs[j].DueAt
	})

	normAligned := make([]hashAligned, 0, len(aligned))
	for _, d := range aligned {
		var classDate string
		var pairNum int
		if d.MatchedLesson != nil {
			classDate = strings.TrimSpace(d.MatchedLesson.DateISO)
			pairNum = d.MatchedLesson.PairNumber
		}
		normAligned = append(normAligned, hashAligned{
			ActivityID:        strings.TrimSpace(d.SdoModID),
			CourseID:          d.CourseID,
			DueAt:             formatOptionalUTC(d.SdoDueAt),
			EffectiveDueAt:    formatOptionalUTC(d.EffectiveDueAt),
			AlignedClassDate:  classDate,
			AlignedPairNumber: pairNum,
			Status:            strings.TrimSpace(d.Status),
			AlignmentStrategy: string(d.Strategy),
		})
	}
	sort.Slice(normAligned, func(i, j int) bool {
		if normAligned[i].CourseID != normAligned[j].CourseID {
			return normAligned[i].CourseID < normAligned[j].CourseID
		}
		if normAligned[i].ActivityID != normAligned[j].ActivityID {
			return normAligned[i].ActivityID < normAligned[j].ActivityID
		}
		if normAligned[i].EffectiveDueAt != normAligned[j].EffectiveDueAt {
			return normAligned[i].EffectiveDueAt < normAligned[j].EffectiveDueAt
		}
		if normAligned[i].AlignedClassDate != normAligned[j].AlignedClassDate {
			return normAligned[i].AlignedClassDate < normAligned[j].AlignedClassDate
		}
		if normAligned[i].AlignedPairNumber != normAligned[j].AlignedPairNumber {
			return normAligned[i].AlignedPairNumber < normAligned[j].AlignedPairNumber
		}
		if normAligned[i].Status != normAligned[j].Status {
			return normAligned[i].Status < normAligned[j].Status
		}
		return normAligned[i].AlignmentStrategy < normAligned[j].AlignmentStrategy
	})

	payload := struct {
		Group      string         `json:"group"`
		Activities []hashActivity `json:"activities"`
		Aligned    []hashAligned  `json:"aligned"`
	}{
		Group:      strings.TrimSpace(group),
		Activities: normActs,
		Aligned:    normAligned,
	}
	raw, _ := json.Marshal(payload)
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

func formatOptionalUTC(t *time.Time) string {
	if t == nil || t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339Nano)
}

func recomputeStatus(isSubmitted bool, submittedAt *time.Time, effectiveDue, nowMSK time.Time) string {
	if isSubmitted || submittedAt != nil {
		return "submitted"
	}
	if effectiveDue.Before(nowMSK) {
		return "overdue"
	}
	return "upcoming"
}

func stripPersonalFields(deadlines []domain.AlignedDeadline) []domain.AlignedDeadline {
	out := make([]domain.AlignedDeadline, len(deadlines))
	for i, d := range deadlines {
		d.IsSubmitted = false
		d.SubmittedAt = nil
		d.SubmissionStatus = ""
		d.Points = nil
		d.MaxPoints = nil
		d.Status = "upcoming"
		out[i] = d
	}
	return out
}

func activitiesToStudentSubmissions(userID string, acts []domain.SdoActivity, now time.Time) []domain.StudentSubmission {
	uid := strings.TrimSpace(userID)
	out := make([]domain.StudentSubmission, 0, len(acts))
	for _, act := range acts {
		isSub := act.IsSubmitted || domain.ComputeIsSubmitted(act.AnswerStatus, act.GradingStatus, act.Points, false, act.Kind)
		subStatus := act.SubmissionStatus
		if subStatus == "" {
			subStatus = domain.FormatSubmissionStatus(act.AnswerStatus, act.GradingStatus)
		}
		upd := act.UpdatedAt
		if upd.IsZero() {
			upd = now.UTC()
		}
		out = append(out, domain.StudentSubmission{
			UserID:           uid,
			CourseID:         act.CourseID,
			SdoModID:         act.SdoModID,
			IsSubmitted:      isSub,
			SubmittedAt:      act.SubmittedAt,
			GradedAt:         act.GradedAt,
			AnswerStatus:     act.AnswerStatus,
			GradingStatus:    act.GradingStatus,
			SubmissionStatus: subStatus,
			Points:           act.Points,
			MaxPoints:        act.MaxPoints,
			UpdatedAt:        upd,
		})
	}
	return out
}

func (s *Server) saveStudentSubmissionsFromActivities(
	ctx context.Context,
	userID, group, source string,
	acts []domain.SdoActivity,
	now time.Time,
) error {
	uid := strings.TrimSpace(userID)
	if uid == "" {
		return nil
	}
	subs := activitiesToStudentSubmissions(uid, acts, now)
	if err := s.store.UpsertStudentSubmissions(ctx, uid, subs); err != nil {
		return err
	}
	if source == "live" {
		if err := s.store.AwardSubmissionXP(ctx, uid, acts, s.cfg.OnTimeSubmissionXP, now); err != nil {
			return err
		}
	}
	ttl := s.cfg.ScheduleCacheTTL
	if ttl <= 0 {
		ttl = 30 * time.Minute
	}
	syncedAt := now.UTC()
	return s.store.UpsertStudentSubmissionSync(ctx, domain.StudentSubmissionSyncMeta{
		UserID:    uid,
		GroupID:   strings.TrimSpace(group),
		Source:    source,
		SyncedAt:  syncedAt,
		ExpiresAt: syncedAt.Add(ttl),
	})
}

func (s *Server) ensureStudentSubmissions(
	ctx context.Context,
	user domain.User,
	moodleSession string,
	group string,
	nowMSK time.Time,
	forceRefresh bool,
) error {
	uid := strings.TrimSpace(user.ID)
	if uid == "" {
		return nil
	}

	if user.AuthSource == domain.AuthSourceDemo {
		if !forceRefresh {
			if _, found, err := s.store.GetStudentSubmissionSync(ctx, uid); err == nil && found {
				return nil
			}
		}
		subs := demoStudentSubmissions(uid, nowMSK)
		if err := s.store.UpsertStudentSubmissions(ctx, uid, subs); err != nil {
			return err
		}
		ttl := s.cfg.ScheduleCacheTTL
		if ttl <= 0 {
			ttl = 30 * time.Minute
		}
		syncedAt := nowMSK.UTC()
		return s.store.UpsertStudentSubmissionSync(ctx, domain.StudentSubmissionSyncMeta{
			UserID:    uid,
			GroupID:   strings.TrimSpace(group),
			Source:    "demo",
			SyncedAt:  syncedAt,
			ExpiresAt: syncedAt.Add(ttl),
		})
	}

	session := strings.TrimSpace(moodleSession)
	if session == "" || !canUseUserMoodleSession(user, group) {
		return nil
	}

	if !forceRefresh {
		if meta, found, err := s.store.GetStudentSubmissionSync(ctx, uid); err == nil && found && nowMSK.Before(meta.ExpiresAt) {
			return nil
		}
	}

	_, err := s.studentSubSyncFlight.Do(ctx, uid, func(callCtx context.Context) ([]domain.StudentSubmission, error) {
		acts, src, err := s.sdo.Collect(callCtx, session, nil, nowMSK)
		if err != nil {
			return nil, err
		}
		if err := s.saveStudentSubmissionsFromActivities(callCtx, uid, group, src, acts, nowMSK); err != nil {
			return nil, err
		}
		return activitiesToStudentSubmissions(uid, acts, nowMSK), nil
	})
	return err
}

func demoStudentSubmissions(userID string, now time.Time) []domain.StudentSubmission {
	ts := func(y int, m time.Month, d, hh, mm int) *time.Time {
		t := time.Date(y, m, d, hh, mm, 0, 0, config.MoscowLoc)
		return &t
	}
	pts := func(v float64) *float64 { return &v }
	upd := now.UTC()

	switch userID {
	case "demo-efbo-13":
		return []domain.StudentSubmission{
			{
				UserID:           userID,
				CourseID:         18590,
				SdoModID:         "demo-942577",
				IsSubmitted:      true,
				SubmittedAt:      ts(2026, time.November, 21, 15, 0),
				GradedAt:         ts(2026, time.November, 22, 10, 0),
				AnswerStatus:     "Отправлено для оценивания",
				GradingStatus:    "Оценено",
				SubmissionStatus: "Отправлено · Оценено",
				Points:           pts(8),
				MaxPoints:        pts(10),
				UpdatedAt:        upd,
			},
			{
				UserID:           userID,
				CourseID:         18739,
				SdoModID:         "demo-964050",
				IsSubmitted:      true,
				SubmittedAt:      ts(2026, time.December, 12, 14, 15),
				GradedAt:         ts(2026, time.December, 12, 19, 0),
				AnswerStatus:     "Отправлено для оценивания",
				GradingStatus:    "Оценено",
				SubmissionStatus: "Отправлено · Оценено",
				Points:           pts(10),
				MaxPoints:        pts(10),
				UpdatedAt:        upd,
			},
			{
				UserID:           userID,
				CourseID:         18691,
				SdoModID:         "demo-942942",
				IsSubmitted:      true,
				SubmittedAt:      ts(2026, time.December, 13, 18, 30),
				GradedAt:         ts(2026, time.December, 14, 9, 15),
				AnswerStatus:     "Отправлено для оценивания",
				GradingStatus:    "Оценено",
				SubmissionStatus: "Отправлено · Оценено",
				Points:           pts(8),
				MaxPoints:        pts(10),
				UpdatedAt:        upd,
			},
		}
	case "demo-starosta-13":
		return []domain.StudentSubmission{
			{
				UserID:           userID,
				CourseID:         18590,
				SdoModID:         "demo-931535",
				IsSubmitted:      true,
				SubmittedAt:      ts(2026, time.December, 14, 10, 20),
				AnswerStatus:     "Завершено",
				SubmissionStatus: "Завершено",
				Points:           pts(4.5),
				MaxPoints:        pts(5),
				UpdatedAt:        upd,
			},
			{
				UserID:           userID,
				CourseID:         18590,
				SdoModID:         "demo-942578",
				IsSubmitted:      true,
				SubmittedAt:      ts(2026, time.December, 14, 11, 5),
				AnswerStatus:     "Отправлено для оценивания",
				GradingStatus:    "Не оценено",
				SubmissionStatus: "Отправлено для оценивания",
				UpdatedAt:        upd,
			},
		}
	case "demo-efbo-17":
		return []domain.StudentSubmission{
			{
				UserID:           userID,
				CourseID:         18688,
				SdoModID:         "demo-942913",
				IsSubmitted:      true,
				SubmittedAt:      ts(2026, time.December, 13, 16, 40),
				GradedAt:         ts(2026, time.December, 14, 10, 0),
				AnswerStatus:     "Отправлено для оценивания",
				GradingStatus:    "Оценено",
				SubmissionStatus: "Отправлено · Оценено",
				Points:           pts(9),
				MaxPoints:        pts(10),
				UpdatedAt:        upd,
			},
			{
				UserID:           userID,
				CourseID:         18555,
				SdoModID:         "demo-930995",
				IsSubmitted:      true,
				SubmittedAt:      ts(2026, time.December, 14, 9, 50),
				AnswerStatus:     "Завершено",
				SubmissionStatus: "Завершено",
				Points:           pts(5),
				MaxPoints:        pts(5),
				UpdatedAt:        upd,
			},
		}
	default:
		return []domain.StudentSubmission{}
	}
}

func overlayStudentSubmissions(
	deadlines []domain.AlignedDeadline,
	subs []domain.StudentSubmission,
	nowMSK time.Time,
) []domain.AlignedDeadline {
	subByMod := make(map[string]domain.StudentSubmission, len(subs))
	for _, sub := range subs {
		subByMod[sub.SdoModID] = sub
	}

	out := make([]domain.AlignedDeadline, len(deadlines))
	for i, d := range deadlines {
		d.IsSubmitted = false
		d.SubmittedAt = nil
		d.SubmissionStatus = ""
		d.Points = nil
		d.MaxPoints = nil

		if sub, ok := subByMod[d.SdoModID]; ok {
			d.IsSubmitted = sub.IsSubmitted
			d.SubmittedAt = sub.SubmittedAt
			d.SubmissionStatus = sub.SubmissionStatus
			d.Points = sub.Points
			d.MaxPoints = sub.MaxPoints
		}

		if d.IsSubmitted {
			d.Status = "submitted"
		} else if d.EffectiveDueAt != nil && d.EffectiveDueAt.In(config.MoscowLoc).Before(nowMSK) {
			d.Status = "overdue"
		} else {
			d.Status = "upcoming"
		}
		out[i] = d
	}
	return out
}

func computeStudentSummary(
	userID, group string,
	overlaid []domain.AlignedDeadline,
	syncedAt *time.Time,
) *domain.StudentSubmissionSummary {
	summary := &domain.StudentSubmissionSummary{
		UserID:   userID,
		Group:    group,
		SyncedAt: syncedAt,
	}
	for _, d := range overlaid {
		switch {
		case d.IsSubmitted:
			summary.SubmittedCount++
		case d.Status == "overdue":
			summary.OverdueCount++
		default:
			summary.PendingCount++
		}
		if d.Points != nil && *d.Points > 0 {
			summary.TotalGradedPoints += *d.Points
		}
	}
	return summary
}

func canUseUserMoodleSession(authUser domain.User, targetGroup string) bool {
	userGroup := strings.TrimSpace(authUser.GroupTitle)
	if userGroup == "" {
		return true
	}
	return strings.EqualFold(strings.TrimSpace(targetGroup), userGroup)
}

func (s *Server) resolveFallbackActivitiesForSchedule(
	ctx context.Context,
	fallbackActs []domain.SdoActivity,
	lessons []domain.LessonItem,
) []domain.SdoActivity {
	if len(lessons) == 0 {
		return []domain.SdoActivity{}
	}

	var reusedLive []domain.SdoActivity
	if storedActs, err := s.store.ListSdoActivities(ctx); err == nil && len(storedActs) > 0 {
		for _, act := range storedActs {
			if strings.HasPrefix(strings.TrimSpace(act.SdoModID), "demo-") {
				continue
			}
			matched := false
			for _, l := range lessons {
				if aligner.MatchSubject(act.CourseName, l.Subject) {
					matched = true
					break
				}
			}
			if !matched {
				continue
			}
			// Strip all personal fields so classmate grades/submissions can never leak across groups.
			act.SubmittedAt = nil
			act.GradedAt = nil
			act.Points = nil
			act.MaxPoints = nil
			act.AnswerStatus = ""
			act.GradingStatus = ""
			act.SubmissionStatus = ""
			act.IsSubmitted = false
			reusedLive = append(reusedLive, act)
		}
	}

	if len(reusedLive) == 0 {
		return filterFallbackActivitiesForSchedule(fallbackActs, lessons)
	}

	// Only supplement subjects from fallback fixtures that have 0 activities in the reused live catalog.
	uncoveredLessons := make([]domain.LessonItem, 0, len(lessons))
	for _, l := range lessons {
		covered := false
		for _, act := range reusedLive {
			if aligner.MatchSubject(act.CourseName, l.Subject) {
				covered = true
				break
			}
		}
		if !covered {
			uncoveredLessons = append(uncoveredLessons, l)
		}
	}
	if len(uncoveredLessons) == 0 {
		return reusedLive
	}

	supplement := filterFallbackActivitiesForSchedule(fallbackActs, uncoveredLessons)
	if len(supplement) == 0 {
		return reusedLive
	}
	out := make([]domain.SdoActivity, 0, len(reusedLive)+len(supplement))
	out = append(out, reusedLive...)
	out = append(out, supplement...)
	return out
}

func filterFallbackActivitiesForSchedule(activities []domain.SdoActivity, lessons []domain.LessonItem) []domain.SdoActivity {
	if len(activities) == 0 || len(lessons) == 0 {
		return []domain.SdoActivity{}
	}
	filtered := make([]domain.SdoActivity, 0, len(activities))
	for _, act := range activities {
		for _, l := range lessons {
			if aligner.MatchSubject(act.CourseName, l.Subject) {
				filtered = append(filtered, act)
				break
			}
		}
	}
	return filtered
}
