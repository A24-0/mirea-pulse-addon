package sdo

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestStudyMaterials(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/course/view.php":
			w.Write([]byte(`<div class="section"><h3 class="sectionname">Хранение</h3>
 <div class="activity"><a href="/mod/page/view.php?id=1">Лекция</a></div>
 <div class="activity"><a href="/mod/assign/view.php?id=2">Практика</a></div>
 <div class="activity"><a href="/mod/resource/view.php?id=3">Дополнение</a><p class="contentafterlink">Пример из описания</p></div>
 <div class="activity hidden"><a href="/mod/page/view.php?id=4">Недоступно</a></div>
 <div class="activity"><a href="https://other.invalid/mod/page/view.php?id=8">Внешняя</a></div></div>`))
		case "/mod/resource/view.php":
			http.Redirect(w, r, "/pluginfile.php/1/movie.vtt", 302)
		case "/pluginfile.php/1/movie.vtt":
			w.Write([]byte("WEBVTT\n\n00:00.000 --> 00:01.000\nВидеолекция"))
		case "/mod/page/view.php":
			w.Write([]byte(`<div id="region-main"><div class="no-overflow">Индекс ускоряет поиск строк в таблице.</div></div>`))
		case "/mod/assign/view.php":
			w.Write([]byte(`<div id="intro">Сравните планы выполнения запросов до и после добавления индекса.</div>`))
		default:
			t.Error(r.URL.Path)
		}
	}))
	defer server.Close()
	c := Collector{sdoBase: server.URL, httpClient: server.Client()}
	items, err := c.StudyMaterials(context.Background(), "test", 1)
	if err != nil || len(items) != 3 || !strings.Contains(items[0].Text, "Индекс") || !strings.Contains(items[1].Text, "планы") || !strings.Contains(items[2].Text, "Видеолекция") || strings.Contains(items[2].Text, "-->") {
		t.Fatal(items, err)
	}
}
