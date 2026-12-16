package aligner

import (
	"regexp"
	"strings"
)

var (
	tailControlRegex = regexp.MustCompile(`(?i)[_\s]*(зач[её]т|экзамен|диф\.?\s*зач[её]т).*$`)
	bracketTagRegex  = regexp.MustCompile(`\[[^\]]+\]`)
	subGroupTagRegex = regexp.MustCompile(`(?i)\([^)]*п\s*[/\\]?\s*г[^)]*\)|\b\d+\s*п\s*[/\\]?\s*г\b`)
	partTagRegex     = regexp.MustCompile(`(?i)\(\s*часть\s*[^)]+\)`)
	nonWordRegex     = regexp.MustCompile(`[^\p{L}\p{N}\s]+`)
)

var stopWords = map[string]bool{
	"программирование": true,
	"систем":           true,
	"системы":          true,
	"разработки":       true,
	"разработка":       true,
	"для":              true,
	"базе":             true,
	"часть":            true,
	"объектов":         true,
	"приложений":       true,
	"технологии":       true,
	"решения":          true,
	"прикладных":       true,
	"задач":            true,
	"инструменты":      true,
	"основы":           true,
	"моделирование":    true,
	"программного":     true,
	"обеспечения":      true,
	"создание":         true,
}

type aliasRule struct {
	Key      string
	Keywords []string
}

// Canonical MIREA subject aliases prevent cross-matching similar disciplines (e.g. ПКС vs ПЭПС).
var subjectAliases = []aliasRule{
	{Key: "peps", Keywords: []string{"пэпс", "электронных приборов"}},
	{Key: "pks", Keywords: []string{"пкс", "корпоративных систем"}},
	{Key: "spo", Keywords: []string{"спо", "создание программного обеспечения"}},
	{Key: "devops", Keywords: []string{"devops", "девопс"}},
	{Key: "ml", Keywords: []string{"ml", "машинного обучения"}},
	{Key: "3d", Keywords: []string{"3d", "3д", "трехмерное моделирование индустриальных"}},
	{Key: "frameworks", Keywords: []string{"фреймворк", "на базе фреймворков"}},
	{Key: "bzd", Keywords: []string{"бжд", "безопасность жизнедеятельности"}},
}

// CleanSubjectDisplay strips SDO technical suffixes while keeping readable Russian casing.
func CleanSubjectDisplay(raw string) string {
	s := strings.TrimSpace(raw)
	s = tailControlRegex.ReplaceAllString(s, "")
	s = bracketTagRegex.ReplaceAllString(s, "")
	s = subGroupTagRegex.ReplaceAllString(s, "")
	s = partTagRegex.ReplaceAllString(s, "")
	return strings.Join(strings.Fields(s), " ")
}

// NormalizeSubject produces a canonical lowercase string with "ё" normalized to "е".
func NormalizeSubject(raw string) string {
	s := CleanSubjectDisplay(raw)
	s = strings.ToLower(s)
	s = strings.ReplaceAll(s, "ё", "е")
	s = nonWordRegex.ReplaceAllString(s, " ")
	return strings.Join(strings.Fields(s), " ")
}

func resolveAliasKey(norm string) string {
	for _, rule := range subjectAliases {
		for _, kw := range rule.Keywords {
			nkw := strings.ReplaceAll(strings.ToLower(kw), "ё", "е")
			if containsWordOrPhrase(norm, nkw) {
				return rule.Key
			}
		}
	}
	return ""
}

func containsWordOrPhrase(haystack, needle string) bool {
	if strings.Contains(needle, " ") {
		return strings.Contains(haystack, needle)
	}
	for _, tok := range strings.Fields(haystack) {
		if tok == needle || (len(needle) >= 5 && strings.HasPrefix(tok, needle)) {
			return true
		}
	}
	return false
}

// MatchSubject determines whether an SDO course name corresponds to a schedule lesson subject.
func MatchSubject(sdoCourseName, lessonSubject string) bool {
	n1 := NormalizeSubject(sdoCourseName)
	n2 := NormalizeSubject(lessonSubject)
	if n1 == "" || n2 == "" {
		return false
	}
	if n1 == n2 {
		return true
	}

	k1 := resolveAliasKey(n1)
	k2 := resolveAliasKey(n2)
	if k1 != "" || k2 != "" {
		if k1 != "" && k2 != "" {
			return k1 == k2
		}
		// If one matches an explicit alias key and the other has no matching alias, reject cross-match.
		if k1 != "" && k2 == "" {
			return false
		}
	}

	if strings.Contains(n1, n2) || strings.Contains(n2, n1) {
		return true
	}

	t1 := distinctiveTokens(n1)
	t2 := distinctiveTokens(n2)
	if len(t1) == 0 || len(t2) == 0 {
		return tokensOverlapCount(strings.Fields(n1), strings.Fields(n2)) >= 2
	}

	shorter, longer := t1, t2
	if len(t2) < len(t1) {
		shorter, longer = t2, t1
	}
	for _, w := range shorter {
		if !tokenPresent(w, longer) {
			return false
		}
	}
	return true
}

func distinctiveTokens(norm string) []string {
	var out []string
	for _, tok := range strings.Fields(norm) {
		if len([]rune(tok)) <= 2 || stopWords[tok] {
			continue
		}
		out = append(out, tok)
	}
	return out
}

func tokenPresent(target string, pool []string) bool {
	for _, p := range pool {
		if p == target {
			return true
		}
		tr := []rune(target)
		pr := []rune(p)
		if len(tr) >= 5 && len(pr) >= 5 {
			minPrefix := 5
			if string(tr[:minPrefix]) == string(pr[:minPrefix]) {
				return true
			}
		}
	}
	return false
}

func tokensOverlapCount(a, b []string) int {
	count := 0
	for _, wa := range a {
		if tokenPresent(wa, b) {
			count++
		}
	}
	return count
}
