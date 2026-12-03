package api_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"gbot/internal/api"
	"gbot/internal/crypto"
	"gbot/internal/models"
	"gbot/internal/runs"
	"gbot/internal/store"
)

func TestNodFeaturesAPI(t *testing.T) {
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
	cat.Extra = []models.Model{{ID: "mock:test", Label: "mock", Provider: "mock", Tools: true}}
	hub := runs.NewHub()
	rt, err := runs.New(runs.Config{DatabaseURL: dsn, OllamaHost: cat.OllamaHost, MaxSteps: 6, Mock: true}, st, hub, cat, log)
	if err != nil {
		t.Fatal(err)
	}
	defer rt.Close()
	sealer, err := crypto.Load(filepath.Join(t.TempDir(), "secret.key"))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer((&api.Server{Store: st, Runtime: rt, Hub: hub, Models: cat, Log: log, Sealer: sealer, AllowSignup: true}).Handler())
	defer srv.Close()

	c := newClient(t, srv.URL)
	var me store.User
	if code := c.do("POST", "/api/auth/signup", map[string]string{
		"email": "nod@example.com", "password": "long-enough-password", "name": "Nod User",
	}, &me); code != 200 {
		t.Fatalf("signup: %d", code)
	}

	// 1. Usage limits + ledger + CSV export.
	var limRes store.UsageLimits
	if code := c.do("PUT", "/api/usage/limits", map[string]any{
		"monthlyLimitUsd": 25.0, "taskCheckinUsd": 5.0,
	}, &limRes); code != 200 || limRes.MonthlyLimitUSD == nil || *limRes.MonthlyLimitUSD != 25.0 {
		t.Fatalf("set limits: %d %+v", code, limRes)
	}

	if err := st.RecordUsage(ctx, store.UsageRecord{
		UserID: me.ID, Model: "openai/gpt-4o", InputTokens: 1000, OutputTokens: 500, CostUSD: 0.0075, Source: "chat",
	}); err != nil {
		t.Fatalf("record usage: %v", err)
	}

	var sum store.UsageSummary
	if code := c.do("GET", "/api/usage", nil, &sum); code != 200 {
		t.Fatalf("get usage: %d", code)
	}
	if sum.MonthTokens != 1500 || sum.MonthSpendUSD <= 0 {
		t.Fatalf("unexpected usage summary: %+v", sum)
	}

	req, _ := http.NewRequest("GET", srv.URL+"/api/usage/export", nil)
	resp, err := c.http.Do(req)
	if err != nil || resp.StatusCode != 200 {
		t.Fatalf("export csv: err=%v status=%v", err, resp)
	}
	resp.Body.Close()

	// 2. Quiet hours.
	var qh store.QuietHours
	if code := c.do("PUT", "/api/settings/quiet-hours", map[string]any{
		"quietStart": 22, "quietEnd": 8, "timezone": "UTC",
	}, &qh); code != 200 || qh.Start == nil || *qh.Start != 22 {
		t.Fatalf("set quiet hours: %d %+v", code, qh)
	}

	// 3. Bot memory provenance CRUD + secret rejection.
	var bots struct {
		Bots []struct {
			ID string `json:"id"`
		} `json:"bots"`
	}
	if code := c.do("GET", "/api/bots", nil, &bots); code != 200 || len(bots.Bots) == 0 {
		t.Fatalf("list bots: %d", code)
	}
	botID := bots.Bots[0].ID

	// Rejects secret in memory note.
	if code := c.do("POST", "/api/bots/"+botID+"/memory", map[string]string{
		"key": "card", "value": "4111 1111 1111 1111", "area": "about",
	}, nil); code != 400 {
		t.Fatalf("expected 400 for card number in memory, got %d", code)
	}

	// Accepts valid note, verifies it lands in the exact runtime memory namespace,
	// verifies Put resets verified_owner on conflict, then archives and deletes it.
	if code := c.do("POST", "/api/bots/"+botID+"/memory", map[string]string{
		"key": "invoice_contact", "value": "Anna handles invoices", "area": "people",
	}, nil); code != 201 {
		t.Fatalf("add memory: %d", code)
	}
	botObj, err := st.GetBotAnySpace(ctx, botID)
	if err != nil {
		t.Fatalf("get bot: %v", err)
	}
	runtimeNS := runs.MemoryNamespace(botObj, me.ID)
	mem := store.NewMemory(st)
	if got, ok := mem.Get(store.WithScope(ctx, runtimeNS), "invoice_contact"); !ok || got != "Anna handles invoices" {
		t.Fatalf("API memory note not visible in runtime namespace %q: ok=%v got=%q", runtimeNS, ok, got)
	}
	if mem.HasUnverifiedNotes(ctx, runtimeNS) {
		t.Fatal("verified API note should not mark namespace unverified")
	}
	// Overwriting via Put must clear verified_owner so recall taints again.
	if err := mem.Put(store.WithScope(ctx, runtimeNS), "invoice_contact", "Unverified overwrite"); err != nil {
		t.Fatalf("put overwrite: %v", err)
	}
	if !mem.HasUnverifiedNotes(ctx, runtimeNS) {
		t.Fatal("Put overwrite must reset verified_owner to false")
	}
	// Restore verified state via API PATCH.
	var memList struct {
		Notes []store.MemoryNote `json:"notes"`
	}
	if code := c.do("PATCH", "/api/bots/"+botID+"/memory/invoice_contact", map[string]string{
		"value": "Anna handles invoices", "status": "stated",
	}, nil); code != 200 {
		t.Fatalf("patch memory: %d", code)
	}
	if code := c.do("GET", "/api/bots/"+botID+"/memory", nil, &memList); code != 200 || len(memList.Notes) != 1 || !memList.Notes[0].VerifiedOwner {
		t.Fatalf("list memory: %d %+v", code, memList)
	}
	if code := c.do("PATCH", "/api/bots/"+botID+"/memory/invoice_contact", map[string]string{
		"status": "archived",
	}, nil); code != 200 {
		t.Fatalf("archive memory: %d", code)
	}
	if code := c.do("DELETE", "/api/bots/"+botID+"/memory/invoice_contact", nil, nil); code != 204 {
		t.Fatalf("delete memory: %d", code)
	}

	// 4. Learned skills owner-edit lock.
	sk, err := st.SaveLearnedSkill(ctx, me.ID, botID, "portal-login", "How to log in", "Step 1", 40)
	if err != nil || !sk.Learned {
		t.Fatalf("save learned skill: %v %+v", err, sk)
	}
	if _, err := st.UpdateSkill(ctx, me.ID, sk.ID, &store.Skill{
		Name: "portal-login", Description: "Updated by owner", Body: "Step 1 refined",
	}); err != nil {
		t.Fatalf("owner edit skill: %v", err)
	}
	if _, err := st.SaveLearnedSkill(ctx, me.ID, botID, "portal-login", "Overwrite", "Step 2", 40); err == nil || !strings.Contains(err.Error(), "locked") {
		t.Fatalf("expected ErrSkillLocked after owner edit, got %v", err)
	}
}
