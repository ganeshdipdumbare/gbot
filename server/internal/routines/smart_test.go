package routines

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"gbot/internal/store"
)

func TestInQuietHours(t *testing.T) {
	// Overnight quiet hours: 22:00 to 08:00 UTC.
	night := time.Date(2026, 12, 3, 23, 30, 0, 0, time.UTC)
	in, resume := InQuietHours(night, 22, 8, "UTC")
	if !in {
		t.Fatal("23:30 should be inside 22-8 quiet hours")
	}
	want := time.Date(2026, 12, 4, 8, 0, 0, 0, time.UTC)
	if !resume.Equal(want) {
		t.Fatalf("resume=%v, want %v", resume, want)
	}

	day := time.Date(2026, 12, 3, 14, 0, 0, 0, time.UTC)
	if in, _ := InQuietHours(day, 22, 8, "UTC"); in {
		t.Fatal("14:00 should not be inside 22-8 quiet hours")
	}
}

func TestLateRunNotice(t *testing.T) {
	due := time.Date(2026, 12, 3, 8, 0, 0, 0, time.UTC)
	r := &store.Routine{Name: "Price watch", Kind: "schedule", Schedule: "0 * * * *", NextRunAt: &due}

	// Within 10 minutes: no notice.
	if got := LateRunNotice(r, due.Add(5*time.Minute)); got != "" {
		t.Fatalf("expected no notice within 10m, got %q", got)
	}

	// 3 hours late: 3 intermediate hourly runs skipped (9:00, 10:00, 11:00).
	got := LateRunNotice(r, due.Add(3*time.Hour+5*time.Minute))
	if !strings.Contains(got, "ran late") || !strings.Contains(got, "3 earlier run(s) skipped") {
		t.Fatalf("unexpected late notice: %q", got)
	}
}

func TestCheckURLChanged(t *testing.T) {
	body := "price: $1200"
	etag := `"v1"`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("If-None-Match") == etag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("ETag", etag)
		_, _ = w.Write([]byte(body))
	}))
	defer srv.Close()

	changed, gotETag, gotHash, err := CheckURLChanged(context.Background(), srv.Client(), srv.URL, "", "")
	if err != nil || !changed || gotETag != etag || gotHash == "" {
		t.Fatalf("first check should detect content: changed=%v etag=%q hash=%q err=%v", changed, gotETag, gotHash, err)
	}

	// Second check with same ETag returns 304 -> unchanged (skip LLM).
	changed, _, _, err = CheckURLChanged(context.Background(), srv.Client(), srv.URL, gotETag, gotHash)
	if err != nil || changed {
		t.Fatalf("expected unchanged on 304: changed=%v err=%v", changed, err)
	}

	// Same body without ETag still detects unchanged via SHA-256 hash.
	changed, _, _, err = CheckURLChanged(context.Background(), srv.Client(), srv.URL, "", gotHash)
	if err != nil || changed {
		t.Fatalf("expected unchanged on matching hash: changed=%v err=%v", changed, err)
	}

	// Changed body triggers run.
	body = "price: $1500"
	etag = `"v2"`
	changed, _, _, err = CheckURLChanged(context.Background(), srv.Client(), srv.URL, `"v1"`, gotHash)
	if err != nil || !changed {
		t.Fatalf("expected changed when price updated: changed=%v err=%v", changed, err)
	}

	// Redirects (3xx) and errors (4xx/5xx) must return an error and never be
	// cached as "unchanged".
	for _, code := range []int{http.StatusMovedPermanently, http.StatusInternalServerError} {
		errSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Location", "https://example.com/new")
			w.WriteHeader(code)
			_, _ = w.Write([]byte("moved or error"))
		}))
		ch, _, _, err := CheckURLChanged(context.Background(), errSrv.Client(), errSrv.URL, "", "")
		errSrv.Close()
		if err == nil || !ch {
			t.Fatalf("status %d: expected error and changed=true, got changed=%v err=%v", code, ch, err)
		}
	}
}
