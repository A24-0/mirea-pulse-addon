package config

import (
	"os"
	"strconv"
	"strings"
	"time"
)

// Config holds runtime configuration loaded from environment variables.
type Config struct {
	XPPerLevel              int
	OnTimeSubmissionXP      int
	Port                    string
	DBPath                  string
	MireaScheduleBase       string
	MireaScheduleFallback   string
	MireaSdoBase            string
	MireaSsoBase            string
	RequestTimeout          time.Duration
	ScheduleCacheTTL        time.Duration
	SessionTTL              time.Duration
	CORSOrigins             []string
	SemesterStart           time.Time
	CookieSecure            bool
	ClientNameHeader        string
	UserAgent               string
	EnableLiveMireaFallback bool
	EnableLiveMireaAuth     bool
	DemoPasswordHashes      map[string]string
}

// MoscowLoc is the fixed UTC+3 timezone used across all MIREA schedules and SDO deadlines.
var MoscowLoc = func() *time.Location {
	if loc, err := time.LoadLocation("Europe/Moscow"); err == nil {
		return loc
	}
	return time.FixedZone("Europe/Moscow", 3*3600)
}()

// Load builds Config from environment variables with safe production defaults.
func Load() Config {
	semStartStr := envOrDefault("SEMESTER_START", "2026-09-01")
	semStart, err := time.ParseInLocation("2006-01-02", semStartStr, MoscowLoc)
	if err != nil {
		semStart = time.Date(2026, 9, 1, 0, 0, 0, 0, MoscowLoc)
	}

	corsRaw := envOrDefault("CORS_ORIGIN", "http://localhost:5173,http://127.0.0.1:5173")
	var origins []string
	for _, part := range strings.Split(corsRaw, ",") {
		if p := strings.TrimSpace(part); p != "" {
			origins = append(origins, p)
		}
	}

	return Config{
		XPPerLevel:              envNonnegativeInt("XP_PER_LEVEL", 100),
		OnTimeSubmissionXP:      envNonnegativeInt("ON_TIME_SUBMISSION_XP", 10),
		Port:                    envOrDefault("PORT", "8080"),
		DBPath:                  envOrDefault("DB_PATH", "data/pulse.db"),
		MireaScheduleBase:       strings.TrimRight(envOrDefault("MIREA_SCHEDULE_BASE", "https://schedule-of.mirea.ru"), "/"),
		MireaScheduleFallback:   strings.TrimRight(envOrDefault("MIREA_SCHEDULE_FALLBACK_BASE", "https://english.mirea.ru"), "/"),
		MireaSdoBase:            strings.TrimRight(envOrDefault("MIREA_SDO_BASE", "https://online-edu.mirea.ru"), "/"),
		MireaSsoBase:            strings.TrimRight(envOrDefault("MIREA_SSO_BASE", "https://sso.mirea.ru"), "/"),
		RequestTimeout:          envDuration("REQUEST_TIMEOUT", 12*time.Second),
		ScheduleCacheTTL:        envDuration("SCHEDULE_CACHE_TTL", 1*time.Hour),
		SessionTTL:              envDuration("SESSION_TTL", 7*24*time.Hour),
		CORSOrigins:             origins,
		SemesterStart:           semStart,
		CookieSecure:            envBool("COOKIE_SECURE", false),
		ClientNameHeader:        envOrDefault("MIREA_CLIENT_NAME", "pulse-mirea-go/1.0"),
		UserAgent:               envOrDefault("HTTP_USER_AGENT", "PulseMireaBackend/1.0 (+https://schedule-of.mirea.ru)"),
		EnableLiveMireaFallback: envBool("ENABLE_FALLBACK_CATALOG", true),
		EnableLiveMireaAuth:     envBool("ENABLE_LIVE_MIREA_AUTH", false),
		DemoPasswordHashes:      loadDemoPasswordHashes(),
	}
}

func loadDemoPasswordHashes() map[string]string {
	out := map[string]string{}
	if h := strings.ToLower(strings.TrimSpace(os.Getenv("DEMO_PASSWORD_STUDENT_HASH"))); h != "" {
		out["student"] = h
		out["starosta"] = h
	}
	if h := strings.ToLower(strings.TrimSpace(os.Getenv("DEMO_PASSWORD_OFFICER_HASH"))); h != "" {
		out["officer"] = h
	}
	for _, entry := range strings.Split(os.Getenv("DEMO_ACCOUNT_PASSWORDS"), ",") {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		k, v, ok := strings.Cut(entry, ":")
		if !ok {
			continue
		}
		k = strings.ToLower(strings.TrimSpace(k))
		v = strings.ToLower(strings.TrimSpace(v))
		if k != "" && v != "" {
			out[k] = v
		}
	}
	return out
}

func envNonnegativeInt(key string, fallback int) int {
	v, err := strconv.Atoi(strings.TrimSpace(os.Getenv(key)))
	if err != nil || v < 0 {
		return fallback
	}
	return v
}

func envOrDefault(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func envDuration(key string, def time.Duration) time.Duration {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return def
	}
	if d, err := time.ParseDuration(v); err == nil && d > 0 {
		return d
	}
	if sec, err := strconv.Atoi(v); err == nil && sec > 0 {
		return time.Duration(sec) * time.Second
	}
	return def
}

func envBool(key string, def bool) bool {
	v := strings.TrimSpace(strings.ToLower(os.Getenv(key)))
	if v == "" {
		return def
	}
	switch v {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return def
	}
}
