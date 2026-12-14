package schedule

import (
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"pulse-backend/internal/config"
	"pulse-backend/internal/domain"
)

var (
	subGroupRegex      = regexp.MustCompile(`(?i)(\d+)\s*п\s*[/\\]?\s*г`)
	teacherDescRegex   = regexp.MustCompile(`(?im)Преподаватель:\s*(.+)$`)
	roomCampusRegex    = regexp.MustCompile(`^(.+?)\s*\(([^)]+)\)\s*$`)
	summaryPrefixRegex = regexp.MustCompile(`^(ПР|ЛК|Л|ЛАБ|ЛР|ДОП|ЗАЧ|ЭКЗ|СР|КОНС)\s+`)
)

// ParsedCalendar holds schedule versions and raw VEVENT definitions ready for window expansion.
type ParsedCalendar struct {
	CalName  string
	Versions []domain.ScheduleVersion
	Events   []rawVEvent
}

type rawProp struct {
	Name   string
	Params map[string]string
	Value  string
}

type rawVEvent struct {
	UID               string
	Summary           string
	Description       string
	Location          string
	Categories        []string
	Transp            string
	DTStart           time.Time
	DTEnd             time.Time
	AllDay            bool
	RRule             *rruleSpec
	ExDates           []time.Time
	ExDateDays        map[string]bool
	MetaDiscipline    string
	MetaLessonType    string
	MetaFullType      string
	MetaAdditional    string
	MetaGroups        []string
	MetaTeachers      []string
	MetaAuditoriums   []auditoriumMeta
	MetaSubGroups     []int
	ScheduleVersionID int
}

type auditoriumMeta struct {
	Title  string
	Number string
	Campus string
}

type rruleSpec struct {
	Freq     string
	Interval int
	Count    int
	Until    *time.Time
	ByDay    []time.Weekday
	Wkst     time.Weekday
}

// ParseICal parses an RFC 5545 calendar document including X-SCHEDULE-VERSION and X-META-* properties.
func ParseICal(raw string) (*ParsedCalendar, error) {
	lines := unfoldICalLines(raw)
	cal := &ParsedCalendar{}

	type compKind int
	const (
		compNone compKind = iota
		compCalendar
		compEvent
		compScheduleVersion
		compTimezone
		compOther
	)

	var stack []compKind
	var curEvent *rawVEvent
	var curVersion *domain.ScheduleVersion

	topKind := func() compKind {
		if len(stack) == 0 {
			return compNone
		}
		return stack[len(stack)-1]
	}

	for _, line := range lines {
		if strings.TrimSpace(line) == "" {
			continue
		}
		prop, ok := parseICalProp(line)
		if !ok {
			continue
		}

		switch prop.Name {
		case "BEGIN":
			val := strings.ToUpper(strings.TrimSpace(prop.Value))
			switch val {
			case "VCALENDAR":
				stack = append(stack, compCalendar)
			case "VEVENT":
				stack = append(stack, compEvent)
				curEvent = &rawVEvent{
					ExDateDays: make(map[string]bool),
				}
			case "X-SCHEDULE-VERSION":
				stack = append(stack, compScheduleVersion)
				curVersion = &domain.ScheduleVersion{}
			case "VTIMEZONE", "STANDARD", "DAYLIGHT":
				stack = append(stack, compTimezone)
			default:
				stack = append(stack, compOther)
			}
			continue
		case "END":
			val := strings.ToUpper(strings.TrimSpace(prop.Value))
			if len(stack) > 0 {
				kind := topKind()
				stack = stack[:len(stack)-1]
				if kind == compEvent && val == "VEVENT" && curEvent != nil {
					cal.Events = append(cal.Events, *curEvent)
					curEvent = nil
				} else if kind == compScheduleVersion && val == "X-SCHEDULE-VERSION" && curVersion != nil {
					cal.Versions = append(cal.Versions, *curVersion)
					curVersion = nil
				}
			}
			continue
		}

		switch topKind() {
		case compCalendar:
			if prop.Name == "X-WR-CALNAME" {
				cal.CalName = unescapeICalText(prop.Value)
			}
		case compScheduleVersion:
			if curVersion != nil {
				applyVersionProp(curVersion, prop)
			}
		case compEvent:
			if curEvent != nil {
				applyEventProp(curEvent, prop)
			}
		}
	}

	return cal, nil
}

// ExpandLessons expands recurring and single VEVENTs within [from, to] in Europe/Moscow.
func (c *ParsedCalendar) ExpandLessons(from, to time.Time, fallbackGroup string) []domain.LessonItem {
	fromMSK := from.In(config.MoscowLoc)
	toMSK := to.In(config.MoscowLoc)

	versionByID := make(map[int]string, len(c.Versions))
	for _, v := range c.Versions {
		versionByID[v.SVID] = v.Type
	}

	if fallbackGroup == "" {
		fallbackGroup = c.CalName
	}

	lessons := make([]domain.LessonItem, 0)
	for _, ev := range c.Events {
		if strings.EqualFold(ev.Transp, "TRANSPARENT") {
			continue
		}
		if ev.DTStart.IsZero() {
			continue
		}
		// Skip date-only week banners lacking lesson metadata if any escaped TRANSP filtering.
		if ev.AllDay && ev.MetaLessonType == "" && len(ev.Categories) == 0 {
			continue
		}

		occurrences := expandEventOccurrences(ev, fromMSK, toMSK)
		if len(occurrences) == 0 {
			continue
		}

		duration := ev.DTEnd.Sub(ev.DTStart)
		if duration <= 0 {
			duration = 90 * time.Minute
		}

		for _, startAt := range occurrences {
			endAt := startAt.Add(duration)
			lesson := buildLessonItem(ev, startAt, endAt, versionByID[ev.ScheduleVersionID], fallbackGroup)
			lessons = append(lessons, lesson)
		}
	}

	sort.Slice(lessons, func(i, j int) bool {
		if !lessons[i].StartAt.Equal(lessons[j].StartAt) {
			return lessons[i].StartAt.Before(lessons[j].StartAt)
		}
		if lessons[i].PairNumber != lessons[j].PairNumber {
			return lessons[i].PairNumber < lessons[j].PairNumber
		}
		return lessons[i].Subject < lessons[j].Subject
	})

	return lessons
}

// GroupLessonsByDate groups lessons by YYYY-MM-DD dateIso and sorts each day's slice by PairNumber and TimeStart.
// It always returns a non-nil map so JSON serialization produces {} rather than null when empty.
func GroupLessonsByDate(lessons []domain.LessonItem) map[string][]domain.LessonItem {
	byDate := make(map[string][]domain.LessonItem)
	for _, lesson := range lessons {
		dateKey := strings.TrimSpace(lesson.DateISO)
		if dateKey == "" && !lesson.StartAt.IsZero() {
			dateKey = lesson.StartAt.In(config.MoscowLoc).Format("2006-01-02")
		}
		if dateKey == "" {
			continue
		}
		byDate[dateKey] = append(byDate[dateKey], lesson)
	}
	for dateKey, dayLessons := range byDate {
		sort.Slice(dayLessons, func(i, j int) bool {
			if dayLessons[i].PairNumber != dayLessons[j].PairNumber {
				return dayLessons[i].PairNumber < dayLessons[j].PairNumber
			}
			if dayLessons[i].TimeStart != dayLessons[j].TimeStart {
				return dayLessons[i].TimeStart < dayLessons[j].TimeStart
			}
			if !dayLessons[i].StartAt.Equal(dayLessons[j].StartAt) {
				return dayLessons[i].StartAt.Before(dayLessons[j].StartAt)
			}
			return dayLessons[i].Subject < dayLessons[j].Subject
		})
		byDate[dateKey] = dayLessons
	}
	return byDate
}

func unfoldICalLines(raw string) []string {
	normalized := strings.ReplaceAll(raw, "\r\n", "\n")
	rawLines := strings.Split(normalized, "\n")
	var unfolded []string
	for _, line := range rawLines {
		if len(line) > 0 && (line[0] == ' ' || line[0] == '\t') {
			if len(unfolded) > 0 {
				unfolded[len(unfolded)-1] += line[1:]
				continue
			}
		}
		unfolded = append(unfolded, strings.TrimRight(line, "\r"))
	}
	return unfolded
}

func parseICalProp(line string) (rawProp, bool) {
	inQuotes := false
	colonIdx := -1
	for i := 0; i < len(line); i++ {
		switch line[i] {
		case '"':
			inQuotes = !inQuotes
		case ':':
			if !inQuotes {
				colonIdx = i
			}
		}
		if colonIdx >= 0 {
			break
		}
	}
	if colonIdx <= 0 {
		return rawProp{}, false
	}

	left := line[:colonIdx]
	val := line[colonIdx+1:]

	parts := splitUnquoted(left, ';')
	name := strings.ToUpper(strings.TrimSpace(parts[0]))
	params := make(map[string]string, len(parts)-1)
	for _, p := range parts[1:] {
		eqIdx := strings.IndexByte(p, '=')
		if eqIdx <= 0 {
			continue
		}
		pk := strings.ToUpper(strings.TrimSpace(p[:eqIdx]))
		pv := strings.Trim(strings.TrimSpace(p[eqIdx+1:]), `"`)
		params[pk] = pv
	}

	return rawProp{Name: name, Params: params, Value: val}, true
}

func splitUnquoted(s string, sep byte) []string {
	var out []string
	inQuotes := false
	start := 0
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '"':
			inQuotes = !inQuotes
		case sep:
			if !inQuotes {
				out = append(out, s[start:i])
				start = i + 1
			}
		}
	}
	out = append(out, s[start:])
	return out
}

func unescapeICalText(s string) string {
	r := strings.NewReplacer(
		`\\`, `\`,
		`\n`, "\n",
		`\N`, "\n",
		`\,`, ",",
		`\;`, ";",
	)
	return r.Replace(s)
}

func applyVersionProp(v *domain.ScheduleVersion, prop rawProp) {
	switch prop.Name {
	case "SVID":
		v.SVID, _ = strconv.Atoi(strings.TrimSpace(prop.Value))
	case "X-SV-TYPE":
		v.Type = strings.ToUpper(strings.TrimSpace(prop.Value))
	case "X-SV-START":
		if t, _, ok := parseICalTime(prop.Value, prop.Params["TZID"]); ok {
			v.Start = t
		}
	case "X-SV-END":
		if t, _, ok := parseICalTime(prop.Value, prop.Params["TZID"]); ok {
			v.End = t
		}
	}
}

func applyEventProp(ev *rawVEvent, prop rawProp) {
	switch prop.Name {
	case "UID":
		ev.UID = strings.TrimSpace(prop.Value)
	case "SUMMARY":
		ev.Summary = unescapeICalText(strings.TrimSpace(prop.Value))
	case "DESCRIPTION":
		ev.Description = unescapeICalText(strings.TrimSpace(prop.Value))
	case "LOCATION":
		ev.Location = unescapeICalText(strings.TrimSpace(prop.Value))
	case "CATEGORIES":
		for _, c := range strings.Split(prop.Value, ",") {
			if ct := strings.TrimSpace(unescapeICalText(c)); ct != "" {
				ev.Categories = append(ev.Categories, ct)
			}
		}
	case "TRANSP":
		ev.Transp = strings.ToUpper(strings.TrimSpace(prop.Value))
	case "DTSTART":
		if t, allDay, ok := parseICalTime(prop.Value, prop.Params["TZID"]); ok {
			ev.DTStart = t
			ev.AllDay = allDay
		}
	case "DTEND":
		if t, _, ok := parseICalTime(prop.Value, prop.Params["TZID"]); ok {
			ev.DTEnd = t
		}
	case "RRULE":
		if spec := parseRRule(prop.Value); spec != nil {
			ev.RRule = spec
		}
	case "EXDATE":
		tzid := prop.Params["TZID"]
		for _, part := range strings.Split(prop.Value, ",") {
			if t, allDay, ok := parseICalTime(strings.TrimSpace(part), tzid); ok {
				ev.ExDates = append(ev.ExDates, t)
				if allDay {
					ev.ExDateDays[t.In(config.MoscowLoc).Format("2006-01-02")] = true
				}
			}
		}
	case "X-META-DISCIPLINE":
		ev.MetaDiscipline = unescapeICalText(strings.TrimSpace(prop.Value))
	case "X-META-LESSON_TYPE":
		ev.MetaLessonType = unescapeICalText(strings.TrimSpace(prop.Value))
	case "X-META-FULL_LESSON_TYPE":
		ev.MetaFullType = unescapeICalText(strings.TrimSpace(prop.Value))
	case "X-META-ADDITIONAL_LESSON_TYPE":
		ev.MetaAdditional = unescapeICalText(strings.TrimSpace(prop.Value))
	case "X-META-GROUP":
		if v := strings.TrimSpace(unescapeICalText(prop.Value)); v != "" {
			ev.MetaGroups = append(ev.MetaGroups, v)
		}
	case "X-META-TEACHER":
		if v := strings.TrimSpace(unescapeICalText(prop.Value)); v != "" {
			ev.MetaTeachers = append(ev.MetaTeachers, v)
		}
	case "X-META-AUDITORIUM":
		ev.MetaAuditoriums = append(ev.MetaAuditoriums, auditoriumMeta{
			Title:  strings.TrimSpace(unescapeICalText(prop.Value)),
			Number: strings.TrimSpace(prop.Params["NUMBER"]),
			Campus: strings.TrimSpace(prop.Params["CAMPUS"]),
		})
	case "X-META-SUB_GROUP":
		if n, err := strconv.Atoi(strings.TrimSpace(prop.Value)); err == nil && n > 0 {
			ev.MetaSubGroups = append(ev.MetaSubGroups, n)
		}
	case "X-SCHEDULE_VERSION-ID":
		ev.ScheduleVersionID, _ = strconv.Atoi(strings.TrimSpace(prop.Value))
	}
}

func parseICalTime(val string, tzid string) (time.Time, bool, bool) {
	v := strings.TrimSpace(val)
	if v == "" {
		return time.Time{}, false, false
	}

	// Support ISO timestamps inside X-SV-START / X-SV-END.
	if strings.Contains(v, "-") && strings.Contains(v, "T") {
		if t, err := time.Parse(time.RFC3339Nano, v); err == nil {
			return t.In(config.MoscowLoc), false, true
		}
	}

	loc := resolveTZ(tzid)

	if len(v) == 8 && !strings.Contains(v, "T") {
		if t, err := time.ParseInLocation("20060102", v, loc); err == nil {
			return t.In(config.MoscowLoc), true, true
		}
		return time.Time{}, false, false
	}

	if strings.HasSuffix(v, "Z") {
		if t, err := time.Parse("20060102T150405Z", v); err == nil {
			return t.In(config.MoscowLoc), false, true
		}
		return time.Time{}, false, false
	}

	if t, err := time.ParseInLocation("20060102T150405", v, loc); err == nil {
		return t.In(config.MoscowLoc), false, true
	}
	return time.Time{}, false, false
}

func resolveTZ(tzid string) *time.Location {
	tz := strings.TrimSpace(tzid)
	if tz == "" || strings.EqualFold(tz, "Europe/Moscow") || strings.EqualFold(tz, "MSK") || strings.Contains(strings.ToLower(tz), "russian standard time") {
		return config.MoscowLoc
	}
	if loc, err := time.LoadLocation(tz); err == nil {
		return loc
	}
	return config.MoscowLoc
}

func parseRRule(raw string) *rruleSpec {
	spec := &rruleSpec{
		Interval: 1,
		Wkst:     time.Monday,
	}
	for _, part := range strings.Split(raw, ";") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) != 2 {
			continue
		}
		k := strings.ToUpper(strings.TrimSpace(kv[0]))
		v := strings.ToUpper(strings.TrimSpace(kv[1]))
		switch k {
		case "FREQ":
			spec.Freq = v
		case "INTERVAL":
			if n, err := strconv.Atoi(v); err == nil && n > 0 {
				spec.Interval = n
			}
		case "COUNT":
			if n, err := strconv.Atoi(v); err == nil && n > 0 {
				spec.Count = n
			}
		case "UNTIL":
			if t, allDay, ok := parseICalTime(v, ""); ok {
				if allDay {
					eod := time.Date(t.Year(), t.Month(), t.Day(), 23, 59, 59, 0, config.MoscowLoc)
					spec.Until = &eod
				} else {
					spec.Until = &t
				}
			}
		case "BYDAY":
			for _, d := range strings.Split(v, ",") {
				if wd, ok := parseWeekdayToken(d); ok {
					spec.ByDay = append(spec.ByDay, wd)
				}
			}
		case "WKST":
			if wd, ok := parseWeekdayToken(v); ok {
				spec.Wkst = wd
			}
		}
	}
	if spec.Freq == "" {
		return nil
	}
	return spec
}

func parseWeekdayToken(tok string) (time.Weekday, bool) {
	if len(tok) < 2 {
		return time.Sunday, false
	}
	suffix := tok[len(tok)-2:]
	switch suffix {
	case "MO":
		return time.Monday, true
	case "TU":
		return time.Tuesday, true
	case "WE":
		return time.Wednesday, true
	case "TH":
		return time.Thursday, true
	case "FR":
		return time.Friday, true
	case "SA":
		return time.Saturday, true
	case "SU":
		return time.Sunday, true
	default:
		return time.Sunday, false
	}
}

func expandEventOccurrences(ev rawVEvent, from, to time.Time) []time.Time {
	isExcluded := func(t time.Time) bool {
		tMSK := t.In(config.MoscowLoc)
		if ev.ExDateDays[tMSK.Format("2006-01-02")] {
			return true
		}
		stamp := tMSK.Format("20060102T1504")
		for _, ex := range ev.ExDates {
			if ex.Equal(t) || ex.In(config.MoscowLoc).Format("20060102T1504") == stamp {
				return true
			}
		}
		return false
	}

	inWindow := func(t time.Time) bool {
		return !t.Before(from) && !t.After(to)
	}

	dtStart := ev.DTStart.In(config.MoscowLoc)
	if ev.RRule == nil {
		if inWindow(dtStart) && !isExcluded(dtStart) {
			return []time.Time{dtStart}
		}
		return nil
	}

	rule := ev.RRule
	hardStop := to
	if rule.Until != nil && rule.Until.Before(hardStop) {
		hardStop = *rule.Until
	}
	// Safety cap if neither UNTIL nor COUNT is present.
	if rule.Until == nil && rule.Count == 0 {
		maxCap := dtStart.AddDate(2, 0, 0)
		if hardStop.After(maxCap) {
			hardStop = maxCap
		}
	}

	var out []time.Time
	generated := 0

	switch rule.Freq {
	case "DAILY":
		for cur := dtStart; !cur.After(hardStop); cur = cur.AddDate(0, 0, rule.Interval) {
			generated++
			if rule.Count > 0 && generated > rule.Count {
				break
			}
			if inWindow(cur) && !isExcluded(cur) {
				out = append(out, cur)
			}
		}
	case "WEEKLY":
		targetDays := rule.ByDay
		if len(targetDays) == 0 {
			targetDays = []time.Weekday{dtStart.Weekday()}
		}
		daySet := make(map[time.Weekday]bool, len(targetDays))
		for _, wd := range targetDays {
			daySet[wd] = true
		}

		weekStart := startOfWeek(dtStart, rule.Wkst)
		for !weekStart.After(hardStop) {
			for offset := 0; offset < 7; offset++ {
				day := weekStart.AddDate(0, 0, offset)
				if !daySet[day.Weekday()] {
					continue
				}
				occ := time.Date(day.Year(), day.Month(), day.Day(), dtStart.Hour(), dtStart.Minute(), dtStart.Second(), 0, config.MoscowLoc)
				if occ.Before(dtStart) {
					continue
				}
				if occ.After(hardStop) {
					return out
				}
				generated++
				if rule.Count > 0 && generated > rule.Count {
					return out
				}
				if inWindow(occ) && !isExcluded(occ) {
					out = append(out, occ)
				}
			}
			weekStart = weekStart.AddDate(0, 0, 7*rule.Interval)
		}
	default:
		if inWindow(dtStart) && !isExcluded(dtStart) {
			out = append(out, dtStart)
		}
	}

	return out
}

func startOfWeek(t time.Time, wkst time.Weekday) time.Time {
	offset := (int(t.Weekday()) - int(wkst) + 7) % 7
	d := t.AddDate(0, 0, -offset)
	return time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, t.Location())
}

func buildLessonItem(ev rawVEvent, startAt, endAt time.Time, versionType string, fallbackGroup string) domain.LessonItem {
	lType, fullType := normalizeLessonType(ev.MetaLessonType, ev.MetaFullType, ev.Categories, ev.Summary)
	subject := strings.TrimSpace(ev.MetaDiscipline)
	if subject == "" {
		subject = cleanSubjectFromSummary(ev.Summary)
	}

	groupName := strings.Join(ev.MetaGroups, ", ")
	if groupName == "" {
		groupName = fallbackGroup
	}

	teacher := strings.Join(ev.MetaTeachers, ", ")
	if teacher == "" {
		if m := teacherDescRegex.FindStringSubmatch(ev.Description); len(m) > 1 {
			teacher = strings.TrimSpace(m[1])
		}
	}

	room, campusID := extractRoomAndCampus(ev.MetaAuditoriums, ev.Location)

	subGroups := append([]int(nil), ev.MetaSubGroups...)
	if len(subGroups) == 0 {
		for _, m := range subGroupRegex.FindAllStringSubmatch(ev.Summary, -1) {
			if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
				subGroups = append(subGroups, n)
			}
		}
	}
	subGroup := 0
	if len(subGroups) == 1 {
		subGroup = subGroups[0]
	}

	dateISO := startAt.Format("2006-01-02")
	pairNum := BellPairNumber(startAt)

	id := ev.UID
	if id == "" {
		id = fmt.Sprintf("%s-%d", dateISO, pairNum)
	} else {
		id = fmt.Sprintf("%s_%s_%d", id, dateISO, pairNum)
	}

	return domain.LessonItem{
		ID:                  id,
		DateISO:             dateISO,
		PairNumber:          pairNum,
		Type:                lType,
		FullType:            fullType,
		Attendance:          "none",
		TimeStart:           startAt.Format("15:04"),
		TimeEnd:             endAt.Format("15:04"),
		StartAt:             startAt,
		EndAt:               endAt,
		Subject:             subject,
		GroupName:           groupName,
		CampusID:            campusID,
		Room:                room,
		Teacher:             teacher,
		SubGroup:            subGroup,
		SubGroups:           subGroups,
		ScheduleVersionID:   ev.ScheduleVersionID,
		ScheduleVersionType: versionType,
		SdoURL:              InferSdoCourseURL(subject),
	}
}

// BellPairNumber maps MIREA class start time in Moscow time to pair number 1..7.
func BellPairNumber(start time.Time) int {
	t := start.In(config.MoscowLoc)
	hm := t.Hour()*60 + t.Minute()
	switch {
	case hm == 9*60:
		return 1
	case hm == 10*60+40:
		return 2
	case hm == 12*60+40:
		return 3
	case hm == 14*60+20:
		return 4
	case hm == 16*60+20:
		return 5
	case hm == 18*60:
		return 6
	case hm == 19*60+40:
		return 7
	case hm < 10*60+15:
		return 1
	case hm < 12*60+15:
		return 2
	case hm < 14*60+10:
		return 3
	case hm < 16*60:
		return 4
	case hm < 17*60+55:
		return 5
	case hm < 19*60+35:
		return 6
	default:
		return 7
	}
}

// BellSlotTimes returns canonical start/end HH:MM strings for MIREA pairs 1..7.
func BellSlotTimes(pair int) (string, string) {
	switch pair {
	case 1:
		return "09:00", "10:30"
	case 2:
		return "10:40", "12:10"
	case 3:
		return "12:40", "14:10"
	case 4:
		return "14:20", "15:50"
	case 5:
		return "16:20", "17:50"
	case 6:
		return "18:00", "19:30"
	case 7:
		return "19:40", "21:10"
	default:
		return "", ""
	}
}

func normalizeLessonType(metaType, metaFull string, categories []string, summary string) (domain.LessonType, string) {
	candidates := []string{metaType}
	candidates = append(candidates, categories...)
	if m := summaryPrefixRegex.FindStringSubmatch(strings.TrimSpace(summary)); len(m) > 1 {
		candidates = append(candidates, m[1])
	}

	var code string
	for _, c := range candidates {
		u := strings.ToUpper(strings.TrimSpace(c))
		if u != "" {
			code = u
			break
		}
	}

	var lt domain.LessonType
	var defaultFull string
	switch {
	case code == "ЛАБ" || code == "ЛР" || strings.Contains(code, "ЛАБ"):
		lt = domain.LessonTypeLAB
		defaultFull = "Лабораторные занятия"
	case code == "ПР" || code == "ПЗ" || code == "П" || strings.Contains(code, "ПРАКТ"):
		lt = domain.LessonTypePR
		defaultFull = "Практические занятия"
	case code == "ЛК" || code == "Л" || strings.Contains(code, "ЛЕК"):
		lt = domain.LessonTypeLK
		defaultFull = "Лекция"
	case code == "ЗАЧ" || code == "ЭКЗ" || strings.Contains(code, "ЗАЧ") || strings.Contains(code, "ЭКЗ"):
		lt = domain.LessonTypeZAC
		defaultFull = "Зачёт / Экзамен"
	case code == "ДОП" || code == "СР" || code == "КОНС":
		lt = domain.LessonTypeDOP
		defaultFull = "Дополнительное занятие"
	default:
		lt = domain.LessonTypePR
		defaultFull = "Занятие"
	}

	if strings.TrimSpace(metaFull) != "" {
		return lt, strings.TrimSpace(metaFull)
	}
	return lt, defaultFull
}

func cleanSubjectFromSummary(summary string) string {
	s := strings.TrimSpace(summary)
	s = summaryPrefixRegex.ReplaceAllString(s, "")
	s = subGroupRegex.ReplaceAllString(s, "")
	return strings.TrimSpace(s)
}

func extractRoomAndCampus(auds []auditoriumMeta, location string) (string, string) {
	if len(auds) > 0 {
		var rooms []string
		campus := ""
		for _, a := range auds {
			num := strings.TrimSpace(a.Number)
			if num == "" {
				num = strings.TrimSpace(a.Title)
			}
			if num != "" {
				rooms = append(rooms, num)
			}
			if campus == "" && a.Campus != "" {
				campus = normalizeCampusID(a.Campus)
			}
		}
		if len(rooms) > 0 {
			if campus == "" {
				campus = "v78"
			}
			return strings.Join(rooms, ", "), campus
		}
	}

	loc := strings.TrimSpace(location)
	if loc == "" {
		return "", "v78"
	}
	if m := roomCampusRegex.FindStringSubmatch(loc); len(m) == 3 {
		return strings.TrimSpace(m[1]), normalizeCampusID(m[2])
	}
	return loc, "v78"
}

func normalizeCampusID(campus string) string {
	c := strings.ToLower(strings.TrimSpace(campus))
	switch c {
	case "в-78", "v-78", "v78":
		return "v78"
	case "сг-22", "sg-22", "sg22":
		return "sg22"
	case "с-20", "s-20", "s20":
		return "s20"
	case "в-86", "v-86", "v86":
		return "v86"
	case "мп-1", "mp-1", "mp1":
		return "mp1"
	case "а-20", "a-20", "a20":
		return "a20"
	default:
		r := strings.NewReplacer("-", "", " ", "")
		return r.Replace(c)
	}
}

// InferSdoCourseURL resolves known MIREA discipline names to canonical online-edu course URLs.
func InferSdoCourseURL(subject string) string {
	low := strings.ToLower(subject)
	switch {
	case strings.Contains(low, "фреймворк"):
		return "https://online-edu.mirea.ru/course/view.php?id=18739"
	case strings.Contains(low, "девопс") || strings.Contains(low, "devops"):
		return "https://online-edu.mirea.ru/course/view.php?id=18590"
	case strings.Contains(low, "машинного обучения") || strings.Contains(low, "ml"):
		return "https://online-edu.mirea.ru/course/view.php?id=18555"
	case strings.Contains(low, "корпоративных систем"):
		return "https://online-edu.mirea.ru/course/view.php?id=18688"
	case strings.Contains(low, "электронных приборов"):
		return "https://online-edu.mirea.ru/course/view.php?id=18691"
	case strings.Contains(low, "создание программного обеспечения"):
		return "https://online-edu.mirea.ru/course/view.php?id=18962"
	case strings.Contains(low, "математика для программирования"):
		return "https://online-edu.mirea.ru/course/view.php?id=18622"
	case strings.Contains(low, "трехмерное") || strings.Contains(low, "трёхмерное"):
		return "https://online-edu.mirea.ru/course/view.php?id=18747"
	case strings.Contains(low, "компьютерный дизайн"):
		return "https://online-edu.mirea.ru/course/view.php?id=18844"
	case strings.Contains(low, "безопасность жизнедеятельности"):
		return "https://online-edu.mirea.ru/course/view.php?id=18561"
	default:
		return "https://online-edu.mirea.ru/my/"
	}
}
