package sdo

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"golang.org/x/net/html"

	"pulse-backend/internal/domain"
)

var (
	cues             = regexp.MustCompile(`(?m)^(WEBVTT.*|[0-9]+|.*-->.*)\r?$`)
	slideNumRegexp   = regexp.MustCompile(`^ppt/slides/slide([0-9]+)\.xml$`)
	notesSlideRegexp = regexp.MustCompile(`^ppt/notesSlides/notesSlide([0-9]+)\.xml$`)
	sheetNumRegexp   = regexp.MustCompile(`^xl/worksheets/sheet([0-9]+)\.xml$`)
	barePageNumRe    = regexp.MustCompile(`(?i)^\s*(?:[-–—]?\s*\d{1,4}\s*[-–—]?|\d{1,4}\s*(?:/|из)\s*\d{1,4}|(?:стр\.?|страница|page|p\.)\s*\d{1,4}(?:\s*(?:/|из|of)\s*\d{1,4})?)\s*$`)
	hyphenWrapRe     = regexp.MustCompile("([А-Яа-яЁёA-Za-z]{2,})[-\u2010\u2011\u00ad][ \t]*\n[ \t]*([а-яёa-z]{2,})")
)

var deniedMediaSubstrings = []string{
	"/assignsubmission_",
	"/assignfeedback_",
	"/user/",
	"/question/",
	"/mod_forum/",
	"/grade/",
}

var supportedMediaExtensions = []string{
	".vtt", ".pdf", ".docx", ".pptx", ".xlsx", ".txt", ".md", ".csv", ".mp4", ".webm",
}

type mediaLink struct {
	URL   string
	Title string
}

type xmlTableRow struct {
	cells     []string
	cellLines []string
	curPara   strings.Builder
	inCell    bool
}

func isDeniedMediaPath(raw string) bool {
	if raw == "" {
		return false
	}
	check := func(s string) bool {
		low := strings.ToLower(s)
		for _, denied := range deniedMediaSubstrings {
			if strings.Contains(low, denied) {
				return true
			}
		}
		return false
	}
	if check(raw) {
		return true
	}
	if unescaped, err := url.PathUnescape(raw); err == nil && unescaped != raw {
		return check(unescaped)
	}
	return false
}

func isPrivateStudentNode(n *html.Node) bool {
	if n == nil || n.Type != html.ElementNode {
		return false
	}
	for _, cls := range []string{
		"submissionstatustable",
		"feedback",
		"fileuploadsubmission",
		"submissionstatus",
		"submissionaction",
		"fileuploadsubmissiontime",
		"filemanager",
	} {
		if hasClass(n, cls) {
			return true
		}
	}
	lowClass := strings.ToLower(attrVal(n, "class"))
	lowID := strings.ToLower(attrVal(n, "id"))
	for _, sub := range []string{
		"submissionstatustable",
		"fileuploadsubmission",
		"assignsubmission",
		"assignfeedback",
		"filemanager",
	} {
		if strings.Contains(lowClass, sub) || strings.Contains(lowID, sub) {
			return true
		}
	}
	return false
}

func isLoginRedirect(u *url.URL) bool {
	return isUnauthenticatedURL(u)
}

func isSupportedMediaPath(rawPath string) bool {
	if isDeniedMediaPath(rawPath) {
		return false
	}
	clean := strings.ToLower(rawPath)
	if idx := strings.IndexAny(clean, "?#"); idx >= 0 {
		clean = clean[:idx]
	}
	if !strings.Contains(clean, "/pluginfile.php/") {
		return false
	}
	if isDeniedMediaPath(clean) {
		return false
	}
	for _, ext := range supportedMediaExtensions {
		if strings.HasSuffix(clean, ext) {
			return true
		}
	}
	return false
}

func mediaKindFromPath(rawPath, fallback string) string {
	clean := strings.ToLower(rawPath)
	if idx := strings.IndexAny(clean, "?#"); idx >= 0 {
		clean = clean[:idx]
	}
	for _, ext := range supportedMediaExtensions {
		if strings.HasSuffix(clean, ext) {
			return strings.TrimPrefix(ext, ".")
		}
	}
	return fallback
}

func fileTitleFromURL(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return ""
	}
	base := path.Base(u.Path)
	if base == "" || base == "." || base == "/" {
		return ""
	}
	if decoded, err := url.PathUnescape(base); err == nil && strings.TrimSpace(decoded) != "" {
		return strings.TrimSpace(decoded)
	}
	return strings.TrimSpace(base)
}

func formatTableCells(cells []string) string {
	end := len(cells)
	for end > 0 && strings.TrimSpace(cells[end-1]) == "" {
		end--
	}
	if end == 0 {
		return ""
	}
	trimmed := cells[:end]
	hasContent := false
	for _, c := range trimmed {
		if strings.TrimSpace(c) != "" {
			hasContent = true
			break
		}
	}
	if !hasContent {
		return ""
	}
	return strings.Join(trimmed, " | ")
}

func isDocxSkippedTag(local string) bool {
	switch local {
	case "instrText", "del", "delText", "Fallback":
		return true
	default:
		return false
	}
}

func isDocxTextTag(name xml.Name) bool {
	if name.Local != "t" {
		return false
	}
	if name.Space == "" || name.Space == "w" || name.Space == "m" {
		return true
	}
	return strings.Contains(name.Space, "wordprocessingml") || strings.Contains(name.Space, "officeDocument/2006/math")
}

func trimParagraphKeepingCodeIndent(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	if strings.TrimSpace(s) == "" {
		return ""
	}
	lines := strings.Split(s, "\n")
	var out []string
	for _, ln := range lines {
		if strings.TrimSpace(ln) == "" {
			continue
		}
		if hasSignificantIndent(ln) {
			out = append(out, strings.TrimRight(ln, " \t"))
		} else {
			out = append(out, strings.TrimSpace(ln))
		}
	}
	return strings.Join(out, "\n")
}

func decodeDocx(data []byte) string {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return ""
	}
	for _, f := range zr.File {
		if f.Name != "word/document.xml" {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return ""
		}
		defer rc.Close()

		dec := xml.NewDecoder(io.LimitReader(rc, 16<<20))
		var out strings.Builder
		var para strings.Builder
		var rowStack []xmlTableRow
		skipDepth := 0
		inText := 0

		writeText := func(s string) {
			if len(rowStack) > 0 && rowStack[len(rowStack)-1].inCell {
				rowStack[len(rowStack)-1].curPara.WriteString(s)
				return
			}
			para.WriteString(s)
		}

		for {
			tok, err := dec.Token()
			if err != nil {
				break
			}
			switch t := tok.(type) {
			case xml.StartElement:
				if skipDepth > 0 {
					skipDepth++
					continue
				}
				if isDocxSkippedTag(t.Name.Local) {
					skipDepth = 1
					continue
				}
				if isDocxTextTag(t.Name) {
					inText++
					continue
				}
				switch t.Name.Local {
				case "tr":
					rowStack = append(rowStack, xmlTableRow{})
				case "tc":
					if len(rowStack) > 0 {
						top := &rowStack[len(rowStack)-1]
						top.inCell = true
						top.cellLines = nil
						top.curPara.Reset()
					}
				case "tab":
					if len(rowStack) > 0 && rowStack[len(rowStack)-1].inCell {
						writeText(" ")
					} else {
						writeText("\t")
					}
				case "br", "cr":
					if len(rowStack) > 0 && rowStack[len(rowStack)-1].inCell {
						top := &rowStack[len(rowStack)-1]
						if s := strings.Join(strings.Fields(top.curPara.String()), " "); s != "" {
							top.cellLines = append(top.cellLines, s)
						}
						top.curPara.Reset()
					} else {
						writeText("\n")
					}
				case "noBreakHyphen":
					writeText("-")
				}
			case xml.CharData:
				if skipDepth > 0 || inText == 0 {
					continue
				}
				writeText(string(t))
			case xml.EndElement:
				if skipDepth > 0 {
					skipDepth--
					continue
				}
				if isDocxTextTag(t.Name) && inText > 0 {
					inText--
					continue
				}
				switch t.Name.Local {
				case "p":
					if len(rowStack) > 0 && rowStack[len(rowStack)-1].inCell {
						top := &rowStack[len(rowStack)-1]
						if s := strings.Join(strings.Fields(top.curPara.String()), " "); s != "" {
							top.cellLines = append(top.cellLines, s)
						}
						top.curPara.Reset()
					} else {
						if line := trimParagraphKeepingCodeIndent(para.String()); line != "" {
							out.WriteString(line)
							out.WriteByte('\n')
						}
						para.Reset()
					}
				case "tc":
					if len(rowStack) > 0 {
						top := &rowStack[len(rowStack)-1]
						if s := strings.Join(strings.Fields(top.curPara.String()), " "); s != "" {
							top.cellLines = append(top.cellLines, s)
						}
						top.curPara.Reset()
						top.cells = append(top.cells, strings.Join(top.cellLines, " "))
						top.cellLines = nil
						top.inCell = false
					}
				case "tr":
					if len(rowStack) > 0 {
						row := rowStack[len(rowStack)-1]
						rowStack = rowStack[:len(rowStack)-1]
						if rowLine := formatTableCells(row.cells); rowLine != "" {
							if len(rowStack) > 0 && rowStack[len(rowStack)-1].inCell {
								rowStack[len(rowStack)-1].cellLines = append(rowStack[len(rowStack)-1].cellLines, rowLine)
							} else {
								out.WriteString(rowLine)
								out.WriteByte('\n')
							}
						}
					}
				}
			}
		}
		if tail := trimParagraphKeepingCodeIndent(para.String()); tail != "" {
			out.WriteString(tail)
		}
		return strings.TrimRight(out.String(), "\n")
	}
	return ""
}

func xmlAttr(attrs []xml.Attr, local string) string {
	for _, a := range attrs {
		if strings.EqualFold(a.Name.Local, local) {
			return a.Value
		}
	}
	return ""
}

func isPptxTextTag(name xml.Name) bool {
	if name.Local != "t" {
		return false
	}
	if name.Space == "" || name.Space == "a" || name.Space == "m" {
		return true
	}
	return strings.Contains(name.Space, "drawingml") || strings.Contains(name.Space, "officeDocument/2006/math")
}

func parsePptxXML(rc io.Reader, isNotes bool) []string {
	dec := xml.NewDecoder(io.LimitReader(rc, 4<<20))
	var parts []string
	var para strings.Builder
	var rowStack []xmlTableRow
	skipDepth := 0
	inText := 0
	spDepth := 0
	skipShape := false

	writeText := func(s string) {
		if skipShape {
			return
		}
		if len(rowStack) > 0 && rowStack[len(rowStack)-1].inCell {
			rowStack[len(rowStack)-1].curPara.WriteString(s)
			return
		}
		para.WriteString(s)
	}

	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if skipDepth > 0 {
				skipDepth++
				continue
			}
			if t.Name.Local == "Fallback" {
				skipDepth = 1
				continue
			}
			if t.Name.Local == "fld" && strings.EqualFold(strings.TrimSpace(xmlAttr(t.Attr, "type")), "slidenum") {
				skipDepth = 1
				continue
			}
			if t.Name.Local == "sp" {
				spDepth++
				if spDepth == 1 {
					skipShape = false
				}
				continue
			}
			if t.Name.Local == "ph" && spDepth > 0 {
				phType := strings.ToLower(strings.TrimSpace(xmlAttr(t.Attr, "type")))
				if phType == "sldnum" || (isNotes && (phType == "dt" || phType == "ftr" || phType == "hdr" || phType == "sldimg")) {
					skipShape = true
				}
				continue
			}
			if isPptxTextTag(t.Name) {
				inText++
				continue
			}
			switch t.Name.Local {
			case "tr":
				rowStack = append(rowStack, xmlTableRow{})
			case "tc":
				if len(rowStack) > 0 {
					top := &rowStack[len(rowStack)-1]
					top.inCell = true
					top.cellLines = nil
					top.curPara.Reset()
				}
			case "tab":
				if len(rowStack) > 0 && rowStack[len(rowStack)-1].inCell {
					writeText(" ")
				} else {
					writeText("\t")
				}
			case "br":
				if len(rowStack) > 0 && rowStack[len(rowStack)-1].inCell {
					top := &rowStack[len(rowStack)-1]
					if s := strings.Join(strings.Fields(top.curPara.String()), " "); s != "" {
						top.cellLines = append(top.cellLines, s)
					}
					top.curPara.Reset()
				} else {
					writeText("\n")
				}
			}
		case xml.CharData:
			if skipDepth > 0 || inText == 0 || skipShape {
				continue
			}
			writeText(string(t))
		case xml.EndElement:
			if skipDepth > 0 {
				skipDepth--
				continue
			}
			if isPptxTextTag(t.Name) && inText > 0 {
				inText--
				continue
			}
			switch t.Name.Local {
			case "sp":
				if spDepth > 0 {
					spDepth--
					if spDepth == 0 {
						skipShape = false
					}
				}
			case "p":
				if len(rowStack) > 0 && rowStack[len(rowStack)-1].inCell {
					top := &rowStack[len(rowStack)-1]
					if s := strings.Join(strings.Fields(top.curPara.String()), " "); s != "" {
						top.cellLines = append(top.cellLines, s)
					}
					top.curPara.Reset()
				} else {
					if !skipShape {
						if s := trimParagraphKeepingCodeIndent(para.String()); s != "" {
							parts = append(parts, s)
						}
					}
					para.Reset()
				}
			case "tc":
				if len(rowStack) > 0 {
					top := &rowStack[len(rowStack)-1]
					if s := strings.Join(strings.Fields(top.curPara.String()), " "); s != "" {
						top.cellLines = append(top.cellLines, s)
					}
					top.curPara.Reset()
					top.cells = append(top.cells, strings.Join(top.cellLines, " "))
					top.cellLines = nil
					top.inCell = false
				}
			case "tr":
				if len(rowStack) > 0 {
					row := rowStack[len(rowStack)-1]
					rowStack = rowStack[:len(rowStack)-1]
					if rowLine := formatTableCells(row.cells); rowLine != "" {
						if len(rowStack) > 0 && rowStack[len(rowStack)-1].inCell {
							rowStack[len(rowStack)-1].cellLines = append(rowStack[len(rowStack)-1].cellLines, rowLine)
						} else {
							parts = append(parts, rowLine)
						}
					}
				}
			}
		}
	}
	return parts
}

func resolvePptxNoteTarget(relsFile *zip.File) string {
	if relsFile == nil {
		return ""
	}
	rc, err := relsFile.Open()
	if err != nil {
		return ""
	}
	defer rc.Close()

	dec := xml.NewDecoder(io.LimitReader(rc, 512<<10))
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		if start, ok := tok.(xml.StartElement); ok && start.Name.Local == "Relationship" {
			relType := strings.ToLower(xmlAttr(start.Attr, "Type"))
			target := xmlAttr(start.Attr, "Target")
			if strings.Contains(relType, "notesslide") && target != "" {
				resolved := path.Clean(path.Join("ppt/slides", target))
				return strings.TrimPrefix(resolved, "/")
			}
		}
	}
	return ""
}

func decodePptx(data []byte) string {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return ""
	}
	type slideEntry struct {
		num  int
		file *zip.File
	}
	var slides []slideEntry
	filesByName := make(map[string]*zip.File, len(zr.File))
	for _, f := range zr.File {
		filesByName[f.Name] = f
		m := slideNumRegexp.FindStringSubmatch(f.Name)
		if m == nil {
			continue
		}
		n, _ := strconv.Atoi(m[1])
		slides = append(slides, slideEntry{num: n, file: f})
	}
	sort.Slice(slides, func(i, j int) bool { return slides[i].num < slides[j].num })

	var out strings.Builder
	for _, sl := range slides {
		rc, err := sl.file.Open()
		if err != nil {
			continue
		}
		slideParts := parsePptxXML(rc, false)
		rc.Close()

		var noteFile *zip.File
		if rels := filesByName[fmt.Sprintf("ppt/slides/_rels/slide%d.xml.rels", sl.num)]; rels != nil {
			if target := resolvePptxNoteTarget(rels); target != "" {
				noteFile = filesByName[target]
			}
		}
		if noteFile == nil {
			noteFile = filesByName[fmt.Sprintf("ppt/notesSlides/notesSlide%d.xml", sl.num)]
		}
		var noteParts []string
		if noteFile != nil {
			if nrc, err := noteFile.Open(); err == nil {
				noteParts = parsePptxXML(nrc, true)
				nrc.Close()
			}
		}

		if len(slideParts) == 0 && len(noteParts) == 0 {
			continue
		}
		fmt.Fprintf(&out, "[Слайд %d]\n", sl.num)
		if len(slideParts) > 0 {
			out.WriteString(strings.Join(slideParts, "\n"))
			out.WriteByte('\n')
		}
		if len(noteParts) > 0 {
			out.WriteString("Заметки:\n")
			out.WriteString(strings.Join(noteParts, "\n"))
			out.WriteByte('\n')
		}
		out.WriteByte('\n')
	}
	return strings.TrimSpace(out.String())
}

func parseXlsxSharedStrings(f *zip.File) []string {
	if f == nil {
		return nil
	}
	rc, err := f.Open()
	if err != nil {
		return nil
	}
	defer rc.Close()

	dec := xml.NewDecoder(io.LimitReader(rc, 8<<20))
	var shared []string
	var cur strings.Builder
	inSI := false
	inT := 0
	skipDepth := 0

	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if skipDepth > 0 {
				skipDepth++
				continue
			}
			if t.Name.Local == "rPh" {
				skipDepth = 1
				continue
			}
			switch t.Name.Local {
			case "si":
				inSI = true
				cur.Reset()
			case "t":
				if inSI {
					inT++
				}
			}
		case xml.CharData:
			if skipDepth == 0 && inSI && inT > 0 {
				cur.Write(t)
			}
		case xml.EndElement:
			if skipDepth > 0 {
				skipDepth--
				continue
			}
			switch t.Name.Local {
			case "t":
				if inT > 0 {
					inT--
				}
			case "si":
				shared = append(shared, strings.TrimSpace(cur.String()))
				cur.Reset()
				inSI = false
			}
		}
	}
	return shared
}

func parseXlsxWorksheet(f *zip.File, shared []string) []string {
	rc, err := f.Open()
	if err != nil {
		return nil
	}
	defer rc.Close()

	dec := xml.NewDecoder(io.LimitReader(rc, 12<<20))
	var rows []string
	var rowCells []string
	inRow := false
	inCell := false
	cellType := ""
	inV := false
	inIS := false
	inT := 0
	skipDepth := 0
	var vBuf strings.Builder
	var isBuf strings.Builder

	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if skipDepth > 0 {
				skipDepth++
				continue
			}
			if t.Name.Local == "rPh" || t.Name.Local == "f" {
				skipDepth = 1
				continue
			}
			switch t.Name.Local {
			case "row":
				inRow = true
				rowCells = rowCells[:0]
			case "c":
				if inRow {
					inCell = true
					cellType = xmlAttr(t.Attr, "t")
					inV = false
					inIS = false
					inT = 0
					vBuf.Reset()
					isBuf.Reset()
				}
			case "v":
				if inCell {
					inV = true
				}
			case "is":
				if inCell {
					inIS = true
				}
			case "t":
				if inCell && inIS {
					inT++
				}
			}
		case xml.CharData:
			if skipDepth > 0 || !inCell {
				continue
			}
			if inV {
				vBuf.Write(t)
			} else if inIS && inT > 0 {
				isBuf.Write(t)
			}
		case xml.EndElement:
			if skipDepth > 0 {
				skipDepth--
				continue
			}
			switch t.Name.Local {
			case "t":
				if inT > 0 {
					inT--
				}
			case "is":
				inIS = false
			case "v":
				inV = false
			case "c":
				if inCell {
					var val string
					switch cellType {
					case "s":
						if idx, err := strconv.Atoi(strings.TrimSpace(vBuf.String())); err == nil && idx >= 0 && idx < len(shared) {
							val = shared[idx]
						}
					case "inlineStr":
						val = isBuf.String()
					case "b":
						switch strings.TrimSpace(vBuf.String()) {
						case "1":
							val = "TRUE"
						case "0":
							val = "FALSE"
						}
					case "e":
						val = ""
					default:
						val = vBuf.String()
					}
					if cleaned := strings.Join(strings.Fields(val), " "); cleaned != "" {
						rowCells = append(rowCells, cleaned)
					}
					inCell = false
				}
			case "row":
				if inRow {
					if len(rowCells) > 0 {
						rows = append(rows, strings.Join(rowCells, " | "))
					}
					rowCells = rowCells[:0]
					inRow = false
				}
			}
		}
	}
	return rows
}

func decodeXlsx(data []byte) string {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return ""
	}
	type sheetEntry struct {
		num  int
		file *zip.File
	}
	var sharedFile *zip.File
	var sheets []sheetEntry
	for _, f := range zr.File {
		if f.Name == "xl/sharedStrings.xml" {
			sharedFile = f
			continue
		}
		if m := sheetNumRegexp.FindStringSubmatch(f.Name); m != nil {
			n, _ := strconv.Atoi(m[1])
			sheets = append(sheets, sheetEntry{num: n, file: f})
		}
	}
	shared := parseXlsxSharedStrings(sharedFile)
	if len(sheets) == 0 {
		var nonEmpty []string
		for _, s := range shared {
			if s != "" {
				nonEmpty = append(nonEmpty, s)
			}
		}
		return strings.Join(nonEmpty, "\n")
	}
	sort.Slice(sheets, func(i, j int) bool { return sheets[i].num < sheets[j].num })

	var out strings.Builder
	for _, sh := range sheets {
		rows := parseXlsxWorksheet(sh.file, shared)
		if len(rows) == 0 {
			continue
		}
		fmt.Fprintf(&out, "[Лист %d]\n%s\n\n", sh.num, strings.Join(rows, "\n"))
	}
	return strings.TrimSpace(out.String())
}

func normalizeHeaderFooter(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if unicode.IsDigit(r) {
			continue
		}
		b.WriteRune(r)
	}
	return strings.Join(strings.Fields(b.String()), " ")
}

func countLetters(s string) int {
	n := 0
	for _, r := range s {
		if unicode.IsLetter(r) {
			n++
		}
	}
	return n
}

func cleanPDFPages(raw string) string {
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	raw = strings.ReplaceAll(raw, "\r", "\n")
	if strings.TrimSpace(raw) == "" {
		return ""
	}

	rawPages := strings.Split(raw, "\f")
	for len(rawPages) > 1 && strings.TrimSpace(rawPages[len(rawPages)-1]) == "" {
		rawPages = rawPages[:len(rawPages)-1]
	}

	// Step 1: Split each page into lines and strip bare page numbers first
	// so headers/footers directly above/below page numbers become first/last lines.
	pageLines := make([][]string, len(rawPages))
	for i, p := range rawPages {
		lines := strings.Split(p, "\n")
		kept := make([]string, 0, len(lines))
		for _, ln := range lines {
			if barePageNumRe.MatchString(ln) {
				continue
			}
			kept = append(kept, ln)
		}
		pageLines[i] = kept
	}

	// Step 2: Remove repeating top/bottom headers & footers when >= 3 pages.
	pageCount := len(pageLines)
	if pageCount >= 3 {
		topCounts := make(map[string]int)
		botCounts := make(map[string]int)
		for _, lines := range pageLines {
			firstIdx, lastIdx := -1, -1
			for idx, ln := range lines {
				if strings.TrimSpace(ln) != "" {
					if firstIdx == -1 {
						firstIdx = idx
					}
					lastIdx = idx
				}
			}
			if firstIdx != -1 {
				if norm := normalizeHeaderFooter(lines[firstIdx]); norm != "" {
					topCounts[norm]++
				}
			}
			if lastIdx != -1 {
				if norm := normalizeHeaderFooter(lines[lastIdx]); norm != "" {
					botCounts[norm]++
				}
			}
		}

		repeatedTop := make(map[string]bool)
		for k, cnt := range topCounts {
			if cnt >= 2 && cnt*10 >= pageCount*4 {
				repeatedTop[k] = true
			}
		}
		repeatedBot := make(map[string]bool)
		for k, cnt := range botCounts {
			if cnt >= 2 && cnt*10 >= pageCount*4 {
				repeatedBot[k] = true
			}
		}

		for i, lines := range pageLines {
			firstIdx, lastIdx := -1, -1
			for idx, ln := range lines {
				if strings.TrimSpace(ln) != "" {
					if firstIdx == -1 {
						firstIdx = idx
					}
					lastIdx = idx
				}
			}
			if firstIdx != -1 && repeatedTop[normalizeHeaderFooter(lines[firstIdx])] {
				lines[firstIdx] = ""
			}
			if lastIdx != -1 && lastIdx != firstIdx && repeatedBot[normalizeHeaderFooter(lines[lastIdx])] {
				lines[lastIdx] = ""
			} else if lastIdx != -1 && lastIdx == firstIdx && repeatedBot[normalizeHeaderFooter(lines[lastIdx])] {
				lines[lastIdx] = ""
			}
			pageLines[i] = lines
		}
	}

	// Step 3: Stitch hyphenated line breaks, filter sparse/scan pages, tag [Стр. N].
	totalLetters := 0
	var cleanedPages []string
	for idx, lines := range pageLines {
		pageText := strings.Join(lines, "\n")
		for {
			next := hyphenWrapRe.ReplaceAllString(pageText, "${1}${2}")
			if next == pageText {
				break
			}
			pageText = next
		}
		pageText = strings.ReplaceAll(pageText, "\u00ad", "")
		pageText = strings.TrimSpace(pageText)
		if pageText == "" {
			continue
		}
		letters := countLetters(pageText)
		totalLetters += letters
		if letters >= 15 {
			cleanedPages = append(cleanedPages, fmt.Sprintf("[Стр. %d]\n%s", idx+1, pageText))
		}
	}

	if totalLetters < 40 {
		return ""
	}
	return strings.TrimSpace(strings.Join(cleanedPages, "\n\n"))
}

func decodeMaterial(ctx context.Context, data []byte, kind string) string {
	lowerKind := strings.ToLower(kind)
	if strings.Contains(lowerKind, "vtt") || strings.HasPrefix(string(data[:min(len(data), 16)]), "WEBVTT") {
		return cues.ReplaceAllString(string(data), " ")
	}
	if strings.Contains(lowerKind, "text/plain") || strings.Contains(lowerKind, "text/markdown") || strings.Contains(lowerKind, "text/csv") {
		return strings.TrimSpace(string(data))
	}
	isZip := len(data) >= 4 && data[0] == 'P' && data[1] == 'K' && data[2] == 3 && data[3] == 4
	if isZip {
		if strings.Contains(lowerKind, "wordprocessingml") || strings.HasSuffix(lowerKind, ".docx") {
			return decodeDocx(data)
		}
		if strings.Contains(lowerKind, "presentationml") || strings.HasSuffix(lowerKind, ".pptx") {
			return decodePptx(data)
		}
		if strings.Contains(lowerKind, "spreadsheetml") || strings.HasSuffix(lowerKind, ".xlsx") {
			return decodeXlsx(data)
		}
		// Auto-detect Office XML inside ZIP when server sends generic application/octet-stream
		if txt := decodeDocx(data); txt != "" {
			return txt
		}
		if txt := decodePptx(data); txt != "" {
			return txt
		}
		if txt := decodeXlsx(data); txt != "" {
			return txt
		}
	}
	pdf := strings.HasPrefix(string(data[:min(len(data), 5)]), "%PDF-")
	if !pdf && !strings.HasPrefix(lowerKind, "video/") {
		return ""
	}
	file, err := os.CreateTemp("", "pulse-material-*")
	if err != nil {
		return ""
	}
	defer os.Remove(file.Name())
	_, err = file.Write(data)
	file.Close()
	if err != nil {
		return ""
	}
	var cmd *exec.Cmd
	if pdf {
		if reader := os.Getenv("PULSE_PDF_READER"); reader != "" {
			cmd = exec.CommandContext(ctx, reader, file.Name())
		} else {
			cmd = exec.CommandContext(ctx, "pdftotext", "-l", "60", file.Name(), "-")
		}
	} else {
		cmd = exec.CommandContext(ctx, "ffmpeg", "-nostdin", "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm", "-i", file.Name(), "-map", "0:s:0", "-f", "webvtt", "pipe:1")
	}
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	if !pdf {
		return cues.ReplaceAllString(string(out), " ")
	}
	return cleanPDFPages(string(out))
}

func resolveSameOriginURL(base *url.URL, raw string) (*url.URL, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" || strings.HasPrefix(raw, "#") || strings.HasPrefix(strings.ToLower(raw), "javascript:") || strings.HasPrefix(strings.ToLower(raw), "mailto:") {
		return nil, false
	}
	u, err := base.Parse(raw)
	if err != nil || u.User != nil {
		return nil, false
	}
	if !strings.EqualFold(u.Scheme, base.Scheme) || !strings.EqualFold(u.Host, base.Host) {
		return nil, false
	}
	return u, true
}

func extractResourceWrapperURLs(doc *html.Node, current *url.URL) []string {
	var urls []string
	seen := map[string]bool{}
	add := func(raw string) {
		raw = strings.TrimSpace(raw)
		if raw == "" || isDeniedMediaPath(raw) {
			return
		}
		u, ok := resolveSameOriginURL(current, raw)
		if !ok || isDeniedMediaPath(u.Path) || isDeniedMediaPath(u.RequestURI()) {
			return
		}
		full := u.String()
		if full == current.String() || seen[full] {
			return
		}
		if strings.HasPrefix(u.Path, "/pluginfile.php/") || modulePath.MatchString(u.RequestURI()) {
			seen[full] = true
			urls = append(urls, full)
		}
	}

	var walk func(*html.Node, bool)
	walk = func(n *html.Node, inWorkaround bool) {
		if isPrivateStudentNode(n) {
			return
		}
		if n.Type == html.ElementNode {
			if hasClass(n, "resourceworkaround") {
				inWorkaround = true
			}
			switch n.Data {
			case "frame", "iframe", "embed":
				add(attrVal(n, "src"))
			case "object":
				add(attrVal(n, "data"))
			case "a":
				if inWorkaround {
					add(attrVal(n, "href"))
				}
			}
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			walk(ch, inWorkaround)
		}
	}
	walk(doc, false)
	return urls
}

func (c *Collector) attachment(ctx context.Context, session, raw string, depth int) (string, error) {
	if depth > 3 {
		return "", nil
	}
	base, err := url.Parse(c.sdoBase)
	if err != nil {
		return "", nil
	}
	u, err := base.Parse(strings.TrimSpace(raw))
	if err != nil {
		return "", nil
	}
	if isLoginRedirect(u) {
		return "", fmt.Errorf("sdo session expired (url %s%s): %w", u.Host, u.Path, domain.ErrSessionExpired)
	}
	if !strings.EqualFold(u.Scheme, base.Scheme) || !strings.EqualFold(u.Host, base.Host) || u.User != nil {
		return "", nil
	}
	if isDeniedMediaPath(u.Path) || isDeniedMediaPath(u.RequestURI()) {
		return "", nil
	}
	if !(strings.HasPrefix(u.Path, "/pluginfile.php/") || modulePath.MatchString(u.RequestURI())) {
		return "", nil
	}

	// Independent 15s timeout per file so one slow PDF never starves the rest of a folder.
	reqCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, u.String(), nil)
	if err != nil {
		cancel()
		return "", nil
	}
	req.AddCookie(&http.Cookie{Name: "MoodleSession", Value: session})
	if c.userAgent != "" {
		req.Header.Set("User-Agent", c.userAgent)
	}
	var client http.Client
	if c.httpClient != nil {
		client = *c.httpClient
	}
	client.Timeout = 0
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		cancel()
		return "", nil
	}

	if resp.StatusCode == http.StatusUnauthorized {
		resp.Body.Close()
		cancel()
		return "", fmt.Errorf("sdo attachment %s HTTP 401: %w", u.Path, domain.ErrSessionExpired)
	}
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		loc, locErr := resp.Location()
		resp.Body.Close()
		cancel()
		if locErr == nil && loc != nil {
			if isLoginRedirect(loc) {
				return "", fmt.Errorf("sdo session expired (redirect to %s%s): %w", loc.Host, loc.Path, domain.ErrSessionExpired)
			}
			return c.attachment(ctx, session, loc.String(), depth+1)
		}
		return "", nil
	}

	const limit = 32 << 20
	if resp.StatusCode != http.StatusOK || resp.ContentLength > limit {
		snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		resp.Body.Close()
		cancel()
		if hasLoginOrSSOBody(string(snippet)) {
			return "", fmt.Errorf("sdo session expired (HTTP %d login page): %w", resp.StatusCode, domain.ErrSessionExpired)
		}
		return "", nil
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	resp.Body.Close()
	if err != nil || len(data) > limit {
		cancel()
		return "", nil
	}

	kind := resp.Header.Get("Content-Type")
	lowerKind := strings.ToLower(kind)
	if strings.Contains(lowerKind, "html") {
		cancel()
		bodyStr := string(data)
		if hasLoginOrSSOBody(bodyStr) {
			return "", fmt.Errorf("sdo session expired (login page): %w", domain.ErrSessionExpired)
		}
		doc, err := html.Parse(strings.NewReader(bodyStr))
		if err != nil {
			return "", nil
		}
		if strings.Contains(strings.ToLower(u.Path), "/mod/resource/") {
			if wrapperURLs := extractResourceWrapperURLs(doc, u); len(wrapperURLs) > 0 {
				var collected []string
				for _, target := range wrapperURLs {
					if ctx.Err() != nil {
						break
					}
					s, err := c.attachment(ctx, session, target, depth+1)
					if errors.Is(err, domain.ErrSessionExpired) {
						return "", err
					}
					if s = strings.TrimSpace(s); s != "" {
						collected = append(collected, s)
					}
				}
				if len(collected) > 0 {
					return strings.Join(collected, "\n\n"), nil
				}
			}
		}
		return c.linkedMedia(ctx, session, doc, depth+1)
	}

	lowerPath := strings.ToLower(u.Path)
	for _, ext := range []string{".vtt", ".docx", ".pptx", ".xlsx", ".txt", ".md", ".csv", ".pdf"} {
		if strings.HasSuffix(lowerPath, ext) {
			switch ext {
			case ".vtt":
				kind = "text/vtt"
			case ".txt", ".md", ".csv":
				kind = "text/plain"
			default:
				kind = kind + " " + ext
			}
			break
		}
	}
	cancel()
	decodeCtx, stop := context.WithTimeout(ctx, 20*time.Second)
	defer stop()
	return decodeMaterial(decodeCtx, data, kind), nil
}

func extractMediaLinksFromNodes(nodes []*html.Node, base *url.URL, maxLinks int, prioritizeVTT bool) []mediaLink {
	var links []mediaLink
	seen := map[string]bool{}
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n == nil || len(links) >= maxLinks {
			return
		}
		if isPrivateStudentNode(n) {
			return
		}
		if n.Type == html.ElementNode {
			for _, key := range []string{"src", "data", "href"} {
				v := strings.TrimSpace(attrVal(n, key))
				if v == "" || isDeniedMediaPath(v) {
					continue
				}
				if !isSupportedMediaPath(v) {
					continue
				}
				fullURL := v
				if base != nil {
					resolved, ok := resolveSameOriginURL(base, v)
					if !ok {
						continue
					}
					if isDeniedMediaPath(resolved.Path) || isDeniedMediaPath(resolved.RequestURI()) {
						continue
					}
					fullURL = resolved.String()
				}
				if seen[fullURL] {
					continue
				}
				seen[fullURL] = true
				title := ""
				if n.Data == "a" {
					title = cleanLinkTitle(n)
				}
				if title == "" {
					title = fileTitleFromURL(fullURL)
				}
				entry := mediaLink{URL: fullURL, Title: title}
				cleanPath := strings.ToLower(strings.Split(v, "?")[0])
				if prioritizeVTT && strings.HasSuffix(cleanPath, ".vtt") {
					links = append([]mediaLink{entry}, links...)
				} else {
					links = append(links, entry)
				}
			}
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			walk(ch)
		}
	}
	for _, root := range nodes {
		walk(root)
	}
	return links
}

func (c *Collector) linkedMediaFromNodes(ctx context.Context, session string, nodes []*html.Node, depth int) (string, error) {
	base, _ := url.Parse(c.sdoBase)
	links := extractMediaLinksFromNodes(nodes, base, 20, true)
	var collected []string
	for _, link := range links {
		if ctx.Err() != nil {
			break
		}
		s, err := c.attachment(ctx, session, link.URL, depth)
		if errors.Is(err, domain.ErrSessionExpired) {
			return "", err
		}
		if s = strings.TrimSpace(s); s != "" {
			collected = append(collected, s)
			if len(collected) >= 12 {
				break
			}
		}
	}
	return strings.Join(collected, "\n\n"), nil
}

func (c *Collector) linkedMedia(ctx context.Context, session string, doc *html.Node, depth int) (string, error) {
	if doc == nil {
		return "", nil
	}
	return c.linkedMediaFromNodes(ctx, session, []*html.Node{doc}, depth)
}
