package sdo

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"

	"golang.org/x/net/html"
)

var cues = regexp.MustCompile(`(?m)^(WEBVTT.*|[0-9]+|.*-->.*)\r?$`)

func decodeMaterial(ctx context.Context, data []byte, kind string) string {
	if strings.Contains(kind, "vtt") || strings.HasPrefix(string(data[:min(len(data), 16)]), "WEBVTT") {
		return cues.ReplaceAllString(string(data), " ")
	}
	pdf := strings.HasPrefix(string(data[:min(len(data), 5)]), "%PDF-")
	if !pdf && !strings.HasPrefix(kind, "video/") {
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
			cmd = exec.CommandContext(ctx, "pdftotext", "-l", "20", file.Name(), "-")
		}
	} else {
		cmd = exec.CommandContext(ctx, "ffmpeg", "-nostdin", "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm", "-i", file.Name(), "-map", "0:s:0", "-f", "webvtt", "pipe:1")
	}
	out, err := cmd.Output()
	if !pdf && (err != nil || len(out) == 0) && os.Getenv("PULSE_WHISPER_MODEL") != "" {
		return transcribe(ctx, file.Name())
	}
	if err != nil {
		return ""
	}
	if !pdf {
		return cues.ReplaceAllString(string(out), " ")
	}
	return string(out)
}

func (c *Collector) attachment(ctx context.Context, session, raw string, depth int) string {
	if depth > 2 {
		return ""
	}
	base, err := url.Parse(c.sdoBase)
	if err != nil {
		return ""
	}
	u, err := base.Parse(raw)
	if err != nil || u.Scheme != base.Scheme || u.Host != base.Host || u.User != nil || !(strings.HasPrefix(u.Path, "/pluginfile.php/") || modulePath.MatchString(u.RequestURI())) {
		return ""
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", u.String(), nil)
	if err != nil {
		return ""
	}
	req.AddCookie(&http.Cookie{Name: "MoodleSession", Value: session})
	client := *c.httpClient
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		if loc, err := resp.Location(); err == nil {
			return c.attachment(ctx, session, loc.String(), depth+1)
		}
	}
	const limit = 32 << 20
	if resp.StatusCode != 200 || resp.ContentLength > limit {
		return ""
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(data) > limit {
		return ""
	}
	kind := resp.Header.Get("Content-Type")
	if strings.Contains(kind, "html") {
		doc, err := html.Parse(strings.NewReader(string(data)))
		if err == nil {
			return c.linkedMedia(ctx, session, doc, depth+1)
		}
		return ""
	}
	if strings.HasSuffix(strings.ToLower(u.Path), ".vtt") {
		kind = "text/vtt"
	}
	return decodeMaterial(ctx, data, kind)
}

func (c *Collector) linkedMedia(ctx context.Context, session string, doc *html.Node, depth int) string {
	var links []string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if len(links) >= 4 {
			return
		}
		for _, key := range []string{"src", "data", "href"} {
			v := attrVal(n, key)
			path := strings.ToLower(strings.Split(v, "?")[0])
			if strings.Contains(path, "/pluginfile.php/") && (strings.HasSuffix(path, ".vtt") || strings.HasSuffix(path, ".pdf") || strings.HasSuffix(path, ".mp4") || strings.HasSuffix(path, ".webm")) {
				if strings.HasSuffix(path, ".vtt") {
					links = append([]string{v}, links...)
				} else {
					links = append(links, v)
				}
			}
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			walk(ch)
		}
	}
	walk(doc)
	for _, link := range links {
		if s := c.attachment(ctx, session, link, depth); strings.TrimSpace(s) != "" {
			return s
		}
	}
	return ""
}

func transcribe(ctx context.Context, path string) string {
	dir, err := os.MkdirTemp("", "pulse-audio-*")
	if err != nil {
		return ""
	}
	defer os.RemoveAll(dir)
	wav := dir + "/audio.wav"
	convert := exec.CommandContext(ctx, "ffmpeg", "-nostdin", "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm", "-i", path, "-t", "120", "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav)
	if convert.Run() != nil {
		return ""
	}
	speech := exec.CommandContext(ctx, "whisper-cli", "-m", os.Getenv("PULSE_WHISPER_MODEL"), "-l", "ru", "-nt", "-f", wav)
	text, err := speech.Output()
	if err != nil {
		return ""
	}
	return string(text)
}
