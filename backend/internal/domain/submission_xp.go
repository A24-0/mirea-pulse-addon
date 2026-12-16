package domain

import (
	"strings"
	"time"
)

func EligibleForSubmissionXP(act SdoActivity, now time.Time) bool {
	if strings.TrimSpace(act.SdoModID) == "" || act.SubmittedAt == nil || act.SdoDueAt == nil {
		return false
	}
	if act.SubmittedAt.IsZero() || act.SdoDueAt.IsZero() || act.SubmittedAt.After(*act.SdoDueAt) || act.SubmittedAt.After(now) {
		return false
	}
	return act.IsSubmitted || IsActiveSubmissionStatus(act.AnswerStatus) || IsQuizFinishedStatus(act.AnswerStatus)
}
