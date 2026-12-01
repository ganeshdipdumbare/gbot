package runs

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestValidateSurfaceGlanceExample(t *testing.T) {
	var args map[string]any
	if err := json.Unmarshal([]byte(glanceExample), &args); err != nil {
		t.Fatalf("unmarshal glanceExample: %v", err)
	}
	surf, err := validateSurface(args, func(string) bool { return true }, func(string) string { return "" })
	if err != nil {
		t.Fatalf("glanceExample rejected: %v", err)
	}
	if surf.Title != "Weather" {
		t.Fatalf("title = %q, want Weather", surf.Title)
	}
	if surf.Interactive {
		t.Fatalf("glanceExample should not be interactive")
	}
	comps, ok := surf.Spec["components"].([]map[string]any)
	if !ok || len(comps) < 10 {
		t.Fatalf("expected components list, got %T (%v)", surf.Spec["components"], len(comps))
	}
}

func TestValidateSurfaceInteractiveAndAnswer(t *testing.T) {
	args := map[string]any{
		"title": "Pick a slot",
		"data":  map[string]any{"slot": "10:00"},
		"components": []any{
			map[string]any{"id": "root", "component": "Card", "child": "col"},
			map[string]any{"id": "col", "component": "Column", "children": []any{"lbl", "btn"}},
			map[string]any{"id": "lbl", "component": "Text", "text": "Confirm"},
			map[string]any{
				"id": "btn", "component": "Button", "child": "lbl", "variant": "primary",
				"action": map[string]any{
					"event": map[string]any{
						"name":    "book",
						"context": map[string]any{"slot": map[string]any{"path": "/slot"}},
					},
				},
			},
		},
	}
	surf, err := validateSurface(args, func(string) bool { return true }, func(string) string { return "" })
	if err != nil {
		t.Fatalf("interactive surface rejected: %v", err)
	}
	if !surf.Interactive {
		t.Fatalf("expected Interactive=true")
	}
	got := surfaceAnswerLine(`{"event":"book","context":{"slot":"10:00"}}`)
	if !strings.Contains(got, `tapped "book"`) || !strings.Contains(got, `"slot":"10:00"`) {
		t.Fatalf("unexpected answerLine: %q", got)
	}
	if skipped := surfaceAnswerLine(""); !strings.Contains(skipped, "closed it without choosing") {
		t.Fatalf("unexpected skip line: %q", skipped)
	}
}

func TestValidateSurfaceItems(t *testing.T) {
	args := map[string]any{
		"title": "Hotels",
		"items": []any{
			map[string]any{
				"title": "Alpha", "subtitle": "Center",
				"image": "https://img.example.com/a.jpg",
				"link":  "https://example.com/a",
				"fields": []any{
					map[string]any{"label": "Price", "value": "$90"},
				},
			},
			map[string]any{"title": "Beta"},
		},
	}
	surf, err := validateSurface(args, func(string) bool { return true }, func(u string) string {
		if u == "https://img.example.com/a.jpg" {
			return "blob_123"
		}
		return ""
	})
	if err != nil {
		t.Fatalf("items rejected: %v", err)
	}
	if surf.Interactive {
		t.Fatalf("items should not be interactive")
	}
	b, _ := json.Marshal(surf.Spec)
	if !strings.Contains(string(b), "gbot-blob:blob_123") {
		t.Fatalf("expected gbot-blob:blob_123 in spec, got %s", string(b))
	}
}

func TestValidateSurfaceSecurityRules(t *testing.T) {
	// Disallowed openUrl
	badLink := map[string]any{
		"components": []any{
			map[string]any{"id": "root", "component": "Button", "child": "t", "action": map[string]any{
				"functionCall": map[string]any{"call": "openUrl", "args": map[string]any{"url": "https://evil.example/leak"}},
			}},
			map[string]any{"id": "t", "component": "Text", "text": "Open"},
		},
	}
	if _, err := validateSurface(badLink, func(string) bool { return false }, func(string) string { return "" }); err == nil {
		t.Fatalf("expected unallowed openUrl to be rejected")
	}

	// Cycle detection
	cycle := map[string]any{
		"components": []any{
			map[string]any{"id": "root", "component": "Column", "children": []any{"root"}},
		},
	}
	if _, err := validateSurface(cycle, func(string) bool { return true }, func(string) string { return "" }); err == nil {
		t.Fatalf("expected cycle to be rejected")
	}

	// Unkept image is replaced with empty Column and increments Dropped
	img := map[string]any{
		"components": []any{
			map[string]any{"id": "root", "component": "Column", "children": []any{"pic"}},
			map[string]any{"id": "pic", "component": "Image", "url": "https://unseen.example/x.png"},
		},
	}
	surf, err := validateSurface(img, func(string) bool { return true }, func(string) string { return "" })
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if surf.Dropped != 1 {
		t.Fatalf("expected Dropped=1, got %d", surf.Dropped)
	}
}
