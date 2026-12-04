package api_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"gbot/internal/api"
	"gbot/internal/models"
	"gbot/internal/runs"
	"gbot/internal/store"
)

func TestUploadAndSendAttachment(t *testing.T) {
	dsn := testDB(t)
	ctx := context.Background()
	st, err := store.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	cat := models.NewCatalog("http://127.0.0.1:1")
	cat.Extra = []models.Model{{ID: "mock:test", Provider: "mock", Tools: false}}
	hub := runs.NewHub()
	rt, err := runs.New(runs.Config{DatabaseURL: dsn, OllamaHost: cat.OllamaHost, MaxSteps: 2, SessionKey: []byte("test-session-key")}, st, hub, cat, log)
	if err != nil {
		t.Fatal(err)
	}
	defer rt.Close()
	srv := httptest.NewServer((&api.Server{Store: st, Runtime: rt, Hub: hub, Models: cat, Log: log, AllowSignup: true}).Handler())
	defer srv.Close()

	c := newClient(t, srv.URL)
	c.do("POST", "/api/auth/signup", map[string]string{"email": "attach@example.com", "password": "long-enough-pw"}, nil)
	var bot store.Bot
	if code := c.do("POST", "/api/bots", map[string]any{"name": "Pip", "model": "mock:test"}, &bot); code != 201 {
		t.Fatalf("create bot: %d", code)
	}

	png, _ := base64.StdEncoding.DecodeString(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
	var meta struct {
		Blob string `json:"blob"`
		Mime string `json:"mime"`
		Kind string `json:"kind"`
		Name string `json:"name"`
	}
	if code := c.upload("/api/attachments", "pixel.png", "image/png", png, &meta); code != 201 {
		t.Fatalf("upload: %d", code)
	}
	if meta.Blob == "" || meta.Kind != "image" || meta.Mime != "image/png" {
		t.Fatalf("meta: %+v", meta)
	}

	var msg store.Message
	if code := c.do("POST", "/api/bots/"+bot.ID+"/messages", map[string]any{
		"text":        "what's in this?",
		"attachments": []string{meta.Blob},
	}, &msg); code != 201 {
		t.Fatalf("send: %d", code)
	}
	atts, _ := msg.Data["attachments"].([]any)
	if len(atts) != 1 {
		t.Fatalf("message attachments: %+v", msg.Data)
	}

	// Empty file rejected.
	if code := c.upload("/api/attachments", "empty.txt", "text/plain", nil, nil); code != 400 {
		t.Fatalf("empty upload want 400 got %d", code)
	}

	// Foreign blob id must fail.
	if code := c.do("POST", "/api/bots/"+bot.ID+"/messages", map[string]any{
		"text": "hi", "attachments": []string{"00000000-0000-0000-0000-000000000000"},
	}, nil); code != 400 {
		t.Fatalf("foreign blob want 400 got %d", code)
	}

	// More than 4 attachments rejected.
	ids := []string{meta.Blob, meta.Blob, meta.Blob, meta.Blob, meta.Blob}
	if code := c.do("POST", "/api/bots/"+bot.ID+"/messages", map[string]any{
		"text": "hi", "attachments": ids,
	}, nil); code != 400 {
		t.Fatalf("too many attachments want 400 got %d", code)
	}
}

func (c *client) upload(path, filename, contentType string, data []byte, out any) int {
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	part, err := w.CreateFormFile("file", filename)
	if err != nil {
		c.t.Fatal(err)
	}
	if _, err := part.Write(data); err != nil {
		c.t.Fatal(err)
	}
	_ = w.Close()
	req, _ := http.NewRequest("POST", c.base+path, &buf)
	req.Header.Set("Content-Type", w.FormDataContentType())
	req.Header.Set("X-GBot", "1")
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		_ = json.NewDecoder(res.Body).Decode(out)
	}
	return res.StatusCode
}
