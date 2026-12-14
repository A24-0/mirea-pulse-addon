package domain

import (
	"reflect"
	"testing"
)

func TestDefaultPeriodDays(t *testing.T) {
	got := DefaultPeriodDays()
	want := []int{1, 7, 30}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("DefaultPeriodDays() = %v, want %v", got, want)
	}
	// Mutating returned slice must not affect future calls.
	got[1] = 99
	if !reflect.DeepEqual(DefaultPeriodDays(), want) {
		t.Fatalf("DefaultPeriodDays() returned shared backing slice")
	}
}

func TestParseDeadlinePeriod(t *testing.T) {
	cases := []struct {
		raw       string
		wantDays  int
		wantAll   bool
		wantValid bool
	}{
		{raw: "today", wantDays: 1, wantAll: false, wantValid: true},
		{raw: "  TODAY ", wantDays: 1, wantAll: false, wantValid: true},
		{raw: "all", wantDays: 0, wantAll: true, wantValid: true},
		{raw: " ALL ", wantDays: 0, wantAll: true, wantValid: true},
		{raw: "1d", wantDays: 1, wantAll: false, wantValid: true},
		{raw: "4d", wantDays: 4, wantAll: false, wantValid: true},
		{raw: "7d", wantDays: 7, wantAll: false, wantValid: true},
		{raw: "10D", wantDays: 10, wantAll: false, wantValid: true},
		{raw: "15d", wantDays: 15, wantAll: false, wantValid: true},
		{raw: "30d", wantDays: 30, wantAll: false, wantValid: true},
		{raw: "365d", wantDays: 365, wantAll: false, wantValid: true},
		{raw: "", wantDays: 0, wantAll: false, wantValid: false},
		{raw: "0d", wantDays: 0, wantAll: false, wantValid: false},
		{raw: "-5d", wantDays: 0, wantAll: false, wantValid: false},
		{raw: "+5d", wantDays: 0, wantAll: false, wantValid: false},
		{raw: "366d", wantDays: 0, wantAll: false, wantValid: false},
		{raw: "400d", wantDays: 0, wantAll: false, wantValid: false},
		{raw: "abc", wantDays: 0, wantAll: false, wantValid: false},
		{raw: "7", wantDays: 0, wantAll: false, wantValid: false},
		{raw: "d", wantDays: 0, wantAll: false, wantValid: false},
	}

	for _, tc := range cases {
		days, isAll, ok := ParseDeadlinePeriod(tc.raw)
		if days != tc.wantDays || isAll != tc.wantAll || ok != tc.wantValid {
			t.Errorf("ParseDeadlinePeriod(%q) = (%d, %v, %v), want (%d, %v, %v)",
				tc.raw, days, isAll, ok, tc.wantDays, tc.wantAll, tc.wantValid)
		}
	}
}

func TestPeriodCodeForDays(t *testing.T) {
	if got := PeriodCodeForDays(1); got != DeadlinePeriodToday {
		t.Fatalf("PeriodCodeForDays(1) = %q, want %q", got, DeadlinePeriodToday)
	}
	if got := PeriodCodeForDays(4); got != DeadlinePeriod("4d") {
		t.Fatalf("PeriodCodeForDays(4) = %q, want %q", got, "4d")
	}
	if got := PeriodCodeForDays(30); got != DeadlinePeriod30D {
		t.Fatalf("PeriodCodeForDays(30) = %q, want %q", got, DeadlinePeriod30D)
	}
}
