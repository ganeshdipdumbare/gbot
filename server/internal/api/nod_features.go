package api

import (
	"encoding/csv"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"gbot/internal/runs"
	"gbot/internal/store"
)

func (s *Server) routesNod(mux *http.ServeMux) {
	// Usage, spending limits, routine forecasts, and CSV export.
	mux.Handle("GET /api/usage", s.authed(s.getUsage))
	mux.Handle("PUT /api/usage/limits", s.authed(s.setUsageLimits))
	mux.Handle("GET /api/usage/export", s.authed(s.exportUsageCSV))

	// Quiet hours for background routines.
	mux.Handle("GET /api/settings/quiet-hours", s.authed(s.getQuietHours))
	mux.Handle("PUT /api/settings/quiet-hours", s.authed(s.setQuietHours))

	// Bot memory inspection, editing, archiving, and provenance.
	mux.Handle("GET /api/bots/{id}/memory", s.authed(s.listBotMemory))
	mux.Handle("POST /api/bots/{id}/memory", s.authed(s.addBotMemory))
	mux.Handle("PATCH /api/bots/{id}/memory/{key}", s.authed(s.updateBotMemory))
	mux.Handle("DELETE /api/bots/{id}/memory/{key}", s.authed(s.deleteBotMemory))
}

func (s *Server) getUsage(w http.ResponseWriter, r *http.Request) {
	sum, err := s.Store.UsageSummaryFor(r.Context(), userFrom(r).ID, time.Now())
	if err != nil {
		writeErr(w, 500, "could not load usage")
		return
	}
	writeJSON(w, 200, sum)
}

func (s *Server) setUsageLimits(w http.ResponseWriter, r *http.Request) {
	var body struct {
		MonthlyLimitUSD *float64 `json:"monthlyLimitUsd"`
		TaskCheckinUSD  *float64 `json:"taskCheckinUsd"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.MonthlyLimitUSD != nil && *body.MonthlyLimitUSD < 0 {
		writeErr(w, 400, "monthly limit must be zero or positive")
		return
	}
	if body.TaskCheckinUSD != nil && *body.TaskCheckinUSD < 0 {
		writeErr(w, 400, "task check-in limit must be zero or positive")
		return
	}
	if body.MonthlyLimitUSD != nil && *body.MonthlyLimitUSD == 0 {
		body.MonthlyLimitUSD = nil
	}
	if body.TaskCheckinUSD != nil && *body.TaskCheckinUSD == 0 {
		body.TaskCheckinUSD = nil
	}
	if err := s.Store.SetUsageLimits(r.Context(), userFrom(r).ID, body.MonthlyLimitUSD, body.TaskCheckinUSD); err != nil {
		writeErr(w, 500, "could not save usage limits")
		return
	}
	writeJSON(w, 200, store.UsageLimits{MonthlyLimitUSD: body.MonthlyLimitUSD, TaskCheckinUSD: body.TaskCheckinUSD})
}

func (s *Server) exportUsageCSV(w http.ResponseWriter, r *http.Request) {
	rows, err := s.Store.ListUsageForExport(r.Context(), userFrom(r).ID, 5000)
	if err != nil {
		writeErr(w, 500, "could not export usage")
		return
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="gbot-usage.csv"`)
	cw := csv.NewWriter(w)
	_ = cw.Write([]string{"timestamp", "source", "model", "input_tokens", "output_tokens", "cost_usd", "bot_id", "routine_id", "run_id"})
	for _, rec := range rows {
		_ = cw.Write([]string{
			rec.CreatedAt.UTC().Format(time.RFC3339),
			rec.Source,
			rec.Model,
			strconv.Itoa(rec.InputTokens),
			strconv.Itoa(rec.OutputTokens),
			fmt.Sprintf("%.6f", rec.CostUSD),
			rec.BotID,
			rec.RoutineID,
			rec.RunID,
		})
	}
	cw.Flush()
}

func (s *Server) getQuietHours(w http.ResponseWriter, r *http.Request) {
	qh, err := s.Store.GetQuietHours(r.Context(), userFrom(r).ID)
	if err != nil {
		writeErr(w, 500, "could not load quiet hours")
		return
	}
	writeJSON(w, 200, qh)
}

func (s *Server) setQuietHours(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Start    *int   `json:"quietStart"`
		End      *int   `json:"quietEnd"`
		Timezone string `json:"timezone"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.Start != nil && (*body.Start < 0 || *body.Start > 23) {
		writeErr(w, 400, "quietStart must be between 0 and 23")
		return
	}
	if body.End != nil && (*body.End < 0 || *body.End > 23) {
		writeErr(w, 400, "quietEnd must be between 0 and 23")
		return
	}
	tz := strings.TrimSpace(body.Timezone)
	if tz == "" {
		tz = "UTC"
	}
	if _, err := time.LoadLocation(tz); err != nil {
		writeErr(w, 400, "unknown IANA timezone")
		return
	}
	if err := s.Store.SetQuietHours(r.Context(), userFrom(r).ID, body.Start, body.End, tz); err != nil {
		writeErr(w, 500, "could not save quiet hours")
		return
	}
	writeJSON(w, 200, store.QuietHours{Start: body.Start, End: body.End, Timezone: tz})
}

func botMemoryNS(b *store.Bot, userID string) string { return runs.MemoryNamespace(b, userID) }

func (s *Server) listBotMemory(w http.ResponseWriter, r *http.Request) {
	b := s.bot(w, r)
	if b == nil {
		return
	}
	mem := store.NewMemory(s.Store)
	notes, err := mem.ListNotes(r.Context(), botMemoryNS(b, userFrom(r).ID))
	if err != nil {
		writeErr(w, 500, "could not load memory")
		return
	}
	writeJSON(w, 200, map[string]any{"notes": notes})
}

func (s *Server) addBotMemory(w http.ResponseWriter, r *http.Request) {
	b := s.bot(w, r)
	if b == nil {
		return
	}
	var body struct {
		Key       string `json:"key"`
		Value     string `json:"value"`
		Area      string `json:"area"`
		ExpiresAt string `json:"expiresAt"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	key, val := strings.TrimSpace(body.Key), strings.TrimSpace(body.Value)
	if key == "" || val == "" || len(val) > 4000 {
		writeErr(w, 400, "key and value (up to 4000 chars) are required")
		return
	}
	if runs.ContainsSecret(key) || runs.ContainsSecret(val) {
		writeErr(w, 400, "memory notes cannot contain secrets, keys, or card numbers")
		return
	}
	var exp *time.Time
	if s := strings.TrimSpace(body.ExpiresAt); s != "" {
		t, err := time.Parse(time.RFC3339, s)
		if err != nil {
			writeErr(w, 400, "expiresAt must be RFC3339")
			return
		}
		exp = &t
	}
	note := store.MemoryNote{
		Key:           key,
		Value:         val,
		Area:          store.NormalizeMemoryArea(body.Area),
		Status:        "stated",
		ExpiresAt:     exp,
		VerifiedOwner: true,
	}
	mem := store.NewMemory(s.Store)
	if err := mem.PutVerified(r.Context(), botMemoryNS(b, userFrom(r).ID), note); err != nil {
		writeErr(w, 500, "could not save memory note")
		return
	}
	writeJSON(w, 201, note)
}

func (s *Server) updateBotMemory(w http.ResponseWriter, r *http.Request) {
	b := s.bot(w, r)
	if b == nil {
		return
	}
	key, err := url.PathUnescape(r.PathValue("key"))
	if err != nil || strings.TrimSpace(key) == "" {
		writeErr(w, 400, "invalid memory key")
		return
	}
	var body struct {
		Value     string `json:"value"`
		Area      string `json:"area"`
		Status    string `json:"status"`
		ExpiresAt string `json:"expiresAt"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if runs.ContainsSecret(body.Value) {
		writeErr(w, 400, "memory notes cannot contain secrets, keys, or card numbers")
		return
	}
	var exp *time.Time
	if s := strings.TrimSpace(body.ExpiresAt); s != "" {
		t, err := time.Parse(time.RFC3339, s)
		if err != nil {
			writeErr(w, 400, "expiresAt must be RFC3339")
			return
		}
		exp = &t
	}
	mem := store.NewMemory(s.Store)
	updated, err := mem.UpdateNote(r.Context(), botMemoryNS(b, userFrom(r).ID), key, body.Value, body.Area, body.Status, exp)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, 404, "note not found")
			return
		}
		writeErr(w, 500, "could not update memory note")
		return
	}
	writeJSON(w, 200, updated)
}

func (s *Server) deleteBotMemory(w http.ResponseWriter, r *http.Request) {
	b := s.bot(w, r)
	if b == nil {
		return
	}
	key, err := url.PathUnescape(r.PathValue("key"))
	if err != nil || strings.TrimSpace(key) == "" {
		writeErr(w, 400, "invalid memory key")
		return
	}
	mem := store.NewMemory(s.Store)
	if err := mem.DeleteNote(r.Context(), botMemoryNS(b, userFrom(r).ID), key); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, 404, "note not found")
			return
		}
		writeErr(w, 500, "could not delete memory note")
		return
	}
	w.WriteHeader(204)
}
