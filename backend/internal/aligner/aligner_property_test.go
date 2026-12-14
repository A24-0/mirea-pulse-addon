package aligner

import (
	"fmt"
	"math/rand"
	"reflect"
	"testing"
	"testing/quick"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

// TestAlignGroupDeadlines_Properties проверяет ключевые инварианты выравнивания дедлайнов
// на сотнях случайных комбинаций расписания и заданий СДО (property-based testing).
func TestAlignGroupDeadlines_Properties(t *testing.T) {
	now := time.Date(2026, 12, 14, 10, 0, 0, 0, config.MoscowLoc)
	subjects := []string{
		"Программирование корпоративных систем",
		"Компьютерный дизайн",
		"Безопасность жизнедеятельности",
		"Алгоритмы машинного обучения",
	}
	lessonTypes := []domain.LessonType{
		domain.LessonTypePR,
		domain.LessonTypeLAB,
		domain.LessonTypeLK,
	}
	strategies := []domain.AlignmentStrategy{
		domain.StrategyOnOrBeforeClass,
		domain.StrategyBufferMinus7D,
		domain.StrategyEveryNthPR,
		domain.StrategySplitSemesterWindow,
		domain.StrategyProjectMilestones,
	}

	prop := func(seed int64, actCountRaw uint8, lessonCountRaw uint8) bool {
		rng := rand.New(rand.NewSource(seed))
		actCount := int(actCountRaw%12) + 1
		lessonCount := int(lessonCountRaw % 18)

		lessons := make([]domain.LessonItem, 0, lessonCount)
		baseDate := time.Date(2026, 9, 1, 9, 0, 0, 0, config.MoscowLoc)
		for i := 0; i < lessonCount; i++ {
			dayOffset := rng.Intn(120)
			start := baseDate.AddDate(0, 0, dayOffset)
			end := start.Add(90 * time.Minute)
			subj := subjects[rng.Intn(len(subjects))]
			lessons = append(lessons, domain.LessonItem{
				ID:         fmt.Sprintf("les-%d", i),
				DateISO:    start.Format("2006-01-02"),
				PairNumber: (i % 6) + 1,
				TimeStart:  start.Format("15:04"),
				TimeEnd:    end.Format("15:04"),
				StartAt:    start,
				EndAt:      end,
				Subject:    subj,
				Type:       lessonTypes[rng.Intn(len(lessonTypes))],
				GroupName:  "ЭФБО-17-24",
			})
		}

		activities := make([]domain.SdoActivity, 0, actCount)
		for i := 0; i < actCount; i++ {
			subj := subjects[rng.Intn(len(subjects))]
			kind := "assign"
			if rng.Intn(3) == 0 {
				kind = "quiz"
			}
			var sdoDue *time.Time
			switch rng.Intn(4) {
			case 0:
				sdoDue = nil
			case 1:
				// Архивный год — должен всегда отбрасываться как stale
				archived := time.Date(2024, 12, 20, 23, 55, 0, 0, config.MoscowLoc)
				sdoDue = &archived
			default:
				due := baseDate.AddDate(0, 0, rng.Intn(130))
				sdoDue = &due
			}

			submitted := rng.Intn(2) == 0
			var submittedAt *time.Time
			if submitted && rng.Intn(2) == 0 {
				ts := now.Add(-24 * time.Hour)
				submittedAt = &ts
			}

			activities = append(activities, domain.SdoActivity{
				CourseID:    int64((i % 4) + 1),
				CourseName:  subj,
				SdoModID:    fmt.Sprintf("mod-%d", i),
				Kind:        kind,
				Title:       fmt.Sprintf("Практическая работа %d", i+1),
				SdoDueAt:    sdoDue,
				DueSource:   domain.DueSourceAssignPage,
				Strategy:    strategies[rng.Intn(len(strategies))],
				IsSubmitted: submitted,
				SubmittedAt: submittedAt,
			})
		}

		res := AlignGroupDeadlines("ЭФБО-17-24", activities, lessons, now)

		// Инвариант 1: 1-в-1 соответствие по количеству работ
		if len(res) != len(activities) {
			t.Logf("length mismatch: got %d, want %d", len(res), len(activities))
			return false
		}

		// Инвариант 2: строгий порядок сортировки (EffectiveDueAt по возрастанию, nil в конце)
		for i := 1; i < len(res); i++ {
			prev, curr := res[i-1].EffectiveDueAt, res[i].EffectiveDueAt
			if prev == nil && curr != nil {
				t.Logf("nil EffectiveDueAt appeared before non-nil at index %d", i)
				return false
			}
			if prev != nil && curr != nil && curr.Before(*prev) {
				t.Logf("unsorted EffectiveDueAt at index %d: %v > %v", i, prev, curr)
				return false
			}
		}

		// Инвариант 3: сданные работы никогда не становятся просроченными
		// Инвариант 4: если привязана пара, обязательно есть EffectiveDueAt
		// Инвариант 5: архивные работы прошлых лет не размещаются на парах текущего семестра
		semesterStartYear := inferSemesterStartYear(lessons, now)
		for _, d := range res {
			if d.IsSubmitted && d.Status != "submitted" {
				t.Logf("submitted item %s got non-submitted status %s", d.ID, d.Status)
				return false
			}
			if d.MatchedLesson != nil && d.EffectiveDueAt == nil {
				t.Logf("item %s has matched lesson but nil EffectiveDueAt", d.ID)
				return false
			}
			if d.SdoDueAt != nil && d.SdoDueAt.In(config.MoscowLoc).Year() < semesterStartYear {
				if d.EffectiveDueAt != nil || !d.IsStaleSdoDue {
					t.Logf("archived item %s leaked into current schedule", d.ID)
					return false
				}
			}
		}

		return true
	}

	if err := quick.Check(prop, &quick.Config{MaxCount: 250}); err != nil {
		t.Fatalf("property check failed: %v", err)
	}
}

// TestAlignGroupDeadlines_DifferentialPermutation проверяет детерминизм (дифференциальный тест):
// результат выравнивания не должен зависеть от порядка входных активностей и уроков.
func TestAlignGroupDeadlines_DifferentialPermutation(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, config.MoscowLoc)
	d1 := time.Date(2026, 12, 20, 23, 55, 0, 0, config.MoscowLoc)
	d2 := time.Date(2026, 12, 24, 23, 59, 0, 0, config.MoscowLoc)

	lessons := []domain.LessonItem{
		{
			ID: "l1", DateISO: "2026-12-16", PairNumber: 2, TimeStart: "10:40", TimeEnd: "12:10",
			StartAt: time.Date(2026, 12, 16, 10, 40, 0, 0, config.MoscowLoc),
			EndAt:   time.Date(2026, 12, 16, 12, 10, 0, 0, config.MoscowLoc),
			Subject: "Компьютерный дизайн", Type: domain.LessonTypePR, GroupName: "ЭФБО-17-24",
		},
		{
			ID: "l2", DateISO: "2026-12-21", PairNumber: 1, TimeStart: "09:00", TimeEnd: "10:30",
			StartAt: time.Date(2026, 12, 21, 9, 0, 0, 0, config.MoscowLoc),
			EndAt:   time.Date(2026, 12, 21, 10, 30, 0, 0, config.MoscowLoc),
			Subject: "Компьютерный дизайн", Type: domain.LessonTypePR, GroupName: "ЭФБО-17-24",
		},
		{
			ID: "l3", DateISO: "2026-12-23", PairNumber: 3, TimeStart: "12:40", TimeEnd: "14:10",
			StartAt: time.Date(2026, 12, 23, 12, 40, 0, 0, config.MoscowLoc),
			EndAt:   time.Date(2026, 12, 23, 14, 10, 0, 0, config.MoscowLoc),
			Subject: "Программирование корпоративных систем", Type: domain.LessonTypeLAB, GroupName: "ЭФБО-17-24",
		},
	}

	activities := []domain.SdoActivity{
		{CourseID: 1, CourseName: "Компьютерный дизайн", SdoModID: "m1", Kind: "assign", Title: "Практическое задание 5", SdoDueAt: &d1, Strategy: domain.StrategyOnOrBeforeClass},
		{CourseID: 2, CourseName: "Программирование корпоративных систем", SdoModID: "m2", Kind: "assign", Title: "Лабораторная работа 7", SdoDueAt: &d2, Strategy: domain.StrategyOnOrBeforeClass},
		{CourseID: 2, CourseName: "Программирование корпоративных систем", SdoModID: "m3", Kind: "quiz", Title: "Итоговый тест", SdoDueAt: &d2},
	}

	baseline := AlignGroupDeadlines("ЭФБО-17-24", activities, lessons, now)

	// Переставляем входные массивы в обратном порядке и сравниваем результат
	revLessons := []domain.LessonItem{lessons[2], lessons[1], lessons[0]}
	revActivities := []domain.SdoActivity{activities[2], activities[1], activities[0]}

	candidate := AlignGroupDeadlines("ЭФБО-17-24", revActivities, revLessons, now)

	if !reflect.DeepEqual(baseline, candidate) {
		t.Fatalf("differential mismatch under input permutation:\nbaseline=%+v\ncandidate=%+v", baseline, candidate)
	}
}
