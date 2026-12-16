package httpapi

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	s.writeJSON(w, http.StatusOK, map[string]any{
		"status": "ok",
		"time":   s.nowFn().UTC().Format(time.RFC3339),
		"store":  s.store.Kind(),
	})
}

func (s *Server) handleListDemoAccounts(w http.ResponseWriter, r *http.Request) {
	accounts, err := s.store.ListDemoAccounts(r.Context())
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "ERR_STORE", "Не удалось загрузить демо-аккаунты")
		return
	}
	_, _, authenticated := s.authenticateRequest(r)
	s.writeJSON(w, http.StatusOK, map[string]any{
		"accounts":         accounts,
		"authenticated":    authenticated,
		"liveAuthEnabled":  s.cfg.EnableLiveMireaAuth,
		"passwordRequired": len(s.cfg.DemoPasswordHashes) > 0,
	})
}

func (s *Server) verifyDemoPassword(accountID, role, password string) bool {
	if len(s.cfg.DemoPasswordHashes) == 0 {
		return true
	}
	expected := s.cfg.DemoPasswordHashes[strings.ToLower(strings.TrimSpace(accountID))]
	if expected == "" {
		expected = s.cfg.DemoPasswordHashes[strings.ToLower(strings.TrimSpace(role))]
	}
	if expected == "" {
		expected = s.cfg.DemoPasswordHashes["*"]
	}
	if expected == "" {
		return false
	}
	if password == "" {
		return false
	}
	sum := sha256.Sum256([]byte(password))
	actual := hex.EncodeToString(sum[:])
	return subtle.ConstantTimeCompare([]byte(actual), []byte(expected)) == 1
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req domain.AuthLoginRequest
	if err := s.decodeJSON(r, &req); err != nil {
		s.writeError(w, http.StatusBadRequest, "ERR_INVALID_JSON", "Некорректный JSON запроса")
		return
	}

	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode == "" && strings.TrimSpace(req.AccountID) != "" {
		mode = "demo"
	}

	var user domain.User
	var moodleSession string

	switch mode {
	case "demo":
		accountID := strings.TrimSpace(req.AccountID)
		if accountID == "" {
			accountID = "demo-efbo-13"
		}
		demo, err := s.store.GetDemoAccount(r.Context(), accountID)
		if err != nil {
			s.writeError(w, http.StatusNotFound, "ERR_ACCOUNT_NOT_FOUND", "Демо-аккаунт не найден")
			return
		}
		if !s.verifyDemoPassword(demo.ID, string(demo.Role), req.Password) {
			s.writeError(w, http.StatusUnauthorized, "ERR_INVALID_CREDENTIALS", "Неверный пароль тестового аккаунта")
			return
		}
		user = domain.User{
			ID:           demo.ID,
			DisplayName:  demo.DisplayName,
			Email:        demo.Email,
			StudentCode:  demo.StudentCode,
			Role:         demo.Role,
			GroupID:      demo.GroupID,
			GroupTitle:   demo.GroupTitle,
			AuthSource:   domain.AuthSourceDemo,
			SdoConnected: false,
			CreatedAt:    s.nowFn().UTC(),
		}

	case "sdo_session":
		if !s.cfg.EnableLiveMireaAuth {
			s.writeError(w, http.StatusForbidden, "ERR_LIVE_AUTH_DISABLED", "Вход по сессии СДО отключён на демо-стенде")
			return
		}
		outcome, err := s.mireaAuth.LoginWithMoodleSession(r.Context(), req.MoodleSession)
		if err != nil {
			s.writeAuthFailure(w, err)
			return
		}
		user, moodleSession = s.buildMireaUser(outcome)

	case "mirea":
		if !s.cfg.EnableLiveMireaAuth {
			s.writeError(w, http.StatusForbidden, "ERR_LIVE_AUTH_DISABLED", "Вход по реальным учётным данным МИРЭА отключён на демо-стенде")
			return
		}
		outcome, err := s.mireaAuth.LoginWithCredentials(r.Context(), req.Username, req.Password)
		if err != nil {
			s.writeAuthFailure(w, err)
			return
		}
		user, moodleSession = s.buildMireaUser(outcome)

	case "mirea_2fa":
		if !s.cfg.EnableLiveMireaAuth {
			s.writeError(w, http.StatusForbidden, "ERR_LIVE_AUTH_DISABLED", "Вход по реальным учётным данным МИРЭА отключён на демо-стенде")
			return
		}
		outcome, err := s.mireaAuth.Submit2FACode(r.Context(), req.ChallengeID, req.Code)
		if err != nil {
			s.writeAuthFailure(w, err)
			return
		}
		user, moodleSession = s.buildMireaUser(outcome)

	default:
		s.writeError(w, http.StatusBadRequest, "ERR_INVALID_MODE", "Поддерживаются режимы demo, mirea, mirea_2fa и sdo_session")
		return
	}

	// Ensure group resolved and fetch initial group schedule cleanly.
	activeGroup := strings.TrimSpace(user.GroupTitle)
	if activeGroup == "" {
		activeGroup = "ЭФБО-13-24"
	}
	user.GroupTitle = activeGroup

	nowMSK := s.nowFn().In(config.MoscowLoc)
	from := time.Date(nowMSK.Year(), nowMSK.Month(), nowMSK.Day(), 0, 0, 0, 0, config.MoscowLoc).AddDate(0, 0, -2)
	to := from.AddDate(0, 0, 21)

	schedResult, schedErr := s.schedule.GetSchedule(r.Context(), activeGroup, from, to)
	scheduleSource := "unavailable"
	lessons := []domain.LessonItem{}
	lessonsByDate := map[string][]domain.LessonItem{}
	if schedErr == nil {
		normalizeScheduleResult(&schedResult)
		if schedResult.Target.ID > 0 {
			user.GroupID = schedResult.Target.ID
		}
		if schedResult.Target.TargetTitle != "" {
			user.GroupTitle = schedResult.Target.TargetTitle
		}
		lessons = schedResult.Lessons
		lessonsByDate = schedResult.LessonsByDate
		scheduleSource = schedResult.Source
	}

	persistedUser, err := s.store.UpsertUser(r.Context(), user)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "ERR_STORE", "Не удалось сохранить пользователя")
		return
	}

	prefs, err := s.store.GetPreferences(r.Context(), persistedUser.ID, persistedUser.GroupTitle)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "ERR_STORE", "Не удалось загрузить настройки")
		return
	}

	// Ensure newly auto-detected group is active when user has none yet or logged into MIREA with a specific group.
	if persistedUser.AuthSource != domain.AuthSourceDemo && persistedUser.GroupTitle != "" && prefs.ActiveGroup != persistedUser.GroupTitle {
		active := persistedUser.GroupTitle
		if updated, uErr := s.store.UpdatePreferences(r.Context(), persistedUser.ID, persistedUser.GroupTitle, domain.PreferencesPatch{
			ActiveGroup: &active,
		}); uErr == nil {
			prefs = updated
		}
	}

	targetGroup := strings.TrimSpace(prefs.ActiveGroup)
	if targetGroup == "" {
		targetGroup = persistedUser.GroupTitle
	}
	var loginDeadlines []domain.AlignedDeadline
	var loginDeadlinesCache *domain.GroupDeadlineCacheMeta
	var freshActs []domain.SdoActivity
	warmupCtx, warmupCancel := context.WithTimeout(r.Context(), 8*time.Second)
	dls, acts, meta, dlErr := s.ensureGroupDeadlines(warmupCtx, targetGroup, moodleSession, nil, nowMSK, false)
	warmupCancel()
	if dlErr == nil {
		loginDeadlines = dls
		freshActs = acts
		metaCopy := meta
		loginDeadlinesCache = &metaCopy
	} else {
		s.logger.Warn("login_deadlines_warmup_failed", "group", targetGroup, "err", dlErr)
		// If live SDO scraping exceeded the login budget, finish it asynchronously so login returns promptly.
		if strings.TrimSpace(moodleSession) != "" && errors.Is(warmupCtx.Err(), context.DeadlineExceeded) {
			bgGroup := targetGroup
			bgSession := moodleSession
			bgUserID := persistedUser.ID
			bgNow := nowMSK
			go func() {
				bgCtx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
				defer cancel()
				_, bgActs, bgMeta, bgErr := s.ensureGroupDeadlines(bgCtx, bgGroup, bgSession, nil, bgNow, false)
				if bgErr != nil {
					s.logger.Warn("login_deadlines_bg_warmup_failed", "group", bgGroup, "err", bgErr)
					return
				}
				if bgActs != nil {
					cacheGroup := bgGroup
					cacheSource := "live"
					if bgMeta.Group != "" {
						cacheGroup = bgMeta.Group
					}
					if bgMeta.Source != "" {
						cacheSource = bgMeta.Source
					}
					if err := s.saveStudentSubmissionsFromActivities(bgCtx, bgUserID, cacheGroup, cacheSource, bgActs, bgNow); err != nil {
						s.logger.Warn("login_bg_save_student_submissions_failed", "userId", bgUserID, "err", err)
					}
				}
			}()
		}
		if strings.TrimSpace(moodleSession) != "" {
			if stored, listErr := s.store.ListGroupDeadlines(r.Context(), targetGroup); listErr == nil && len(stored) > 0 {
				loginDeadlines = stored
				if cMeta, found, metaErr := s.store.GetGroupCacheMeta(r.Context(), targetGroup); metaErr == nil && found {
					cMeta.Cached = true
					loginDeadlinesCache = &cMeta
				}
			} else if dls, _, fbMeta, fbErr := s.ensureGroupDeadlines(r.Context(), targetGroup, "", nil, nowMSK, false); fbErr == nil {
				loginDeadlines = dls
				metaCopy := fbMeta
				loginDeadlinesCache = &metaCopy
			}
		}
		if loginDeadlinesCache == nil {
			if stored, listErr := s.store.ListGroupDeadlines(r.Context(), targetGroup); listErr == nil && len(stored) > 0 {
				loginDeadlines = stored
				if cMeta, found, metaErr := s.store.GetGroupCacheMeta(r.Context(), targetGroup); metaErr == nil && found {
					cMeta.Cached = true
					loginDeadlinesCache = &cMeta
				}
			}
		}
	}

	if freshActs != nil && strings.TrimSpace(moodleSession) != "" {
		cacheGroup := targetGroup
		cacheSource := "live"
		if loginDeadlinesCache != nil {
			if loginDeadlinesCache.Group != "" {
				cacheGroup = loginDeadlinesCache.Group
			}
			if loginDeadlinesCache.Source != "" {
				cacheSource = loginDeadlinesCache.Source
			}
		}
		if err := s.saveStudentSubmissionsFromActivities(r.Context(), persistedUser.ID, cacheGroup, cacheSource, freshActs, nowMSK); err != nil {
			s.logger.Warn("login_save_student_submissions_failed", "userId", persistedUser.ID, "err", err)
		}
	} else if persistedUser.AuthSource == domain.AuthSourceDemo {
		if err := s.ensureStudentSubmissions(r.Context(), persistedUser, "", targetGroup, nowMSK, true); err != nil {
			s.logger.Warn("login_demo_student_submissions_failed", "userId", persistedUser.ID, "err", err)
		}
	}

	var studentSummary *domain.StudentSubmissionSummary
	if len(loginDeadlines) > 0 {
		subs, _ := s.store.ListStudentSubmissions(r.Context(), persistedUser.ID)
		loginDeadlines = overlayStudentSubmissions(loginDeadlines, subs, nowMSK)
		var syncedAt *time.Time
		if syncMeta, found, err := s.store.GetStudentSubmissionSync(r.Context(), persistedUser.ID); err == nil && found {
			t := syncMeta.SyncedAt
			syncedAt = &t
		}
		studentSummary = computeStudentSummary(persistedUser.ID, targetGroup, loginDeadlines, syncedAt)
	}

	token, err := generateSessionToken()
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "ERR_TOKEN", "Не удалось создать токен сессии")
		return
	}

	ttl := s.cfg.SessionTTL
	if ttl <= 0 {
		ttl = 7 * 24 * time.Hour
	}
	expiresAt := s.nowFn().UTC().Add(ttl)

	err = s.store.CreateSession(r.Context(), domain.Session{
		Token:         token,
		UserID:        persistedUser.ID,
		MoodleSession: moodleSession,
		ExpiresAt:     expiresAt,
		CreatedAt:     s.nowFn().UTC(),
	})
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "ERR_STORE", "Не удалось сохранить сессию")
		return
	}

	s.setSessionCookie(w, token, expiresAt)
	s.writeJSON(w, http.StatusOK, domain.AuthLoginResponse{
		User:                persistedUser,
		SessionToken:        token,
		Preferences:         prefs,
		ActiveGroupSchedule: lessons,
		LessonsByDate:       lessonsByDate,
		ScheduleSource:      scheduleSource,
		Deadlines:           loginDeadlines,
		DeadlinesCache:      loginDeadlinesCache,
		StudentSummary:      studentSummary,
	})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	user, _ := currentUser(r)
	sess, hasSess := currentSession(r)
	if hasSess && user.AuthSource != domain.AuthSourceDemo && r.URL.Query().Get("profile") == "refresh" && sess.MoodleSession != "" {
		outcome, err := s.mireaAuth.LoginWithMoodleSession(r.Context(), sess.MoodleSession)
		if err == nil && len(strings.Fields(outcome.DisplayName)) > len(strings.Fields(user.DisplayName)) && outcome.DisplayName != "Студент СДО МИРЭА" {
			user.DisplayName = outcome.DisplayName
			user.Email = ""
			if _, err = s.store.UpsertUser(r.Context(), user); err != nil {
				s.writeError(w, 500, "ERR_STORE", "Не удалось обновить профиль")
				return
			}
		}
	}
	prefs, err := s.store.GetPreferences(r.Context(), user.ID, user.GroupTitle)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "ERR_STORE", "Не удалось загрузить профиль")
		return
	}

	// Sliding session refresh: extend expiration when past half TTL so active users stay signed in.
	if hasSess && sess.Token != "" {
		ttl := s.cfg.SessionTTL
		if ttl <= 0 {
			ttl = 7 * 24 * time.Hour
		}
		nowUTC := s.nowFn().UTC()
		if sess.ExpiresAt.IsZero() || sess.ExpiresAt.Sub(nowUTC) < ttl/2 {
			sess.ExpiresAt = nowUTC.Add(ttl)
			if err := s.store.CreateSession(r.Context(), sess); err == nil {
				s.setSessionCookie(w, sess.Token, sess.ExpiresAt)
			}
		}
	}

	resp := map[string]any{
		"user":        user,
		"preferences": prefs,
	}
	if hasSess && sess.Token != "" {
		resp["sessionToken"] = sess.Token
	}
	s.writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if token := extractToken(r); token != "" {
		_ = s.store.DeleteSession(r.Context(), token)
	}
	s.clearSessionCookie(w)
	s.writeJSON(w, http.StatusOK, map[string]any{
		"ok": true,
	})
}

func (s *Server) buildMireaUser(outcome domain.MireaAuthOutcome) (domain.User, string) {
	idBasis := outcome.Email
	if idBasis == "" {
		idBasis = outcome.DisplayName + ":" + outcome.GroupTitle
	}
	sum := sha256.Sum256([]byte(idBasis))
	userID := "mirea-" + hex.EncodeToString(sum[:8])

	return domain.User{
		ID:           userID,
		DisplayName:  outcome.DisplayName,
		Email:        "",
		StudentCode:  outcome.StudentCode,
		Role:         domain.RoleStudent,
		GroupTitle:   outcome.GroupTitle,
		AuthSource:   outcome.AuthSource,
		SdoConnected: outcome.MoodleSession != "",
		CreatedAt:    s.nowFn().UTC(),
	}, outcome.MoodleSession
}

func (s *Server) writeAuthFailure(w http.ResponseWriter, err error) {
	status, code, msg := mapDomainErrStatus(err)
	resp := map[string]any{
		"code":  code,
		"error": msg,
	}
	var authErr *domain.AuthError
	if errors.As(err, &authErr) && authErr.Challenge != nil {
		resp["challenge"] = authErr.Challenge
	}
	s.writeJSON(w, status, resp)
}
