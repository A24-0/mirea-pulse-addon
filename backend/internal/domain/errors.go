package domain

import (
	"errors"
	"fmt"
)

var (
	ErrNotFound            = errors.New("resource not found")
	ErrUnauthorized        = errors.New("unauthorized")
	ErrSessionExpired      = errors.New("session invalid or expired")
	ErrInvalidInput        = errors.New("invalid input")
	ErrInvalidCredentials  = errors.New("invalid credentials")
	Err2FARequired         = errors.New("two-factor authentication required")
	ErrUpstreamChallenge   = errors.New("upstream anti-bot or captcha challenge")
	ErrUpstreamUnavailable = errors.New("upstream service unavailable")
)

// AuthError provides a machine-readable code alongside a user-friendly message.
type AuthError struct {
	Code      string             `json:"code"`
	Message   string             `json:"message"`
	Cause     error              `json:"-"`
	Challenge *AuthChallengeInfo `json:"challenge,omitempty"`
}

func (e *AuthError) Error() string {
	if e.Cause != nil {
		return fmt.Sprintf("%s: %s (%v)", e.Code, e.Message, e.Cause)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

func (e *AuthError) Unwrap() error {
	return e.Cause
}
