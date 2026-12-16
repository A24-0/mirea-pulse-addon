package client

import (
	"context"
	"fmt"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

// BreakerState represents the standard closed/open/half_open circuit breaker lifecycle.
type BreakerState string

const (
	BreakerClosed   BreakerState = "closed"
	BreakerOpen     BreakerState = "open"
	BreakerHalfOpen BreakerState = "half_open"
)

// BreakerSnapshot exposes circuit breaker metrics for diagnostics and health checks.
type BreakerSnapshot struct {
	Name                string       `json:"name"`
	State               BreakerState `json:"state"`
	ConsecutiveFailures int          `json:"consecutiveFailures"`
	FailuresTotal       int64        `json:"failuresTotal"`
	SuccessTotal        int64        `json:"successTotal"`
	RetryAfterSeconds   int          `json:"retryAfterSeconds,omitempty"`
}

// CircuitBreaker guards flaky upstreams from cascading timeouts.
type CircuitBreaker struct {
	name             string
	failureThreshold int
	openCooldown     time.Duration
	halfOpenMaxCalls int
	nowFn            func() time.Time

	mu                  sync.Mutex
	state               BreakerState
	consecutiveFailures int
	openedUntil         time.Time
	halfOpenInFlight    int
	failuresTotal       int64
	successTotal        int64
}

// NewCircuitBreaker creates a thread-safe circuit breaker with sensible defaults.
func NewCircuitBreaker(name string, failureThreshold int, openCooldown time.Duration, halfOpenMaxCalls int) *CircuitBreaker {
	if failureThreshold < 1 {
		failureThreshold = 1
	}
	if openCooldown <= 0 {
		openCooldown = 25 * time.Second
	}
	if halfOpenMaxCalls < 1 {
		halfOpenMaxCalls = 1
	}
	return &CircuitBreaker{
		name:             name,
		failureThreshold: failureThreshold,
		openCooldown:     openCooldown,
		halfOpenMaxCalls: halfOpenMaxCalls,
		nowFn:            time.Now,
		state:            BreakerClosed,
	}
}

// WithClock overrides the clock (intended for deterministic unit tests).
func (cb *CircuitBreaker) WithClock(nowFn func() time.Time) *CircuitBreaker {
	cb.mu.Lock()
	defer cb.mu.Unlock()
	cb.nowFn = nowFn
	return cb
}

// Allow checks if an upstream call is permitted right now.
func (cb *CircuitBreaker) Allow() (bool, time.Duration) {
	cb.mu.Lock()
	defer cb.mu.Unlock()

	now := cb.nowFn()
	if cb.state == BreakerOpen {
		if now.Before(cb.openedUntil) {
			retryAfter := cb.openedUntil.Sub(now)
			if retryAfter < time.Second {
				retryAfter = time.Second
			}
			return false, retryAfter
		}
		cb.state = BreakerHalfOpen
		cb.halfOpenInFlight = 0
	}

	if cb.state == BreakerHalfOpen {
		if cb.halfOpenInFlight >= cb.halfOpenMaxCalls {
			return false, time.Second
		}
		cb.halfOpenInFlight++
		return true, 0
	}

	return true, 0
}

// RecordSuccess transitions half-open/open breakers back to closed and resets failure streaks.
func (cb *CircuitBreaker) RecordSuccess() {
	cb.mu.Lock()
	defer cb.mu.Unlock()

	cb.successTotal++
	cb.consecutiveFailures = 0
	if cb.state == BreakerHalfOpen && cb.halfOpenInFlight > 0 {
		cb.halfOpenInFlight--
	}
	if cb.state == BreakerOpen || cb.state == BreakerHalfOpen {
		cb.state = BreakerClosed
		cb.openedUntil = time.Time{}
	}
}

// RecordFailure increments failure streaks and trips the breaker when threshold is reached.
func (cb *CircuitBreaker) RecordFailure() {
	cb.mu.Lock()
	defer cb.mu.Unlock()

	cb.failuresTotal++
	if cb.state == BreakerHalfOpen && cb.halfOpenInFlight > 0 {
		cb.halfOpenInFlight--
	}

	cb.consecutiveFailures++
	if cb.consecutiveFailures >= cb.failureThreshold || cb.state == BreakerHalfOpen {
		cb.state = BreakerOpen
		cb.openedUntil = cb.nowFn().Add(cb.openCooldown)
	}
}

// Snapshot returns an immutable diagnostic view of the breaker state.
func (cb *CircuitBreaker) Snapshot() BreakerSnapshot {
	cb.mu.Lock()
	defer cb.mu.Unlock()

	snap := BreakerSnapshot{
		Name:                cb.name,
		State:               cb.state,
		ConsecutiveFailures: cb.consecutiveFailures,
		FailuresTotal:       cb.failuresTotal,
		SuccessTotal:        cb.successTotal,
	}
	if cb.state == BreakerOpen {
		rem := cb.openedUntil.Sub(cb.nowFn())
		if rem > 0 {
			snap.RetryAfterSeconds = int(rem.Seconds()) + 1
		}
	}
	return snap
}

// SingleFlight provides typed single-flight deduplication over golang.org/x/sync/singleflight.
type SingleFlight[V any] struct {
	group singleflight.Group
}

// Do executes fn at most once concurrently for a given key, propagating context cancellation to callers.
func (s *SingleFlight[V]) Do(ctx context.Context, key string, fn func(context.Context) (V, error)) (V, error) {
	ch := s.group.DoChan(key, func() (any, error) {
		return fn(ctx)
	})
	select {
	case <-ctx.Done():
		var zero V
		return zero, ctx.Err()
	case res := <-ch:
		if res.Err != nil {
			var zero V
			return zero, res.Err
		}
		v, ok := res.Val.(V)
		if !ok {
			var zero V
			return zero, fmt.Errorf("singleflight unexpected value type %T", res.Val)
		}
		return v, nil
	}
}
