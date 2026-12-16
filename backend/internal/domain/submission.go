package domain

import "strings"

// IsActiveSubmissionStatus reports whether Moodle's AnswerStatus ("Состояние ответа" / "Submission status")
// indicates an active student submission (explicitly excluding drafts and unsubmitted states).
func IsActiveSubmissionStatus(answerStatus string) bool {
	low := strings.ToLower(strings.TrimSpace(answerStatus))
	if low == "" {
		return false
	}
	if strings.Contains(low, "отправлено для оценивания") || strings.Contains(low, "submitted for grading") {
		return true
	}
	if strings.Contains(low, "не отправлено") ||
		strings.Contains(low, "черновик") ||
		strings.Contains(low, "draft") ||
		strings.Contains(low, "еще не представлены") ||
		strings.Contains(low, "ещё не представлены") ||
		strings.Contains(low, "ничего не отправлено") ||
		strings.Contains(low, "ни одной попытки") ||
		strings.Contains(low, "no attempt") ||
		strings.Contains(low, "nothing has been submitted") {
		return false
	}
	return strings.Contains(low, "отправлено") || strings.Contains(low, "submitted")
}

// IsGradedStatus reports whether Moodle's GradingStatus ("Состояние оценивания" / "Grading status")
// indicates that the activity has been graded (excluding "Не оценено" / "Not graded").
func IsGradedStatus(gradingStatus string) bool {
	low := strings.ToLower(strings.TrimSpace(gradingStatus))
	if low == "" {
		return false
	}
	if strings.Contains(low, "не оценено") || strings.Contains(low, "not graded") {
		return false
	}
	return strings.Contains(low, "оценено") || strings.Contains(low, "graded")
}

// IsQuizFinishedStatus reports whether AnswerStatus indicates a finished quiz attempt.
func IsQuizFinishedStatus(answerStatus string) bool {
	low := strings.ToLower(strings.TrimSpace(answerStatus))
	if low == "" {
		return false
	}
	return strings.Contains(low, "завершен") || strings.Contains(low, "finished")
}

// FormatSubmissionStatus builds a concise human-readable submission status from AnswerStatus and GradingStatus.
func FormatSubmissionStatus(answerStatus, gradingStatus string) string {
	ans := strings.TrimSpace(answerStatus)
	grade := strings.TrimSpace(gradingStatus)
	activeSub := IsActiveSubmissionStatus(ans)
	graded := IsGradedStatus(grade)

	switch {
	case activeSub && graded:
		return "Отправлено · Оценено"
	case activeSub:
		return ans
	case IsQuizFinishedStatus(ans):
		return ans
	case graded:
		return grade
	default:
		return ans
	}
}

// ComputeIsSubmitted determines whether an SDO activity counts as submitted by the student.
// Critically, a graded zero (e.g. GradingStatus="Оценено" with Points=0.0 and no active submission)
// evaluates to false.
func ComputeIsSubmitted(answerStatus, gradingStatus string, points *float64, isCompletedBadge bool, kind string) bool {
	isActiveSubmission := IsActiveSubmissionStatus(answerStatus)
	isGraded := IsGradedStatus(gradingStatus)
	isQuizFinished := IsQuizFinishedStatus(answerStatus)

	if isActiveSubmission && !(isGraded && points != nil && *points <= 0) {
		return true
	}
	if points != nil && *points > 0 {
		return true
	}
	if isGraded && points == nil {
		return true
	}
	if (kind == "quiz" || isQuizFinished) && isQuizFinished && (points == nil || *points > 0) {
		return true
	}
	if isCompletedBadge && (points == nil || *points > 0) {
		return true
	}
	return false
}
