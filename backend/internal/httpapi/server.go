package httpapi

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"pulse-backend/internal/client"
	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

const sessionCookieName = "pulse_session"

type contextKey string

const (
	ctxUserKey    contextKey = "auth_user"
	ctxSessionKey contextKey = "auth_session"
)

// Server wires HTTP handlers to domain ports and resilient MIREA clients.
type Server struct {
	cfg                config.Config
	store              domain.Store
	schedule           domain.ScheduleProvider
	sdo                domain.SdoCollector
	mireaAuth          domain.MireaAuthClient
	logger               *slog.Logger
	nowFn                func() time.Time
	deadlineSyncFlight   client.SingleFlight[groupDeadlinesSyncOutput]
	studentSubSyncFlight client.SingleFlight[[]domain.StudentSubmission]
}

// NewServer constructs an HTTP API server.
func NewServer(
	cfg config.Config,
	store domain.Store,
	schedule domain.ScheduleProvider,
	sdo domain.SdoCollector,
	mireaAuth domain.MireaAuthClient,
	logger *slog.Logger,
) *Server {
	if logger == nil {
		logger = slog.Default()
	}
	return &Server{
		cfg:       cfg,
		store:     store,
		schedule:  schedule,
		sdo:       sdo,
		mireaAuth: mireaAuth,
		logger:    logger,
		nowFn:     time.Now,
	}
}

// WithClock overrides the clock for deterministic testing.
func (s *Server) WithClock(fn func() time.Time) *Server {
	s.nowFn = fn
	return s
}

// Handler builds the Go 1.22+ ServeMux wrapped in CORS, logging, and recovery middleware.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/auth/accounts", s.handleListDemoAccounts)
	mux.HandleFunc("POST /api/auth/login", s.handleLogin)
	mux.HandleFunc("GET /api/auth/me", s.requireAuth(s.handleMe))
	mux.HandleFunc("POST /api/auth/logout", s.handleLogout)

	mux.HandleFunc("GET /api/schedule/search", s.handleScheduleSearch)
	mux.HandleFunc("GET /api/schedule", s.handleGetSchedule)
	mux.HandleFunc("GET /api/schedule/compare", s.handleCompareSchedule)

	mux.HandleFunc("GET /api/profile/preferences", s.requireAuth(s.handleGetPreferences))
	mux.HandleFunc("PUT /api/profile/preferences", s.requireAuth(s.handleUpdatePreferences))
	mux.HandleFunc("GET /api/profile/submissions", s.requireAuth(s.handleGetProfileSubmissions))
	mux.HandleFunc("GET /api/profile/gamification", s.requireAuth(s.handleGetPersonalGamification))

	mux.HandleFunc("GET /api/deadlines", s.handleGetDeadlines)
	mux.HandleFunc("GET /api/profile/weekly", s.requireAuth(s.weekly))
	mux.HandleFunc("GET /api/subjects/study", s.requireAuth(s.study))
	mux.HandleFunc("GET /api/subjects/roadmap", s.handleGetSubjectRoadmap)
	mux.HandleFunc("POST /api/sdo/sync", s.requireAuth(s.handleSdoSync))

	return s.recoverMiddleware(s.securityHeadersMiddleware(s.corsMiddleware(s.logMiddleware(mux))))
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, sess, ok := s.authenticateRequest(r)
		if !ok {
			s.writeError(w, http.StatusUnauthorized, "ERR_UNAUTHORIZED", "Требуется авторизация")
			return
		}
		ctx := context.WithValue(r.Context(), ctxUserKey, user)
		ctx = context.WithValue(ctx, ctxSessionKey, sess)
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) authenticateRequest(r *http.Request) (domain.User, domain.Session, bool) {
	candidates := extractTokens(r)
	if len(candidates) == 0 {
		return domain.User{}, domain.Session{}, false
	}
	for _, token := range candidates {
		sess, err := s.store.GetSession(r.Context(), token)
		if err != nil {
			continue
		}
		user, err := s.store.GetUser(r.Context(), sess.UserID)
		if err != nil {
			continue
		}
		return user, sess, true
	}
	return domain.User{}, domain.Session{}, false
}

func currentUser(r *http.Request) (domain.User, bool) {
	u, ok := r.Context().Value(ctxUserKey).(domain.User)
	return u, ok
}

func currentSession(r *http.Request) (domain.Session, bool) {
	sess, ok := r.Context().Value(ctxSessionKey).(domain.Session)
	return sess, ok
}

func extractTokens(r *http.Request) []string {
	var tokens []string
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(auth) > 7 && strings.EqualFold(auth[:7], "Bearer ") {
		if tok := strings.TrimSpace(auth[7:]); tok != "" {
			tokens = append(tokens, tok)
		}
	}
	if ck, err := r.Cookie(sessionCookieName); err == nil {
		if tok := strings.TrimSpace(ck.Value); tok != "" {
			if len(tokens) == 0 || tokens[0] != tok {
				tokens = append(tokens, tok)
			}
		}
	}
	return tokens
}

func extractToken(r *http.Request) string {
	tokens := extractTokens(r)
	if len(tokens) == 0 {
		return ""
	}
	return tokens[0]
}

func (s *Server) corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && s.isOriginAllowed(origin) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Credentials", "true")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		} else if len(s.cfg.CORSOrigins) == 1 && s.cfg.CORSOrigins[0] == "*" {
			w.Header().Set("Access-Control-Allow-Origin", "*")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		}

		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) isOriginAllowed(origin string) bool {
	if len(s.cfg.CORSOrigins) == 0 {
		return false
	}
	for _, allowed := range s.cfg.CORSOrigins {
		if allowed == "*" || strings.EqualFold(allowed, origin) {
			return true
		}
	}
	return false
}

func (s *Server) securityHeadersMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) logMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sw, r)
		s.logger.Info("http_request",
			"method", r.Method,
			"path", r.URL.Path,
			"status", sw.status,
			"duration_ms", time.Since(start).Milliseconds(),
		)
	})
}

func (s *Server) recoverMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				s.logger.Error("http_panic", "panic", rec, "path", r.URL.Path)
				s.writeError(w, http.StatusInternalServerError, "ERR_INTERNAL", "Внутренняя ошибка сервера")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (s *Server) writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(payload); err != nil {
		s.logger.Warn("json_encode_failed", "err", err)
	}
}

func (s *Server) writeError(w http.ResponseWriter, status int, code, msg string) {
	s.writeJSON(w, status, map[string]any{
		"code":  code,
		"error": msg,
	})
}

func (s *Server) decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	return nil
}

func (s *Server) setSessionCookie(w http.ResponseWriter, token string, expiresAt time.Time) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    token,
		Path:     "/",
		Expires:  expiresAt,
		HttpOnly: true,
		Secure:   s.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
}

func (s *Server) clearSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		Expires:  time.Unix(0, 0),
		HttpOnly: true,
		Secure:   s.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
}

func generateSessionToken() (string, error) {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}

func mapDomainErrStatus(err error) (int, string, string) {
	var authErr *domain.AuthError
	if errors.As(err, &authErr) {
		switch {
		case errors.Is(err, domain.ErrInvalidInput):
			return http.StatusBadRequest, authErr.Code, authErr.Message
		case errors.Is(err, domain.Err2FARequired):
			return http.StatusPreconditionRequired, authErr.Code, authErr.Message
		case errors.Is(err, domain.ErrInvalidCredentials), errors.Is(err, domain.ErrSessionExpired), errors.Is(err, domain.ErrUnauthorized):
			return http.StatusUnauthorized, authErr.Code, authErr.Message
		case errors.Is(err, domain.ErrUpstreamChallenge), errors.Is(err, domain.ErrUpstreamUnavailable):
			return http.StatusBadGateway, authErr.Code, authErr.Message
		default:
			return http.StatusBadGateway, authErr.Code, authErr.Message
		}
	}
	switch {
	case errors.Is(err, domain.ErrNotFound):
		return http.StatusNotFound, "ERR_NOT_FOUND", "Ресурс не найден"
	case errors.Is(err, domain.ErrInvalidInput):
		return http.StatusBadRequest, "ERR_INVALID_INPUT", err.Error()
	case errors.Is(err, domain.ErrSessionExpired):
		return http.StatusUnauthorized, "ERR_SESSION_INVALID", "Сессия СДО недействительна или истекла"
	case errors.Is(err, domain.ErrUnauthorized):
		return http.StatusUnauthorized, "ERR_UNAUTHORIZED", "Требуется авторизация"
	default:
		return http.StatusBadGateway, "ERR_UPSTREAM_UNAVAILABLE", "Внешний сервис временно недоступен"
	}
}
