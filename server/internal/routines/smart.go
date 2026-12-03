package routines

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"gbot/internal/cron"
	"gbot/internal/netguard"
	"gbot/internal/store"
)

const (
	lateRunThreshold = 10 * time.Minute
	maxSkippedCount  = 100
	precheckMaxBytes = 512 * 1024
)

// InQuietHours reports whether now falls inside [startHour, endHour) in tz,
// and returns the next instant when quiet hours end.
func InQuietHours(now time.Time, startHour, endHour int, tz string) (bool, time.Time) {
	if startHour < 0 || startHour > 23 || endHour < 0 || endHour > 23 || startHour == endHour {
		return false, time.Time{}
	}
	loc, err := time.LoadLocation(tz)
	if err != nil || loc == nil {
		loc = time.UTC
	}
	local := now.In(loc)
	h := local.Hour()

	var inside bool
	if startHour < endHour {
		inside = h >= startHour && h < endHour
	} else {
		// Overnight window, e.g. 22 -> 8.
		inside = h >= startHour || h < endHour
	}
	if !inside {
		return false, time.Time{}
	}

	resume := time.Date(local.Year(), local.Month(), local.Day(), endHour, 0, 0, 0, loc)
	if !resume.After(local) {
		resume = resume.AddDate(0, 0, 1)
	}
	return true, resume.UTC()
}

// LateRunNotice returns a server-generated notice when a scheduled routine
// runs more than 10 minutes past its due time (e.g. after sleep or downtime),
// including how many scheduled ticks were skipped in between.
func LateRunNotice(r *store.Routine, now time.Time) string {
	if r == nil || r.Kind != "schedule" || r.NextRunAt == nil {
		return ""
	}
	due := *r.NextRunAt
	if now.Sub(due) <= lateRunThreshold {
		return ""
	}
	skipped := 0
	if sc, err := cron.Parse(r.Schedule); err == nil {
		t := due
		for skipped < maxSkippedCount {
			nxt := sc.Next(t)
			if nxt.IsZero() || !nxt.Before(now) {
				break
			}
			skipped++
			t = nxt
		}
	}
	var b strings.Builder
	fmt.Fprintf(&b, "[Notice: Routine %q ran late — due %s, started %s.",
		r.Name, due.UTC().Format(time.RFC822), now.UTC().Format(time.RFC822))
	if skipped >= maxSkippedCount {
		b.WriteString(" 100 or more earlier runs were skipped while offline.]")
	} else if skipped > 0 {
		fmt.Fprintf(&b, " %d earlier run(s) skipped while offline.]", skipped)
	} else {
		b.WriteString("]")
	}
	return b.String()
}

var precheckClient = netguard.Client(10 * time.Second)

// CheckURLChanged fetches rawURL with SSRF protection and compares its ETag
// and SHA-256 body hash against the previous run. When unchanged, callers can
// skip invoking the LLM completely.
func CheckURLChanged(ctx context.Context, client *http.Client, rawURL, lastETag, lastHash string) (changed bool, newETag, newHash string, err error) {
	if client == nil {
		client = precheckClient
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return true, lastETag, lastHash, err
	}
	if lastETag != "" {
		req.Header.Set("If-None-Match", lastETag)
	}
	resp, err := client.Do(req)
	if err != nil {
		return true, lastETag, lastHash, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotModified {
		return false, lastETag, lastHash, nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return true, lastETag, lastHash, fmt.Errorf("precheck returned HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, precheckMaxBytes))
	if err != nil {
		return true, lastETag, lastHash, err
	}
	sum := sha256.Sum256(body)
	h := hex.EncodeToString(sum[:])
	etag := strings.TrimSpace(resp.Header.Get("ETag"))
	if lastHash != "" && h == lastHash {
		return false, etag, h, nil
	}
	return true, etag, h, nil
}
