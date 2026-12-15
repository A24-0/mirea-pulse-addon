package sdo

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"time"

	"golang.org/x/net/html"
)

type Material struct {
	Title string `json:"title"`
	Topic string `json:"topic"`
	URL   string `json:"url"`
	Text  string `json:"text"`
}

var modulePath = regexp.MustCompile(`^/mod/(assign|page|book|lesson|resource|folder)/view\.php\?id=([0-9]+)(&.*|#.*)?$`)

func courseMaterials(body, base string) []Material {
	doc, err := html.Parse(strings.NewReader(body))
	if err != nil {
		return nil
	}
	seen := map[string]bool{}
	items := []Material{}
	var visit func(*html.Node, string)
	visit = func(n *html.Node, topic string) {
		if n.Type == html.ElementNode {
			if hasClass(n, "hidden") || hasClass(n, "dimmed") || attrVal(n, "aria-hidden") == "true" {
				return
			}
			if hasClass(n, "section") {
				topic = extractSectionName(n)
			}
			if hasClass(n, "activity") {
				link := findFirstAnchor(n)
				if link == nil {
					return
				}
				path := strings.TrimPrefix(attrVal(link, "href"), base)
				match := modulePath.FindStringSubmatch(path)
				if match == nil || seen[match[2]] {
					return
				}
				seen[match[2]] = true
				title := strings.Join(strings.Fields(extractInstanceName(link)), " ")
				if title == "" {
					title = strings.Join(strings.Fields(nodeText(link)), " ")
				}
				if title == "" {
					return
				}
				if topic == "" {
					topic = title
				}
				intro := strings.Join(extractIntroLines(n), " ")
				if intro == "" {
					intro = findTextByClass(n, "contentafterlink")
				}
				items = append(items, Material{title, topic, base + "/mod/" + match[1] + "/view.php?id=" + match[2], intro})
				return
			}
		}
		for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
			visit(ch, topic)
		}
	}
	visit(doc, "")
	return items
}

func (c *Collector) StudyMaterials(ctx context.Context, session string, id int64) ([]Material, error) {
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	body, err := c.fetchHTML(ctx, fmt.Sprintf("%s/course/view.php?id=%d", c.sdoBase, id), session)
	if err != nil {
		return nil, err
	}
	items := courseMaterials(body, c.sdoBase)
	fetches := 0
	for i, m := range items {
		if fetches < 12 && ctx.Err() == nil {
			if strings.Contains(m.URL, "/resource/") || strings.Contains(m.URL, "/folder/") {
				fetches++
				items[i].Text += " " + c.attachment(ctx, session, m.URL, 0)
			} else {
				fetches++
				content, err := c.fetchHTML(ctx, m.URL, session)
				if err == nil {
					doc, err := html.Parse(strings.NewReader(content))
					if err == nil {
						detail := strings.Join(extractIntroLines(doc), " ") + " " + c.linkedMedia(ctx, session, doc, 0)
						for _, cls := range []string{"book_content", "page-content", "lesson-content"} {
							if node := findFirstByClass(doc, cls); node != nil {
								detail += " " + nodeText(node)
							}
						}
						if strings.Contains(m.URL, "/page/") {
							if main := findByID(doc, "region-main"); main != nil {
								if node := findFirstByClass(main, "no-overflow"); node != nil {
									detail += " " + nodeText(node)
								}
							}
						}
						if len(detail) > len(m.Text) {
							items[i].Text = detail
						}
					}
				}
			}
		}
		txt := []rune(strings.Join(strings.Fields(items[i].Text), " "))
		if len(txt) > 6000 {
			txt = txt[:6000]
		}
		items[i].Text = string(txt)
	}
	return items, nil
}
