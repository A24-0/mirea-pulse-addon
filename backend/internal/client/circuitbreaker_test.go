package client

import (
	"context"
	"sync/atomic"
	"testing"
	"time"
)

func TestCircuitBreakerLifecycle(t *testing.T) {
	now := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	cb := NewCircuitBreaker("test", 3, 25*time.Second, 1).WithClock(func() time.Time { return now })

	for i := 0; i < 3; i++ {
		ok, _ := cb.Allow()
		if !ok {
			t.Fatalf("expected breaker closed on iteration %d", i)
		}
		cb.RecordFailure()
	}

	if snap := cb.Snapshot(); snap.State != BreakerOpen {
		t.Fatalf("expected open state, got %s", snap.State)
	}

	if ok, retry := cb.Allow(); ok || retry <= 0 {
		t.Fatalf("expected fast-fail while open, got ok=%v retry=%v", ok, retry)
	}

	// Advance past cooldown -> half_open allows 1 probe call.
	now = now.Add(26 * time.Second)
	ok, _ := cb.Allow()
	if !ok {
		t.Fatalf("expected probe allowed after cooldown")
	}
	if ok2, _ := cb.Allow(); ok2 {
		t.Fatalf("expected second concurrent half-open probe rejected")
	}

	cb.RecordSuccess()
	if snap := cb.Snapshot(); snap.State != BreakerClosed || snap.ConsecutiveFailures != 0 {
		t.Fatalf("expected closed after probe success, got %+v", snap)
	}
}

func TestSingleFlightDeduplicatesConcurrentCalls(t *testing.T) {
	var sf SingleFlight[string]
	var calls atomic.Int32

	errs := make(chan error, 8)
	vals := make(chan string, 8)
	for i := 0; i < 8; i++ {
		go func() {
			v, err := sf.Do(context.Background(), "same-key", func(context.Context) (string, error) {
				calls.Add(1)
				time.Sleep(40 * time.Millisecond)
				return "ok", nil
			})
			vals <- v
			errs <- err
		}()
	}

	for i := 0; i < 8; i++ {
		if err := <-errs; err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if v := <-vals; v != "ok" {
			t.Fatalf("unexpected value %q", v)
		}
	}
	if got := calls.Load(); got != 1 {
		t.Fatalf("expected 1 singleflight execution, got %d", got)
	}
}
