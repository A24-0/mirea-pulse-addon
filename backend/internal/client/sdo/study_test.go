package sdo

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"pulse-backend/internal/domain"
)

func buildZipBytes(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestStudyMaterials(t *testing.T) {
	docxBytes := buildZipBytes(t, map[string]string{
		"word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Нормализация — приведение таблиц к нормальным формам.</w:t></w:r></w:p></w:body></w:document>`,
	})
	pptxBytes := buildZipBytes(t, map[string]string{
		"ppt/slides/slide1.xml": `<?xml version="1.0"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Транзакция обладает свойствами ACID.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
	})

	resourceSawRedirect := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/course/view.php":
			w.Write([]byte(`<div class="page-header-headings"><h1>Базы данных</h1></div>
<div class="section"><h3 class="sectionname">Хранение</h3>
 <div class="activity"><a href="/mod/page/view.php?id=1">Лекция</a></div>
 <div class="activity"><a href="/mod/assign/view.php?id=2">Практика</a></div>
 <div class="activity"><a href="/mod/resource/view.php?id=3">Дополнение</a><p class="contentafterlink">Пример из описания</p></div>
 <div class="activity"><a href="/mod/folder/view.php?id=5">Папка лекций</a></div>
 <div class="activity"><a href="/mod/book/view.php?id=6">Учебник курса</a></div>
 <div class="activity hidden"><a href="/mod/page/view.php?id=4">Недоступно</a></div>
 <div class="activity"><a href="https://other.invalid/mod/page/view.php?id=8">Внешняя</a></div></div>`))
		case "/mod/resource/view.php":
			if r.URL.Query().Get("redirect") == "1" {
				resourceSawRedirect = true
			}
			http.Redirect(w, r, "/pluginfile.php/1/movie.vtt", http.StatusFound)
		case "/pluginfile.php/1/movie.vtt":
			w.Write([]byte("WEBVTT\n\n00:00.000 --> 00:01.000\nВидеолекция"))
		case "/mod/folder/view.php":
			w.Header().Set("Content-Type", "text/html")
			w.Write([]byte(`<div><a href="/pluginfile.php/2/notes.docx">notes.docx</a><a href="/pluginfile.php/2/slides.pptx">slides.pptx</a></div>`))
		case "/pluginfile.php/2/notes.docx":
			w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
			w.Write(docxBytes)
		case "/pluginfile.php/2/slides.pptx":
			w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.presentationml.presentation")
			w.Write(pptxBytes)
		case "/mod/book/view.php":
			if r.URL.Query().Get("chapterid") == "2" {
				w.Write([]byte(`<div class="book_content">Глава вторая про B-деревья и кластерные индексы.</div>`))
				return
			}
			w.Write([]byte(`<div class="book_toc"><strong>Глава 1</strong><a href="/mod/book/view.php?id=6&chapterid=2">Глава 2</a></div><div class="book_content">Глава первая про страницы памяти.</div>`))
		case "/mod/page/view.php":
			w.Write([]byte(`<div id="region-main"><div class="no-overflow">Индекс ускоряет поиск строк в таблице.</div></div>`))
		case "/mod/assign/view.php":
			w.Write([]byte(`<div id="intro">Сравните планы выполнения запросов до и после добавления индекса.</div>`))
		default:
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer server.Close()

	c := Collector{sdoBase: server.URL, httpClient: server.Client()}
	courseName, items, err := c.StudyCourse(context.Background(), "test", 1)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if courseName != "Базы данных" {
		t.Fatalf("expected courseName 'Базы данных', got %q", courseName)
	}
	if !resourceSawRedirect {
		t.Fatalf("expected mod_resource request to include redirect=1")
	}
	// 1 page + 1 assign + 1 resource + 2 separate folder files + 1 book = 6 items
	if len(items) != 6 {
		t.Fatalf("expected 6 items (folder expanded to 2 files), got %d: %+v", len(items), items)
	}
	if !strings.Contains(items[0].Text, "Индекс") || items[0].ContentHash == "" || items[0].ModID != "page-1" || items[0].CourseName != "Базы данных" {
		t.Fatalf("unexpected page item: %+v", items[0])
	}
	if !strings.Contains(items[1].Text, "планы") {
		t.Fatalf("unexpected assign item: %+v", items[1])
	}
	if !strings.Contains(items[2].Text, "Видеолекция") || strings.Contains(items[2].Text, "-->") {
		t.Fatalf("unexpected vtt item: %+v", items[2])
	}
	// Folder expanded into separate Materials with own title, URL, Kind, Topic, ContentHash
	if items[3].Title != "notes.docx" || items[3].Kind != "docx" || items[3].Topic != "Хранение" || !strings.Contains(items[3].URL, "/pluginfile.php/2/notes.docx") || !strings.Contains(items[3].Text, "Нормализация") || items[3].ContentHash == "" {
		t.Fatalf("unexpected folder docx item: %+v", items[3])
	}
	if items[4].Title != "slides.pptx" || items[4].Kind != "pptx" || items[4].Topic != "Хранение" || !strings.Contains(items[4].URL, "/pluginfile.php/2/slides.pptx") || !strings.Contains(items[4].Text, "[Слайд 1]") || !strings.Contains(items[4].Text, "ACID") || items[4].ContentHash == "" {
		t.Fatalf("unexpected folder pptx item: %+v", items[4])
	}
	if !strings.Contains(items[5].Text, "[Глава: Глава 1]") || !strings.Contains(items[5].Text, "страницы памяти") || !strings.Contains(items[5].Text, "[Глава: Глава 2]") || !strings.Contains(items[5].Text, "B-деревья") {
		t.Fatalf("expected both book chapters with real titles, got: %q", items[5].Text)
	}
}

func TestModAssignRejectsPersonalSubmissionsAndKeepsMethodicalGuide(t *testing.T) {
	guideDocx := buildZipBytes(t, map[string]string{
		"word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Методичка по лабораторной работе: настройте Dockerfile.</w:t></w:r></w:p></w:body></w:document>`,
	})
	secretSubmissionDocx := buildZipBytes(t, map[string]string{
		"word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>ЛИЧНЫЙ ОТЧЁТ ИВАНОВА НЕ ДОЛЖЕН УТЕЧЬ</w:t></w:r></w:p></w:body></w:document>`,
	})
	secretFeedbackDocx := buildZipBytes(t, map[string]string{
		"word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>ЛИЧНОЕ ЗАМЕЧАНИЕ ПРЕПОДАВАТЕЛЯ</w:t></w:r></w:p></w:body></w:document>`,
	})

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/course/view.php":
			w.Write([]byte(`<h1>DevOps</h1><div class="section"><h3 class="sectionname">Контейнеры</h3>
<div class="activity"><a href="/mod/assign/view.php?id=42">Практика 1</a></div></div>`))
		case "/mod/assign/view.php":
			w.Write([]byte(`
<div class="activity-header">
  <div id="intro">
    <p>Цель работы — собрать образ приложения.</p>
    <a href="/pluginfile.php/99/assignsubmission_file/submission_files/1/leaked_in_intro.docx">leaked_in_intro.docx</a>
  </div>
  <div class="introattachment">
    <a href="/pluginfile.php/99/mod_assign/introattachment/0/lab1_guide.docx">lab1_guide.docx</a>
  </div>
</div>
<div class="submissionstatustable">
  <p>Состояние ответа: Отправлено для оценивания. Личный комментарий студента Иванова.</p>
  <div class="fileuploadsubmission">
    <a href="/pluginfile.php/99/assignsubmission_file/submission_files/555/LR1_Ivanov.docx">LR1_Ivanov.docx</a>
  </div>
</div>
<div class="feedback">
  <p>Замечание преподавателя по работе Иванова.</p>
  <a href="/pluginfile.php/99/assignfeedback_file/feedback_files/555/review.docx">review.docx</a>
</div>
<div class="submissionstatus"><p>Секретный статус</p></div>
<div class="submissionaction"><a href="/pluginfile.php/99/user/private/secret.docx">secret.docx</a></div>
<div id="outside-area"><a href="/pluginfile.php/99/mod_assign/other/outside.docx">outside.docx</a></div>
`))
		case "/pluginfile.php/99/mod_assign/introattachment/0/lab1_guide.docx":
			w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
			w.Write(guideDocx)
		case "/pluginfile.php/99/assignsubmission_file/submission_files/555/LR1_Ivanov.docx",
			"/pluginfile.php/99/assignsubmission_file/submission_files/1/leaked_in_intro.docx":
			t.Errorf("SECURITY VIOLATION: fetched student submission %s", r.URL.Path)
			w.Write(secretSubmissionDocx)
		case "/pluginfile.php/99/assignfeedback_file/feedback_files/555/review.docx":
			t.Errorf("SECURITY VIOLATION: fetched student feedback %s", r.URL.Path)
			w.Write(secretFeedbackDocx)
		default:
			t.Errorf("unexpected fetch path: %s", r.URL.Path)
		}
	}))
	defer server.Close()

	// Unit-check deny-list in isSupportedMediaPath
	for _, denied := range []string{
		"/pluginfile.php/10/assignsubmission_file/submission_files/1/work.pdf",
		"/pluginfile.php/10/assignfeedback_file/feedback_files/1/review.pdf",
		"/pluginfile.php/10/user/draft/1/draft.docx",
		"/pluginfile.php/10/question/answer/1/q.pdf",
		"/pluginfile.php/10/mod_forum/attachment/1/post.pdf",
		"/pluginfile.php/10/grade/export/1/grades.xlsx",
	} {
		if isSupportedMediaPath(denied) {
			t.Fatalf("expected deny-list to reject %q", denied)
		}
	}
	if !isSupportedMediaPath("/pluginfile.php/10/mod_assign/introattachment/0/guide.pdf") {
		t.Fatalf("expected introattachment methodical PDF to be allowed")
	}

	c := Collector{sdoBase: server.URL, httpClient: server.Client()}
	items, err := c.StudyMaterials(context.Background(), "sess", 10)
	if err != nil {
		t.Fatalf("StudyMaterials failed: %v", err)
	}
	if len(items) != 1 {
		t.Fatalf("expected 1 assign item, got %d", len(items))
	}
	txt := items[0].Text
	if !strings.Contains(txt, "собрать образ приложения") {
		t.Fatalf("expected intro text in assign material, got: %q", txt)
	}
	if !strings.Contains(txt, "Методичка по лабораторной работе") {
		t.Fatalf("expected introattachment guide text to be extracted, got: %q", txt)
	}
	for _, forbidden := range []string{"ИВАНОВА", "Иванова", "ЗАМЕЧАНИЕ", "Замечание", "Секретный статус"} {
		if strings.Contains(txt, forbidden) {
			t.Fatalf("personal student data %q leaked into assign material: %q", forbidden, txt)
		}
	}
}

func TestDecodeDocxTablesAndSkippedTags(t *testing.T) {
	xmlBody := `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <w:body>
    <w:p>
      <w:r><w:instrText>HYPERLINK "https://example.invalid" TOC \o "1-3"</w:instrText></w:r>
      <w:r><w:t>Введение</w:t><w:tab/><w:t>Docker</w:t><w:br/><w:t>Вторая строка</w:t></w:r>
      <w:del><w:r><w:delText>УДАЛЁННЫЙ ТЕКСТ ПРАВКИ</w:delText></w:r></w:del>
      <mc:AlternateContent>
        <mc:Choice><w:r><w:t> Формула E=mc2</w:t></w:r></mc:Choice>
        <mc:Fallback><w:r><w:t>ДУБЛЬ ФОРМУЛЫ FALLBACK</w:t></w:r></mc:Fallback>
      </mc:AlternateContent>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Ключ</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Назначение</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc>
          <w:p><w:r><w:t>services</w:t></w:r></w:p>
        </w:tc>
        <w:tc>
          <w:p><w:r><w:t>Описание</w:t></w:r></w:p>
          <w:p><w:r><w:t>контейнеров</w:t></w:r></w:p>
        </w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`

	data := buildZipBytes(t, map[string]string{"word/document.xml": xmlBody})
	got := decodeDocx(data)

	if !strings.Contains(got, "Введение\tDocker\nВторая строка") {
		t.Fatalf("expected tab and br preserved in docx, got:\n%s", got)
	}
	if !strings.Contains(got, "Ключ | Назначение") {
		t.Fatalf("expected table header row 'Ключ | Назначение', got:\n%s", got)
	}
	if !strings.Contains(got, "services | Описание контейнеров") {
		t.Fatalf("expected multi-paragraph table row 'services | Описание контейнеров' without line breaks inside cells, got:\n%s", got)
	}
	if !strings.Contains(got, "Формула E=mc2") {
		t.Fatalf("expected mc:Choice content kept, got:\n%s", got)
	}
	for _, forbidden := range []string{"HYPERLINK", "TOC", "УДАЛЁННЫЙ", "FALLBACK"} {
		if strings.Contains(got, forbidden) {
			t.Fatalf("expected %q to be skipped in docx, got:\n%s", forbidden, got)
		}
	}
}

func TestDecodePptxTablesNotesAndSlideNum(t *testing.T) {
	slide1 := `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <p:cSld><p:spTree>
    <p:sp><p:txBody>
      <a:p><a:r><a:t>Протоколы транспортного уровня</a:t></a:r></a:p>
      <a:p><a:fld type="slidenum"><a:t>17</a:t></a:fld></a:p>
      <mc:AlternateContent>
        <mc:Choice><a:p><a:r><a:t>TCP гарантирует доставку</a:t></a:r></a:p></mc:Choice>
        <mc:Fallback><a:p><a:r><a:t>FALLBACK_DUPLICATE</a:t></a:r></a:p></mc:Fallback>
      </mc:AlternateContent>
    </p:txBody></p:sp>
    <p:graphicFrame><a:graphic><a:graphicData><a:tbl>
      <a:tr>
        <a:tc><a:txBody><a:p><a:r><a:t>Протокол</a:t></a:r></a:p></a:txBody></a:tc>
        <a:tc><a:txBody><a:p><a:r><a:t>Гарантия</a:t></a:r></a:p></a:txBody></a:tc>
      </a:tr>
      <a:tr>
        <a:tc><a:txBody><a:p><a:r><a:t>TCP</a:t></a:r></a:p></a:txBody></a:tc>
        <a:tc><a:txBody><a:p><a:r><a:t>Надёжная</a:t></a:r></a:p><a:p><a:r><a:t>доставка</a:t></a:r></a:p></a:txBody></a:tc>
      </a:tr>
    </a:tbl></a:graphicData></a:graphic></p:graphicFrame>
  </p:spTree></p:cSld>
</p:sld>`

	notes1 := `<?xml version="1.0" encoding="UTF-8"?>
<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:p><a:r><a:t>Подчеркнуть трёхстороннее рукопожатие SYN-ACK.</a:t></a:r></a:p></p:txBody>
    </p:sp>
    <p:sp>
      <p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:p><a:fld type="slidenum"><a:t>99</a:t></a:fld></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:notes>`

	data := buildZipBytes(t, map[string]string{
		"ppt/slides/slide1.xml":           slide1,
		"ppt/notesSlides/notesSlide1.xml": notes1,
	})
	got := decodePptx(data)

	if !strings.Contains(got, "[Слайд 1]") {
		t.Fatalf("expected [Слайд 1] marker, got:\n%s", got)
	}
	if !strings.Contains(got, "Протокол | Гарантия") || !strings.Contains(got, "TCP | Надёжная доставка") {
		t.Fatalf("expected PPTX table formatted with ' | ', got:\n%s", got)
	}
	if !strings.Contains(got, "трёхстороннее рукопожатие SYN-ACK") {
		t.Fatalf("expected speaker notes extracted, got:\n%s", got)
	}
	for _, forbidden := range []string{"17", "99", "FALLBACK_DUPLICATE"} {
		if strings.Contains(got, forbidden) {
			t.Fatalf("expected %q to be filtered out from pptx, got:\n%s", forbidden, got)
		}
	}
}

func TestDecodeXlsxSheetsSharedStringsInlineAndNumbers(t *testing.T) {
	shared := `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <si><t>Алгоритм</t></si>
  <si><t></t></si>
  <si><t>Сложность</t></si>
  <si><t>Быстрая сортировка</t></si>
</sst>`
	sheet1 := `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
  <row r="1">
    <c r="A1" t="s"><v>0</v></c>
    <c r="B1" t="s"><v>2</v></c>
    <c r="C1" t="inlineStr"><is><t>Память</t></is></c>
  </row>
  <row r="2">
    <c r="A2" t="s"><v>3</v></c>
    <c r="B2" t="inlineStr"><is><t>O(n log n)</t></is></c>
    <c r="C2"><f>LOG(1024)</f><v>10</v></c>
  </row>
</sheetData></worksheet>`
	sheet2 := `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
  <row r="1">
    <c r="A1" t="inlineStr"><is><t>Порт</t></is></c>
    <c r="B1"><v>5432</v></c>
  </row>
</sheetData></worksheet>`

	data := buildZipBytes(t, map[string]string{
		"xl/sharedStrings.xml":      shared,
		"xl/worksheets/sheet2.xml":  sheet2,
		"xl/worksheets/sheet1.xml":  sheet1,
	})
	got := decodeXlsx(data)

	idx1 := strings.Index(got, "[Лист 1]")
	idx2 := strings.Index(got, "[Лист 2]")
	if idx1 < 0 || idx2 < 0 || idx1 > idx2 {
		t.Fatalf("expected sheets sorted [Лист 1] before [Лист 2], got:\n%s", got)
	}
	if !strings.Contains(got, "Алгоритм | Сложность | Память") {
		t.Fatalf("expected header row with sharedStrings and inlineStr, got:\n%s", got)
	}
	if !strings.Contains(got, "Быстрая сортировка | O(n log n) | 10") {
		t.Fatalf("expected data row with numeric value (not formula text), got:\n%s", got)
	}
	if strings.Contains(got, "LOG(1024)") {
		t.Fatalf("formula source must not leak into xlsx output:\n%s", got)
	}
	if !strings.Contains(got, "Порт | 5432") {
		t.Fatalf("expected sheet 2 numeric cell, got:\n%s", got)
	}
}

func TestCleanPDFPages(t *testing.T) {
	// 1. Multi-page PDF with repeating headers/footers, page numbers, and hyphenated word wraps
	raw := strings.Join([]string{
		"РТУ МИРЭА | Институт информационных технологий\nВ современной разработке контей-\nнеризация позволяет изолировать приложения.\n- 1 -",
		"РТУ МИРЭА | Институт информационных технологий\nОркестрация обеспечи-\nвает масштабирование и перезапуск сервисов.\nСтр. 7",
		"РТУ МИРЭА | Институт информационных технологий\nМониторинг и логи-\nрование критичны для надёжной эксплуатации.\nСтраница 3 из 20",
	}, "\f") + "\f"

	cleaned := cleanPDFPages(raw)
	if !strings.Contains(cleaned, "контейнеризация") || !strings.Contains(cleaned, "обеспечивает") || !strings.Contains(cleaned, "логирование") {
		t.Fatalf("expected hyphenated words stitched cleanly, got:\n%s", cleaned)
	}
	if strings.Contains(cleaned, "РТУ МИРЭА") {
		t.Fatalf("expected repeating header 'РТУ МИРЭА' removed, got:\n%s", cleaned)
	}
	for _, pageNum := range []string{"- 1 -", "Стр. 7", "Страница 3 из 20"} {
		if strings.Contains(cleaned, pageNum) {
			t.Fatalf("expected bare page number %q removed, got:\n%s", pageNum, cleaned)
		}
	}
	for _, marker := range []string{"[Стр. 1]", "[Стр. 2]", "[Стр. 3]"} {
		if !strings.Contains(cleaned, marker) {
			t.Fatalf("expected page marker %q, got:\n%s", marker, cleaned)
		}
	}

	// Verify 40% footer threshold on 5 pages (2 of 5 = 40% -> removed)
	fivePages := strings.Join([]string{
		"Глава первая про архитектуру микросервисов.\nНижний колонтитул МИРЭА 2026\n1",
		"Глава вторая про очереди сообщений и брокеры.\nНижний колонтитул МИРЭА 2026\n2",
		"Глава третья про распределённые транзакции и саги.\n3",
		"Глава четвёртая про балансировку сетевой нагрузки.\n4",
		"Глава пятая про отказоустойчивость и репликацию.\n5",
	}, "\f")
	cleanedFive := cleanPDFPages(fivePages)
	if strings.Contains(cleanedFive, "Нижний колонтитул МИРЭА") {
		t.Fatalf("expected footer appearing on 2/5 (40%%) pages to be removed, got:\n%s", cleanedFive)
	}
	if !strings.Contains(cleanedFive, "[Стр. 5]") {
		t.Fatalf("expected all 5 pages preserved, got:\n%s", cleanedFive)
	}

	// 2. Single-page PDF without form-feed still gets [Стр. 1]
	single := cleanPDFPages("Транзакция — группа последовательных операций с базой данных, выполняемая атомарно.")
	if !strings.HasPrefix(single, "[Стр. 1]\n") {
		t.Fatalf("expected single-page PDF to start with [Стр. 1], got: %q", single)
	}

	// 3. Empty scan with only headers and page numbers returns ""
	scanOnly := strings.Join([]string{
		"РТУ МИРЭА | Кафедра ВТ\n1",
		"РТУ МИРЭА | Кафедра ВТ\n2",
		"РТУ МИРЭА | Кафедра ВТ\n3",
	}, "\f")
	if got := cleanPDFPages(scanOnly); got != "" {
		t.Fatalf("expected empty string for scanned PDF with only headers/page numbers, got: %q", got)
	}

	// 4. Document with < 40 letters total returns ""
	tooShort := cleanPDFPages("Титул\n1\fКратко\n2")
	if tooShort != "" {
		t.Fatalf("expected empty string when document has <40 letters, got: %q", tooShort)
	}
}

func TestFolderDisplayInlineAndMultiAnchorDiscovery(t *testing.T) {
	docx1 := buildZipBytes(t, map[string]string{
		"word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Лекция 1 про виртуальную память и страницы.</w:t></w:r></w:p></w:body></w:document>`,
	})
	docx2 := buildZipBytes(t, map[string]string{
		"word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Лекция 2 про планировщик процессов CFS.</w:t></w:r></w:p></w:body></w:document>`,
	})

	var serverURL string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/course/view.php":
			w.Write([]byte(fmt.Sprintf(`<h1>Операционные системы</h1>
<div class="section"><h3 class="sectionname">Тема 1</h3>
  <li class="activity folder modtype_folder" id="module-77">
    <span class="instancename">Презентации</span>
    <div class="foldertree">
      <ul>
        <li><a href="/pluginfile.php/77/mod_folder/content/0/lec1.docx?forcedownload=1">lec1.docx</a></li>
        <li><a href="/pluginfile.php/77/mod_folder/content/0/lec2.docx">lec2.docx</a></li>
      </ul>
    </div>
  </li>
  <div class="activity">
    <a class="completion-icon" href="#done">✓</a>
    <a href="%s/mod/page/view.php?id=88"><span class="instancename">Конспект<span class="accesshide"> Страница</span></span></a>
  </div>
</div>`, serverURL)))
		case "/pluginfile.php/77/mod_folder/content/0/lec1.docx":
			w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
			w.Write(docx1)
		case "/pluginfile.php/77/mod_folder/content/0/lec2.docx":
			w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
			w.Write(docx2)
		case "/mod/page/view.php":
			w.Write([]byte(`<div id="region-main"><div class="no-overflow"><p>Конспект системных вызовов ядра Linux.</p></div></div>`))
		default:
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer server.Close()
	serverURL = server.URL

	c := Collector{sdoBase: server.URL, httpClient: server.Client()}
	items, err := c.StudyMaterials(context.Background(), "sess", 7)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(items) != 3 {
		t.Fatalf("expected 3 items (2 inline folder files + 1 page), got %d: %+v", len(items), items)
	}
	if items[0].Title != "lec1.docx" || items[0].Topic != "Тема 1" || !strings.Contains(items[0].Text, "виртуальную память") {
		t.Fatalf("unexpected first inline folder file: %+v", items[0])
	}
	if items[1].Title != "lec2.docx" || items[1].Topic != "Тема 1" || !strings.Contains(items[1].Text, "планировщик процессов CFS") {
		t.Fatalf("unexpected second inline folder file: %+v", items[1])
	}
	if items[2].ModID != "page-88" || items[2].Title != "Конспект" || !strings.Contains(items[2].Text, "системных вызовов") {
		t.Fatalf("expected multi-anchor discovery to find page-88 cleanly, got: %+v", items[2])
	}
}

func TestModPageStructuredHTMLAndCodeIndent(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/course/view.php":
			w.Write([]byte(`<h1>Программирование</h1><div class="section"><h3 class="sectionname">Python</h3>
<div class="activity"><a href="/mod/page/view.php?id=11">Синтаксис</a></div></div>`))
		case "/mod/page/view.php":
			w.Write([]byte(`<div id="region-main"><div class="no-overflow">
<h3>1. Функции и списки</h3>
<p>Функция в Python объявляется ключевым словом def.</p>
<ul>
  <li>Поддерживает аргументы по умолчанию</li>
  <li>Возвращает значение через return</li>
</ul>
<table>
  <tr><th>Тип</th><th>Изменяемость</th></tr>
  <tr><td>list</td><td>Да</td></tr>
  <tr><td>tuple</td><td>Нет</td></tr>
</table>
<pre><code>def factorial(n):
    if n &lt;= 1:
        return 1
    return n * factorial(n - 1)</code></pre>
<pre><code>services:
  web:
    image: nginx:alpine</code></pre>
</div></div>`))
		default:
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer server.Close()

	c := Collector{sdoBase: server.URL, httpClient: server.Client()}
	items, err := c.StudyMaterials(context.Background(), "sess", 1)
	if err != nil || len(items) != 1 {
		t.Fatalf("expected 1 item, got %d err=%v", len(items), err)
	}
	txt := items[0].Text
	expectedFragments := []string{
		"1. Функции и списки\nФункция в Python объявляется ключевым словом def.",
		"- Поддерживает аргументы по умолчанию\n- Возвращает значение через return",
		"Тип | Изменяемость\nlist | Да\ntuple | Нет",
		"def factorial(n):\n    if n <= 1:\n        return 1\n    return n * factorial(n - 1)",
		"services:\n  web:\n    image: nginx:alpine",
	}
	for _, frag := range expectedFragments {
		if !strings.Contains(txt, frag) {
			t.Fatalf("expected structured fragment:\n%q\nnot found in:\n%s", frag, txt)
		}
	}
}

func TestModBookChapterDedupBlockTOCAndMedia(t *testing.T) {
	ch2Docx := buildZipBytes(t, map[string]string{
		"word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Вложение второй главы про балансировку.</w:t></w:r></w:p></w:body></w:document>`,
	})

	ch1Fetches := 0
	ch2Fetches := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/course/view.php":
			w.Write([]byte(`<h1>Алгоритмы</h1><div class="section"><h3 class="sectionname">Деревья</h3>
<div class="activity"><a href="/mod/book/view.php?id=9">Учебник</a></div></div>`))
		case "/mod/book/view.php":
			chID := r.URL.Query().Get("chapterid")
			switch chID {
			case "", "10":
				if chID == "10" {
					ch1Fetches++
				}
				w.Write([]byte(`
<div class="block_book_toc">
  <ul>
    <li><a class="active" href="/mod/book/view.php?id=9&chapterid=10">Введение в деревья</a></li>
    <li><a href="/mod/book/view.php?id=9&chapterid=20">АВЛ-деревья</a></li>
    <li><a href="/mod/book/view.php?id=9&chapterid=20&ref=nav">АВЛ-деревья (дубль)</a></li>
    <li><a href="view.php?id=9&chapterid=30">Красно-чёрные деревья</a></li>
  </ul>
</div>
<div class="book_content"><h3>Введение в деревья</h3><p>Корень не имеет родителя.</p></div>`))
			case "20":
				ch2Fetches++
				w.Write([]byte(`<div class="book_content"><h3>АВЛ-деревья</h3><p>Разница высот поддеревьев не превышает 1.</p><a href="/pluginfile.php/9/mod_book/chapter/20/avl.docx">avl.docx</a></div>`))
			case "30":
				w.Write([]byte(`<div class="book_content"><h3>Красно-чёрные деревья</h3><p>Каждый узел окрашен в красный или чёрный цвет.</p></div>`))
			default:
				t.Errorf("unexpected chapterid: %s", chID)
			}
		case "/pluginfile.php/9/mod_book/chapter/20/avl.docx":
			w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
			w.Write(ch2Docx)
		default:
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer server.Close()

	c := Collector{sdoBase: server.URL, httpClient: server.Client()}
	items, err := c.StudyMaterials(context.Background(), "sess", 9)
	if err != nil || len(items) != 1 {
		t.Fatalf("expected 1 book item, got %d err=%v", len(items), err)
	}
	if ch1Fetches != 0 {
		t.Fatalf("chapter 1 must NOT be refetched when already active, got %d refetches", ch1Fetches)
	}
	if ch2Fetches != 1 {
		t.Fatalf("chapterid=20 must be deduplicated to 1 fetch, got %d", ch2Fetches)
	}
	txt := items[0].Text
	for _, want := range []string{
		"[Глава: Введение в деревья]",
		"Корень не имеет родителя.",
		"[Глава: АВЛ-деревья]",
		"Разница высот поддеревьев не превышает 1.",
		"Вложение второй главы про балансировку.",
		"[Глава: Красно-чёрные деревья]",
		"окрашен в красный или чёрный цвет",
	} {
		if !strings.Contains(txt, want) {
			t.Fatalf("expected %q in book text, got:\n%s", want, txt)
		}
	}
	if strings.Count(txt, "Корень не имеет родителя.") != 1 {
		t.Fatalf("chapter 1 content duplicated in book text:\n%s", txt)
	}
}

func TestModResourceHTMLWrapperAndCaseInsensitiveContentType(t *testing.T) {
	docxBytes := buildZipBytes(t, map[string]string{
		"word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Конспект из встроенного iframe ресурса.</w:t></w:r></w:p></w:body></w:document>`,
	})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/course/view.php":
			w.Write([]byte(`<h1>Сети</h1><div class="section"><h3 class="sectionname">Уровень 3</h3>
<div class="activity"><a href="/mod/resource/view.php?id=33">Слайды IP</a></div></div>`))
		case "/mod/resource/view.php":
			w.Header().Set("Content-Type", "Text/HTML; charset=UTF-8")
			w.Write([]byte(`<div class="resourcecontent"><iframe src="/pluginfile.php/33/mod_resource/content/1/ip.docx"></iframe></div>`))
		case "/pluginfile.php/33/mod_resource/content/1/ip.docx":
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Write(docxBytes)
		default:
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer server.Close()

	c := Collector{sdoBase: server.URL, httpClient: server.Client()}
	items, err := c.StudyMaterials(context.Background(), "sess", 33)
	if err != nil || len(items) != 1 {
		t.Fatalf("expected 1 resource item, got %d err=%v", len(items), err)
	}
	if !strings.Contains(items[0].Text, "Конспект из встроенного iframe ресурса") {
		t.Fatalf("expected iframe resource decoded, got: %q", items[0].Text)
	}
}

func TestStudyMaterialsPropagatesErrSessionExpiredOnSSORedirect(t *testing.T) {
	// Case 1: Redirect to sso.mirea.ru on course page
	srvCourseSSO := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "https://sso.mirea.ru/realms/mirea/protocol/openid-connect/auth?client_id=moodle", http.StatusFound)
	}))
	defer srvCourseSSO.Close()

	c1 := Collector{sdoBase: srvCourseSSO.URL, httpClient: srvCourseSSO.Client()}
	if _, err := c1.StudyMaterials(context.Background(), "expired", 1); !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("expected ErrSessionExpired on course SSO redirect, got: %v", err)
	}

	// Case 2: Course page succeeds, but resource attachment redirects to sso.mirea.ru
	srvAttachSSO := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/course/view.php":
			w.Write([]byte(`<div class="section"><h3 class="sectionname">S1</h3>
<div class="activity"><a href="/mod/resource/view.php?id=5">Файл</a></div></div>`))
		case "/mod/resource/view.php":
			http.Redirect(w, r, "https://sso.mirea.ru/realms/mirea/protocol/openid-connect/auth", http.StatusFound)
		default:
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer srvAttachSSO.Close()

	c2 := Collector{sdoBase: srvAttachSSO.URL, httpClient: srvAttachSSO.Client()}
	if _, err := c2.StudyMaterials(context.Background(), "expired", 1); !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("expected ErrSessionExpired when attachment redirects to SSO, got: %v", err)
	}

	// Case 3: Linked media inside mod_page redirects to Moodle /login/index.php
	srvLinkedLogin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/course/view.php":
			w.Write([]byte(`<div class="section"><h3 class="sectionname">S1</h3>
<div class="activity"><a href="/mod/page/view.php?id=7">Страница</a></div></div>`))
		case "/mod/page/view.php":
			w.Write([]byte(`<div id="region-main"><div class="no-overflow"><p>Текст</p><a href="/pluginfile.php/7/mod_page/content/1/doc.docx">doc.docx</a></div></div>`))
		case "/pluginfile.php/7/mod_page/content/1/doc.docx":
			http.Redirect(w, r, "/login/index.php", http.StatusSeeOther)
		default:
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer srvLinkedLogin.Close()

	c3 := Collector{sdoBase: srvLinkedLogin.URL, httpClient: srvLinkedLogin.Client()}
	if _, err := c3.StudyMaterials(context.Background(), "expired", 1); !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("expected ErrSessionExpired when linkedMedia redirects to /login/index.php, got: %v", err)
	}
}

func TestModBookLimit30SeparateFromCourseModulesAndRuneLimit80k(t *testing.T) {
	// Build a 15-chapter book + a page with 35,000 runes (exceeds old 24k limit, fits in 80k)
	var tocBuilder strings.Builder
	tocBuilder.WriteString(`<div class="block_book_toc"><strong>Глава 1</strong>`)
	for i := 2; i <= 15; i++ {
		fmt.Fprintf(&tocBuilder, `<a href="/mod/book/view.php?id=100&chapterid=%d">Глава %d</a>`, i, i)
	}
	tocBuilder.WriteString(`</div>`)
	tocHTML := tocBuilder.String()

	longBody := strings.Repeat("А", 35000)
	overLimitBody := strings.Repeat("Б", 85000)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/course/view.php":
			w.Write([]byte(`<h1>Большой курс</h1><div class="section"><h3 class="sectionname">S1</h3>
<div class="activity"><a href="/mod/book/view.php?id=100">Большой учебник</a></div>
<div class="activity"><a href="/mod/page/view.php?id=101">Длинная лекция</a></div>
<div class="activity"><a href="/mod/page/view.php?id=102">Огромная лекция</a></div></div>`))
		case "/mod/book/view.php":
			ch := r.URL.Query().Get("chapterid")
			if ch == "" {
				w.Write([]byte(tocHTML + `<div class="book_content"><p>Текст главы 1.</p></div>`))
				return
			}
			w.Write([]byte(fmt.Sprintf(`<div class="book_content"><p>Уникальный текст главы %s.</p></div>`, ch)))
		case "/mod/page/view.php":
			if r.URL.Query().Get("id") == "101" {
				w.Write([]byte(`<div id="region-main"><div class="no-overflow"><p>` + longBody + `</p></div></div>`))
				return
			}
			w.Write([]byte(`<div id="region-main"><div class="no-overflow"><p>` + overLimitBody + `</p></div></div>`))
		default:
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer server.Close()

	c := Collector{sdoBase: server.URL, httpClient: server.Client()}
	items, err := c.StudyMaterials(context.Background(), "sess", 100)
	if err != nil || len(items) != 3 {
		t.Fatalf("expected 3 items, got %d err=%v", len(items), err)
	}
	if !strings.Contains(items[0].Text, "[Глава: Глава 15]") || !strings.Contains(items[0].Text, "Уникальный текст главы 15.") {
		t.Fatalf("expected 15th book chapter (>10 old limit) to be fetched, got len=%d", len(items[0].Text))
	}
	if gotRunes := len([]rune(items[1].Text)); gotRunes != 35000 {
		t.Fatalf("expected 35000 runes preserved (above old 24k limit), got %d", gotRunes)
	}
	if gotRunes := len([]rune(items[2].Text)); gotRunes != maxMaterialRunes {
		t.Fatalf("expected oversized material capped at %d runes, got %d", maxMaterialRunes, gotRunes)
	}
}
