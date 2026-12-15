package sdo

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"golang.org/x/net/html"

	"pulse-backend/internal/domain"
)

const (
	maxMaterialRunes       = 80000
	maxCourseModuleFetches = 40
	maxBookChapters        = 30
	maxFolderFiles         = 25
)

type Material struct {
	ModID       string `json:"modId,omitempty"`
	Kind        string `json:"kind,omitempty"`
	Title       string `json:"title"`
	Topic       string `json:"topic"`
	CourseName  string `json:"courseName,omitempty"`
	URL         string `json:"url"`
	Text        string `json:"text"`
	ContentHash string `json:"contentHash,omitempty"`
}

type bookChapter struct {
	ChapterID string
	Title     string
	URL       string
}

var (
	modulePath    = regexp.MustCompile(`^/mod/(assign|page|book|lesson|resource|folder)/view\.php\?id=([0-9]+)(&.*|#.*)?$`)
	bookChapterRe = regexp.MustCompile(`(?:^|[?&])chapterid=([0-9]+)`)
	moduleIDRe    = regexp.MustCompile(`^module-([0-9]+)$`)
)

func hashMaterialText(s string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(s)))
	return hex.EncodeToString(sum[:16])
}

func isHiddenHelperNode(n *html.Node) bool {
	if n == nil || n.Type != html.ElementNode {
		return false
	}
	if attrVal(n, "aria-hidden") == "true" {
		return true
	}
	return hasClass(n, "accesshide") || hasClass(n, "sr-only") || hasClass(n, "visually-hidden")
}

func cleanLinkTitle(root *html.Node) string {
	if root == nil {
		return ""
	}
	var sb strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n == nil {
			return
		}
		if n.Type == html.TextNode {
			sb.WriteString(n.Data)
			return
		}
		if n.Type == html.ElementNode {
			if n.Data == "script" || n.Data == "style" || n.Data == "noscript" || n.Data == "svg" || isHiddenHelperNode(n) || isPrivateStudentNode(n) {
				return
			}
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			walk(ch)
			sb.WriteByte(' ')
		}
	}
	walk(root)
	return strings.Join(strings.Fields(sb.String()), " ")
}

func extractCleanInstanceName(root *html.Node) string {
	if inst := findFirstByClassRaw(root, "instancename"); inst != nil {
		if txt := cleanLinkTitle(inst); txt != "" {
			return txt
		}
	}
	return ""
}

func extractCourseName(doc *html.Node) string {
	if hdr := findFirstByClassRaw(doc, "page-header-headings"); hdr != nil {
		if h1 := findFirstByTagRaw(hdr, "h1"); h1 != nil {
			if txt := cleanLinkTitle(h1); txt != "" {
				return txt
			}
		}
		if txt := cleanLinkTitle(hdr); txt != "" {
			return txt
		}
	}
	if h1 := findFirstByTagRaw(doc, "h1"); h1 != nil {
		if txt := cleanLinkTitle(h1); txt != "" {
			return txt
		}
	}
	title := findTextByTag(doc, "title")
	if title != "" {
		for _, prefix := range []string{"Курс: ", "Course: "} {
			if strings.HasPrefix(title, prefix) {
				title = strings.TrimSpace(strings.TrimPrefix(title, prefix))
				break
			}
		}
		if cut, _, ok := strings.Cut(title, " | "); ok && strings.TrimSpace(cut) != "" {
			title = strings.TrimSpace(cut)
		}
	}
	return strings.TrimSpace(title)
}

func findFirstByClassRaw(root *html.Node, cls string) *html.Node {
	var found *html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if found != nil || n == nil || isPrivateStudentNode(n) {
			return
		}
		if n.Type == html.ElementNode && hasClass(n, cls) {
			found = n
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	return found
}

func findFirstByTagRaw(root *html.Node, tag string) *html.Node {
	var found *html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if found != nil || n == nil || isPrivateStudentNode(n) {
			return
		}
		if n.Type == html.ElementNode && n.Data == tag {
			found = n
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	return found
}

func findModuleAnchor(root *html.Node, baseURL *url.URL) (*html.Node, []string) {
	var foundNode *html.Node
	var foundMatch []string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if foundNode != nil || n == nil || isPrivateStudentNode(n) {
			return
		}
		if n.Type == html.ElementNode && n.Data == "a" {
			href := strings.TrimSpace(attrVal(n, "href"))
			if href != "" {
				if u, ok := resolveSameOriginURL(baseURL, href); ok {
					if m := modulePath.FindStringSubmatch(u.RequestURI()); m != nil {
						foundNode = n
						foundMatch = m
						return
					}
				}
			}
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			walk(ch)
		}
	}
	walk(root)
	return foundNode, foundMatch
}

func findInlineFolderRoots(activity *html.Node) []*html.Node {
	var roots []*html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n == nil || isPrivateStudentNode(n) {
			return
		}
		if n.Type == html.ElementNode && n != activity {
			if hasClass(n, "foldertree") || hasClass(n, "folder") {
				roots = append(roots, n)
				return
			}
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			walk(ch)
		}
	}
	walk(activity)
	if len(roots) == 0 && (hasClass(activity, "folder") || hasClass(activity, "modtype_folder")) {
		roots = append(roots, activity)
	}
	return roots
}

func extractActivityIntroText(activity *html.Node) string {
	var target *html.Node
	if n := findByID(activity, "intro"); n != nil && !isPrivateStudentNode(n) {
		target = n
	}
	if target == nil {
		for _, cls := range []string{"activity-description", "intro", "contentafterlink", "activity-altcontent"} {
			if n := findFirstByClassRaw(activity, cls); n != nil {
				target = n
				break
			}
		}
	}
	if target == nil {
		return ""
	}
	return strings.Join(studyNodeTextLines(target), "\n")
}

func parseCourseMaterials(body, base string) (string, []Material) {
	doc, err := html.Parse(strings.NewReader(body))
	if err != nil {
		return "", nil
	}
	baseClean := strings.TrimRight(strings.TrimSpace(base), "/")
	baseURL, err := url.Parse(baseClean + "/")
	if err != nil {
		return "", nil
	}
	courseName := extractCourseName(doc)

	seenMod := map[string]bool{}
	seenInlineURL := map[string]bool{}
	items := []Material{}
	inlineGroupSeq := 0

	var visit func(*html.Node, string)
	visit = func(n *html.Node, topic string) {
		if n.Type == html.ElementNode {
			if hasClass(n, "hidden") || hasClass(n, "dimmed") || attrVal(n, "aria-hidden") == "true" || isPrivateStudentNode(n) {
				return
			}
			if hasClass(n, "section") {
				if secName := extractSectionName(n); secName != "" {
					topic = secName
				}
			}
			if hasClass(n, "activity") {
				link, match := findModuleAnchor(n, baseURL)

				// Support Moodle FOLDER_DISPLAY_INLINE where files are rendered directly
				// inside .foldertree / .folder on the course page.
				if folderRoots := findInlineFolderRoots(n); len(folderRoots) > 0 {
					inlineFiles := extractMediaLinksFromNodes(folderRoots, baseURL, maxFolderFiles, false)
					if len(inlineFiles) > 0 {
						folderModID := ""
						if match != nil && match[1] == "folder" {
							folderModID = "folder-" + match[2]
							seenMod[match[2]] = true
						} else if idMatch := moduleIDRe.FindStringSubmatch(attrVal(n, "id")); idMatch != nil {
							folderModID = "folder-" + idMatch[1]
						} else {
							inlineGroupSeq++
							folderModID = fmt.Sprintf("folder-inline-%d", inlineGroupSeq)
						}
						folderTitle := extractCleanInstanceName(n)
						if folderTitle == "" && link != nil {
							folderTitle = cleanLinkTitle(link)
						}
						if folderTitle == "" {
							folderTitle = findTextByClass(n, "activityname")
						}
						for idx, f := range inlineFiles {
							if seenInlineURL[f.URL] {
								continue
							}
							seenInlineURL[f.URL] = true
							fileTitle := f.Title
							if fileTitle == "" {
								fileTitle = folderTitle
							}
							if fileTitle == "" {
								fileTitle = fmt.Sprintf("Файл %d", idx+1)
							}
							fileTopic := topic
							if fileTopic == "" {
								fileTopic = folderTitle
							}
							if fileTopic == "" {
								fileTopic = fileTitle
							}
							items = append(items, Material{
								ModID:      fmt.Sprintf("%s-%d", folderModID, idx+1),
								Kind:       mediaKindFromPath(f.URL, "folder"),
								Title:      fileTitle,
								Topic:      fileTopic,
								CourseName: courseName,
								URL:        f.URL,
							})
						}
						return
					}
				}

				if link == nil || match == nil || seenMod[match[2]] {
					return
				}
				seenMod[match[2]] = true
				title := extractCleanInstanceName(link)
				if title == "" {
					title = cleanLinkTitle(link)
				}
				if title == "" {
					return
				}
				itemTopic := topic
				if itemTopic == "" {
					itemTopic = title
				}
				intro := extractActivityIntroText(n)
				kind := match[1]
				modID := kind + "-" + match[2]
				items = append(items, Material{
					ModID:      modID,
					Kind:       kind,
					Title:      title,
					Topic:      itemTopic,
					CourseName: courseName,
					URL:        baseClean + "/mod/" + kind + "/view.php?id=" + match[2],
					Text:       intro,
				})
				return
			}
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			visit(ch, topic)
		}
	}
	visit(doc, "")
	return courseName, items
}

func courseMaterials(body, base string) []Material {
	_, items := parseCourseMaterials(body, base)
	return items
}

func isActiveTOCAnchor(a *html.Node) bool {
	if a == nil {
		return false
	}
	check := func(n *html.Node) bool {
		if n == nil || n.Type != html.ElementNode {
			return false
		}
		ariaCur := strings.ToLower(strings.TrimSpace(attrVal(n, "aria-current")))
		if ariaCur == "page" || ariaCur == "true" {
			return true
		}
		return hasClass(n, "active") || hasClass(n, "current") || hasClass(n, "selected")
	}
	if check(a) {
		return true
	}
	if a.Parent != nil && a.Parent.Type == html.ElementNode && (a.Parent.Data == "li" || a.Parent.Data == "strong") {
		if a.Parent.Data == "strong" || check(a.Parent) {
			return true
		}
	}
	return false
}

func extractChapterIDFromURL(u *url.URL) string {
	if u == nil {
		return ""
	}
	if id := strings.TrimSpace(u.Query().Get("chapterid")); id != "" {
		return id
	}
	if m := bookChapterRe.FindStringSubmatch(u.RawQuery); m != nil {
		return m[1]
	}
	return ""
}

func extractBookChapters(doc *html.Node, base, currentURL string) (string, []bookChapter) {
	toc := findFirstByClassRaw(doc, "book_toc")
	if toc == nil {
		toc = findFirstByClassRaw(doc, "block_book_toc")
	}

	baseURL, err := url.Parse(strings.TrimRight(base, "/") + "/")
	if err != nil {
		return "", nil
	}
	curParsed, err := baseURL.Parse(currentURL)
	if err != nil {
		curParsed = baseURL
	}
	currentChapterID := extractChapterIDFromURL(curParsed)

	// Determine the title of the currently open chapter (usually chapter 1).
	firstTitle := ""
	if toc != nil {
		if strong := findFirstByTagRaw(toc, "strong"); strong != nil {
			firstTitle = cleanLinkTitle(strong)
		}
	}
	if firstTitle == "" {
		if content := findFirstByClassRaw(doc, "book_content"); content != nil {
			for _, tag := range []string{"h3", "h2", "h4", "h1"} {
				if h := findFirstByTagRaw(content, tag); h != nil {
					if txt := cleanLinkTitle(h); txt != "" {
						firstTitle = txt
						break
					}
				}
			}
		}
	}
	if toc == nil {
		return firstTitle, nil
	}

	seenChapterID := map[string]bool{}
	if currentChapterID != "" {
		seenChapterID[currentChapterID] = true
	}

	var chapters []bookChapter
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if len(chapters) >= maxBookChapters || n == nil || isPrivateStudentNode(n) {
			return
		}
		if n.Type == html.ElementNode && n.Data == "a" {
			href := strings.TrimSpace(attrVal(n, "href"))
			if href != "" {
				if u, ok := resolveSameOriginURL(curParsed, href); ok && strings.EqualFold(u.Host, baseURL.Host) {
					chID := extractChapterIDFromURL(u)
					if chID != "" {
						title := cleanLinkTitle(n)
						if title == "" {
							title = strings.TrimSpace(attrVal(n, "title"))
						}
						if isActiveTOCAnchor(n) {
							seenChapterID[chID] = true
							if firstTitle == "" && title != "" {
								firstTitle = title
							}
							return
						}
						if currentChapterID == "" && firstTitle != "" && title != "" && strings.EqualFold(title, firstTitle) {
							seenChapterID[chID] = true
							return
						}
						if !seenChapterID[chID] {
							seenChapterID[chID] = true
							chapters = append(chapters, bookChapter{
								ChapterID: chID,
								Title:     title,
								URL:       u.String(),
							})
						}
					}
				}
			}
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			walk(ch)
		}
	}
	walk(toc)
	return firstTitle, chapters
}

func isAssignMethodicalNode(n *html.Node) bool {
	if n == nil || n.Type != html.ElementNode {
		return false
	}
	if attrVal(n, "id") == "intro" {
		return true
	}
	for _, cls := range []string{
		"activity-description",
		"intro",
		"activity-attachments",
		"activity-header",
		"introattachment",
		"activityattachment",
	} {
		if hasClass(n, cls) {
			return true
		}
	}
	return false
}

func extractAssignMethodicalNodes(doc *html.Node) []*html.Node {
	var nodes []*html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n == nil || isPrivateStudentNode(n) {
			return
		}
		if isAssignMethodicalNode(n) {
			nodes = append(nodes, n)
			return
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			walk(ch)
		}
	}
	walk(doc)
	return nodes
}

func hasSignificantIndent(line string) bool {
	spaces := 0
	for _, r := range line {
		if r == '\t' {
			return true
		}
		if r == ' ' {
			spaces++
			if spaces >= 2 {
				return true
			}
			continue
		}
		break
	}
	return false
}

func nodeContainsNewline(n *html.Node) bool {
	if n == nil {
		return false
	}
	if n.Type == html.TextNode && strings.ContainsAny(n.Data, "\n\r") {
		return true
	}
	for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
		if nodeContainsNewline(ch) {
			return true
		}
	}
	return false
}

func extractHTMLTableRowCells(tr *html.Node) []string {
	var cells []string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n == nil || isPrivateStudentNode(n) || isHiddenHelperNode(n) {
			return
		}
		if n.Type == html.ElementNode {
			if n.Data == "table" && n != tr {
				return
			}
			if n.Data == "td" || n.Data == "th" {
				cellLines := studyNodeTextLines(n)
				cellText := strings.Join(strings.Fields(strings.Join(cellLines, " ")), " ")
				cells = append(cells, cellText)
				return
			}
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			walk(ch)
		}
	}
	walk(tr)
	return cells
}

func studyNodeTextLines(root *html.Node) []string {
	if root == nil {
		return nil
	}
	var sb strings.Builder

	var walk func(*html.Node, bool)
	walk = func(n *html.Node, inPre bool) {
		if n == nil {
			return
		}
		if n.Type == html.TextNode {
			if inPre {
				sb.WriteString(n.Data)
			} else {
				// Collapse HTML source-formatting newlines inside inline text runs to spaces.
				txt := strings.ReplaceAll(n.Data, "\r\n", " ")
				txt = strings.ReplaceAll(txt, "\r", " ")
				txt = strings.ReplaceAll(txt, "\n", " ")
				txt = strings.ReplaceAll(txt, "\t", " ")
				sb.WriteString(txt)
			}
			return
		}
		if n.Type == html.ElementNode {
			if n.Data == "script" || n.Data == "style" || n.Data == "noscript" || n.Data == "template" || n.Data == "svg" ||
				isPrivateStudentNode(n) || isHiddenHelperNode(n) {
				return
			}
			switch n.Data {
			case "br":
				sb.WriteByte('\n')
				return
			case "pre":
				sb.WriteByte('\n')
				for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
					walk(ch, true)
				}
				sb.WriteByte('\n')
				return
			case "code":
				if inPre {
					for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
						walk(ch, true)
					}
					return
				}
				if nodeContainsNewline(n) {
					sb.WriteByte('\n')
					for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
						walk(ch, true)
					}
					sb.WriteByte('\n')
					return
				}
				for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
					walk(ch, false)
				}
				return
			case "tr":
				cells := extractHTMLTableRowCells(n)
				if rowLine := formatTableCells(cells); rowLine != "" {
					sb.WriteByte('\n')
					sb.WriteString(rowLine)
					sb.WriteByte('\n')
				}
				return
			case "li":
				var liInline strings.Builder
				firstLine := true
				flushInline := func() {
					txt := strings.Join(strings.Fields(liInline.String()), " ")
					liInline.Reset()
					if txt == "" {
						return
					}
					sb.WriteByte('\n')
					if firstLine && !strings.HasPrefix(txt, "- ") && !strings.HasPrefix(txt, "• ") {
						sb.WriteString("- ")
					}
					sb.WriteString(txt)
					sb.WriteByte('\n')
					firstLine = false
				}
				var appendInline func(*html.Node)
				appendInline = func(in *html.Node) {
					if in == nil {
						return
					}
					if in.Type == html.TextNode {
						txt := strings.ReplaceAll(in.Data, "\r\n", " ")
						txt = strings.ReplaceAll(txt, "\r", " ")
						txt = strings.ReplaceAll(txt, "\n", " ")
						txt = strings.ReplaceAll(txt, "\t", " ")
						liInline.WriteString(txt)
						return
					}
					if in.Type == html.ElementNode {
						if in.Data == "script" || in.Data == "style" || in.Data == "noscript" || in.Data == "template" || in.Data == "svg" ||
							isPrivateStudentNode(in) || isHiddenHelperNode(in) {
							return
						}
						if in.Data == "br" {
							flushInline()
							return
						}
					}
					for c := in.FirstChild; c != nil; c = c.NextSibling {
						appendInline(c)
					}
				}
				isBlockChild := func(c *html.Node) bool {
					if c == nil || c.Type != html.ElementNode {
						return false
					}
					switch c.Data {
					case "ul", "ol", "p", "div", "pre", "table", "blockquote", "section", "article", "h1", "h2", "h3", "h4", "h5", "h6":
						return true
					case "code":
						return nodeContainsNewline(c)
					default:
						return false
					}
				}
				for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
					if ch.Type == html.ElementNode && (ch.Data == "ul" || ch.Data == "ol") {
						flushInline()
						walk(ch, false)
						continue
					}
					if isBlockChild(ch) {
						flushInline()
						subLines := studyNodeTextLines(ch)
						for _, sl := range subLines {
							if strings.TrimSpace(sl) == "" {
								continue
							}
							sb.WriteByte('\n')
							if firstLine && ch.Data != "pre" && ch.Data != "code" && !strings.HasPrefix(sl, "- ") && !strings.HasPrefix(sl, "• ") {
								sb.WriteString("- ")
							}
							sb.WriteString(sl)
							sb.WriteByte('\n')
							firstLine = false
						}
						continue
					}
					appendInline(ch)
				}
				flushInline()
				return
			case "h1", "h2", "h3", "h4", "h5", "h6", "p", "div", "section", "article", "blockquote", "dd", "dt", "header", "footer", "aside", "hr", "ul", "ol", "table":
				sb.WriteByte('\n')
				for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
					walk(ch, inPre)
				}
				sb.WriteByte('\n')
				return
			}
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			walk(ch, inPre)
		}
	}
	walk(root, false)

	rawText := strings.ReplaceAll(sb.String(), "\r\n", "\n")
	rawText = strings.ReplaceAll(rawText, "\r", "\n")
	var lines []string
	for _, raw := range strings.Split(rawText, "\n") {
		if strings.TrimSpace(raw) == "" {
			continue
		}
		if hasSignificantIndent(raw) {
			lines = append(lines, strings.TrimRight(raw, " \t"))
		} else {
			lines = append(lines, strings.Join(strings.Fields(raw), " "))
		}
	}
	return lines
}

func isAncestorOrSame(a, b *html.Node) bool {
	for cur := b; cur != nil; cur = cur.Parent {
		if cur == a {
			return true
		}
	}
	return false
}

func appendUniqueContentNode(nodes []*html.Node, candidate *html.Node) []*html.Node {
	if candidate == nil || isPrivateStudentNode(candidate) {
		return nodes
	}
	for _, existing := range nodes {
		if isAncestorOrSame(existing, candidate) || isAncestorOrSame(candidate, existing) {
			return nodes
		}
	}
	return append(nodes, candidate)
}

func extractNodeContentText(doc *html.Node, rawURL string) string {
	if doc == nil {
		return ""
	}
	lowURL := strings.ToLower(rawURL)

	// Strict methodical-only extraction for mod_assign (never leaks student submissions/feedback).
	if strings.Contains(lowURL, "/assign/") {
		var parts []string
		seen := map[string]bool{}
		for _, node := range extractAssignMethodicalNodes(doc) {
			lines := studyNodeTextLines(node)
			if len(lines) == 0 {
				continue
			}
			txt := strings.Join(lines, "\n")
			if txt != "" && !seen[txt] {
				seen[txt] = true
				parts = append(parts, txt)
			}
		}
		return strings.Join(parts, "\n\n")
	}

	var targets []*html.Node
	if n := findByID(doc, "intro"); n != nil {
		targets = appendUniqueContentNode(targets, n)
	} else {
		for _, cls := range []string{"activity-description", "intro"} {
			if n := findFirstByClassRaw(doc, cls); n != nil {
				targets = appendUniqueContentNode(targets, n)
				break
			}
		}
	}
	for _, cls := range []string{"book_content", "page-content", "lesson-content"} {
		if node := findFirstByClassRaw(doc, cls); node != nil {
			targets = appendUniqueContentNode(targets, node)
		}
	}
	if strings.Contains(lowURL, "/page/") {
		if main := findByID(doc, "region-main"); main != nil {
			if node := findFirstByClassRaw(main, "no-overflow"); node != nil {
				targets = appendUniqueContentNode(targets, node)
			}
		}
	}

	var parts []string
	seen := map[string]bool{}
	for _, target := range targets {
		lines := studyNodeTextLines(target)
		if len(lines) == 0 {
			continue
		}
		txt := strings.Join(lines, "\n")
		if txt != "" && !seen[txt] {
			seen[txt] = true
			parts = append(parts, txt)
		}
	}
	return strings.Join(parts, "\n\n")
}

func normalizePreservingLines(raw string) string {
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	raw = strings.ReplaceAll(raw, "\r", "\n")
	lines := strings.Split(raw, "\n")
	var clean []string
	blankRun := 0
	for _, line := range lines {
		if strings.TrimSpace(line) == "" {
			blankRun++
			if blankRun == 1 && len(clean) > 0 {
				clean = append(clean, "")
			}
			continue
		}
		blankRun = 0
		if hasSignificantIndent(line) {
			clean = append(clean, strings.TrimRight(line, " \t"))
		} else {
			clean = append(clean, strings.Join(strings.Fields(line), " "))
		}
	}
	for len(clean) > 0 && clean[len(clean)-1] == "" {
		clean = clean[:len(clean)-1]
	}
	return strings.Join(clean, "\n")
}

func finalizeMaterial(m Material) Material {
	normalized := normalizePreservingLines(m.Text)
	txt := []rune(normalized)
	if len(txt) > maxMaterialRunes {
		txt = txt[:maxMaterialRunes]
	}
	m.Text = string(txt)
	m.ContentHash = hashMaterialText(m.Title + "\n" + m.Topic + "\n" + m.Text)
	return m
}

func joinNonEmpty(parts ...string) string {
	var out []string
	for _, p := range parts {
		if strings.TrimSpace(p) != "" {
			out = append(out, p)
		}
	}
	return strings.Join(out, "\n\n")
}

func normalizeForDedup(s string) string {
	return strings.ToLower(strings.Join(strings.Fields(s), " "))
}

func withRedirectParam(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return rawURL
	}
	q := u.Query()
	if q.Get("redirect") == "" {
		q.Set("redirect", "1")
		u.RawQuery = q.Encode()
	}
	return u.String()
}

func (c *Collector) studyHTTPClient() *http.Client {
	var cl http.Client
	if c.httpClient != nil {
		cl = *c.httpClient
	}
	cl.Timeout = 0
	if cl.CheckRedirect == nil {
		cl.CheckRedirect = func(req *http.Request, via []*http.Request) error {
			if isLoginRedirect(req.URL) || len(via) >= 10 {
				return http.ErrUseLastResponse
			}
			return nil
		}
	}
	return &cl
}

func (c *Collector) fetchStudyHTML(ctx context.Context, rawURL, moodleSession string) (string, error) {
	reqCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Cookie", "MoodleSession="+moodleSession)
	if c.userAgent != "" {
		req.Header.Set("User-Agent", c.userAgent)
	}
	req.Header.Set("Accept", "text/html,application/xhtml+xml")

	resp, err := c.studyHTTPClient().Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		if loc, locErr := resp.Location(); locErr == nil && isLoginRedirect(loc) {
			return "", fmt.Errorf("sdo session expired (redirect to %s%s): %w", loc.Host, loc.Path, domain.ErrSessionExpired)
		}
		return "", fmt.Errorf("sdo fetch %s HTTP %d", rawURL, resp.StatusCode)
	}
	if resp.StatusCode == http.StatusUnauthorized {
		return "", fmt.Errorf("sdo fetch %s HTTP 401: %w", rawURL, domain.ErrSessionExpired)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		snippetBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		if hasLoginOrSSOBody(string(snippetBytes)) {
			return "", fmt.Errorf("sdo session expired (HTTP %d login page): %w", resp.StatusCode, domain.ErrSessionExpired)
		}
		return "", fmt.Errorf("sdo fetch %s HTTP %d", rawURL, resp.StatusCode)
	}
	if resp.Request != nil && isLoginRedirect(resp.Request.URL) {
		return "", fmt.Errorf("sdo session expired (url %s%s): %w", resp.Request.URL.Host, resp.Request.URL.Path, domain.ErrSessionExpired)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", err
	}
	body := string(b)
	if hasLoginOrSSOBody(body) {
		return "", fmt.Errorf("sdo session expired (login page): %w", domain.ErrSessionExpired)
	}
	return body, nil
}

func inlineFolderGroupKey(modID string) string {
	if idx := strings.LastIndex(modID, "-"); idx > 0 {
		return modID[:idx]
	}
	return modID
}

// StudyCourse collects study materials and the course title for a Moodle course.
func (c *Collector) StudyCourse(ctx context.Context, session string, id int64) (string, []Material, error) {
	ctx, cancel := context.WithTimeout(ctx, 48*time.Second)
	defer cancel()

	body, err := c.fetchStudyHTML(ctx, fmt.Sprintf("%s/course/view.php?id=%d", strings.TrimRight(c.sdoBase, "/"), id), session)
	if err != nil {
		return "", nil, err
	}
	courseName, rawItems := parseCourseMaterials(body, c.sdoBase)
	baseURL, _ := url.Parse(strings.TrimRight(c.sdoBase, "/") + "/")

	result := make([]Material, 0, len(rawItems))
	modFetches := 0
	seenInlineGroups := map[string]bool{}

	for _, m := range rawItems {
		if ctx.Err() != nil {
			result = append(result, finalizeMaterial(m))
			continue
		}

		// Direct /pluginfile.php/ file from FOLDER_DISPLAY_INLINE
		if strings.Contains(strings.ToLower(m.URL), "/pluginfile.php/") {
			grp := inlineFolderGroupKey(m.ModID)
			canFetch := seenInlineGroups[grp] || modFetches < maxCourseModuleFetches
			if canFetch {
				if !seenInlineGroups[grp] {
					seenInlineGroups[grp] = true
					modFetches++
				}
				extra, err := c.attachment(ctx, session, m.URL, 0)
				if errors.Is(err, domain.ErrSessionExpired) {
					return "", nil, err
				}
				if extra != "" {
					m.Text = joinNonEmpty(m.Text, extra)
				}
			}
			result = append(result, finalizeMaterial(m))
			continue
		}

		if modFetches >= maxCourseModuleFetches {
			result = append(result, finalizeMaterial(m))
			continue
		}

		// mod_resource: request with &redirect=1
		if strings.Contains(m.URL, "/resource/") {
			modFetches++
			extra, err := c.attachment(ctx, session, withRedirectParam(m.URL), 0)
			if errors.Is(err, domain.ErrSessionExpired) {
				return "", nil, err
			}
			if extra != "" {
				m.Text = joinNonEmpty(m.Text, extra)
			}
			result = append(result, finalizeMaterial(m))
			continue
		}

		// mod_folder: expand EACH file inside the folder into a separate Material
		if strings.Contains(m.URL, "/folder/") {
			modFetches++
			folderHTML, err := c.fetchStudyHTML(ctx, m.URL, session)
			if errors.Is(err, domain.ErrSessionExpired) {
				return "", nil, err
			}
			expanded := false
			if err == nil {
				if doc, parseErr := html.Parse(strings.NewReader(folderHTML)); parseErr == nil {
					files := extractMediaLinksFromNodes([]*html.Node{doc}, baseURL, maxFolderFiles, false)
					if len(files) > 0 {
						expanded = true
						for idx, f := range files {
							if ctx.Err() != nil {
								break
							}
							fileText, attErr := c.attachment(ctx, session, f.URL, 0)
							if errors.Is(attErr, domain.ErrSessionExpired) {
								return "", nil, attErr
							}
							title := f.Title
							if title == "" {
								title = fmt.Sprintf("%s (%d)", m.Title, idx+1)
							}
							fileMat := Material{
								ModID:      fmt.Sprintf("%s-%d", m.ModID, idx+1),
								Kind:       mediaKindFromPath(f.URL, "folder"),
								Title:      title,
								Topic:      m.Topic,
								CourseName: courseName,
								URL:        f.URL,
								Text:       fileText,
							}
							result = append(result, finalizeMaterial(fileMat))
						}
					} else if intro := extractNodeContentText(doc, m.URL); len(intro) > len(m.Text) {
						m.Text = intro
					}
				}
			}
			if !expanded {
				result = append(result, finalizeMaterial(m))
			}
			continue
		}

		// mod_assign, mod_page, mod_book, mod_lesson
		modFetches++
		content, err := c.fetchStudyHTML(ctx, m.URL, session)
		if errors.Is(err, domain.ErrSessionExpired) {
			return "", nil, err
		}
		if err == nil {
			if doc, parseErr := html.Parse(strings.NewReader(content)); parseErr == nil {
				detail := extractNodeContentText(doc, m.URL)
				var mediaTxt string
				var mediaErr error
				if strings.Contains(strings.ToLower(m.URL), "/assign/") {
					// Strict methodical areas only for mod_assign
					mediaTxt, mediaErr = c.linkedMediaFromNodes(ctx, session, extractAssignMethodicalNodes(doc), 0)
				} else {
					mediaTxt, mediaErr = c.linkedMedia(ctx, session, doc, 0)
				}
				if errors.Is(mediaErr, domain.ErrSessionExpired) {
					return "", nil, mediaErr
				}
				detail = joinNonEmpty(detail, mediaTxt)

				// Follow additional chapters in Moodle mod/book (separate counter up to 30 chapters)
				if strings.Contains(strings.ToLower(m.URL), "/book/") {
					firstTitle, chapters := extractBookChapters(doc, c.sdoBase, m.URL)
					seenBodies := map[string]bool{}
					if norm := normalizeForDedup(detail); norm != "" {
						seenBodies[norm] = true
					}
					if firstTitle != "" && strings.TrimSpace(detail) != "" {
						detail = fmt.Sprintf("[Глава: %s]\n%s", firstTitle, detail)
					}
					for chIdx, ch := range chapters {
						if chIdx >= maxBookChapters || ctx.Err() != nil {
							break
						}
						chHTML, chErr := c.fetchStudyHTML(ctx, ch.URL, session)
						if errors.Is(chErr, domain.ErrSessionExpired) {
							return "", nil, chErr
						}
						if chErr != nil {
							continue
						}
						chDoc, chParseErr := html.Parse(strings.NewReader(chHTML))
						if chParseErr != nil {
							continue
						}
						chText := extractNodeContentText(chDoc, ch.URL)
						chMedia, chMediaErr := c.linkedMedia(ctx, session, chDoc, 0)
						if errors.Is(chMediaErr, domain.ErrSessionExpired) {
							return "", nil, chMediaErr
						}
						chBody := joinNonEmpty(chText, chMedia)
						if strings.TrimSpace(chBody) == "" {
							continue
						}
						normBody := normalizeForDedup(chBody)
						if seenBodies[normBody] {
							continue
						}
						seenBodies[normBody] = true
						chHeader := ch.Title
						if chHeader == "" {
							chHeader = fmt.Sprintf("Раздел %d", chIdx+2)
						}
						detail = joinNonEmpty(detail, fmt.Sprintf("[Глава: %s]\n%s", chHeader, chBody))
					}
				}

				if detail != "" && len(detail) >= len(m.Text) {
					m.Text = detail
				}
			}
		}
		result = append(result, finalizeMaterial(m))
	}
	return courseName, result, nil
}

func (c *Collector) StudyMaterials(ctx context.Context, session string, id int64) ([]Material, error) {
	_, items, err := c.StudyCourse(ctx, session, id)
	return items, err
}
