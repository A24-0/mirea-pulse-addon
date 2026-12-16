package sqlite

import (
	"context"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
	"time"

	"pulse-backend/internal/domain"
)

func TestXPDeadlineRulesConcurrentReplayAndDurability(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "xp.db")
	st, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	for _, uid := range []string{"C1", "C2"} {
		if _, err := st.UpsertUser(ctx, domain.User{ID: uid, DisplayName: uid}); err != nil {
			t.Fatal(err)
		}
	}
	due := time.Date(2027, 3, 10, 10, 0, 0, 0, time.FixedZone("MSK", 10800))
	early, late, future := due.Add(-time.Minute), due.Add(time.Nanosecond), due.Add(3*time.Hour)
	now := due.Add(2 * time.Hour)
	zero := 0.0
	acts := []domain.SdoActivity{
		{SdoModID: "early", CourseID: 1, IsSubmitted: true, SubmittedAt: &early, SdoDueAt: &due},
		{SdoModID: "exact", CourseID: 1, IsSubmitted: true, SubmittedAt: &due, SdoDueAt: &due},
		{SdoModID: "late", CourseID: 1, IsSubmitted: true, SubmittedAt: &late, SdoDueAt: &due},
		{SdoModID: "missing", CourseID: 1, IsSubmitted: true, SdoDueAt: &due},
		{SdoModID: "no-due", CourseID: 1, IsSubmitted: true, SubmittedAt: &early},
		{SdoModID: "draft", CourseID: 1, SubmittedAt: &early, SdoDueAt: &due, AnswerStatus: "Черновик"},
		{SdoModID: "future", CourseID: 1, IsSubmitted: true, SubmittedAt: &future, SdoDueAt: &future},
		// A zero grade does not cancel the fact of an on-time active submission.
		{SdoModID: "zero-grade", CourseID: 1, SubmittedAt: &early, SdoDueAt: &due, AnswerStatus: "Отправлено для оценивания", GradingStatus: "Оценено", Points: &zero},
	}
	second, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()
	var wg sync.WaitGroup
	errs := make(chan error, 24)
	for i := 0; i < 24; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			store := st
			if i%2 == 0 {
				store = second
			}
			errs <- store.AwardSubmissionXP(ctx, "C1", acts, 10, now)
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	want := map[string]int{"early": 10, "exact": 10, "zero-grade": 10}
	got, err := st.ListSubmissionXP(ctx, "C1")
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("C1 rewards: %v, %v", got, err)
	}
	if err := st.AwardSubmissionXP(ctx, "C2", acts, 10, now); err != nil {
		t.Fatal(err)
	}
	got, err = st.ListSubmissionXP(ctx, "C2")
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("C2 rewards: %v, %v", got, err)
	}
	if err := st.UpsertStudentSubmissions(ctx, "C1", nil); err != nil {
		t.Fatal(err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}
	st, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.AwardSubmissionXP(ctx, "C1", acts, 25, now); err != nil {
		t.Fatal(err)
	}
	got, err = st.ListSubmissionXP(ctx, "C1")
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("reopen/policy change duplicated or changed rewards: %v %v", got, err)
	}
	if err := st.AwardSubmissionXP(ctx, "C1", acts, 0, now); err != nil {
		t.Fatal(err)
	}
	if err := st.AwardSubmissionXP(ctx, "", acts, 10, now); err == nil {
		t.Fatal("empty identity accepted")
	}
	if err := st.AwardSubmissionXP(ctx, "C1", acts, -1, now); err == nil {
		t.Fatal("negative XP accepted")
	}
}
