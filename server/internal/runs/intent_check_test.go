package runs

import (
	"context"
	"testing"

	"github.com/ganeshdipdumbare/kritrim"
)

type stubModel struct {
	reply string
}

func (s stubModel) Generate(_ context.Context, _ kritrim.Request) (*kritrim.Response, error) {
	return &kritrim.Response{Text: s.reply}, nil
}
func (s stubModel) Stream(ctx context.Context, req kritrim.Request, _ func(kritrim.Delta)) (*kritrim.Response, error) {
	return s.Generate(ctx, req)
}

func TestEvaluateIntentNeverAutoApprovesClicks(t *testing.T) {
	ctx := context.Background()
	prompt := "Book a table for 2 at Tasca tonight at 8pm"
	c := &contract{Goal: "Book a table for 2 at Tasca at 8pm", Checks: []string{"Confirm reservation at Tasca"}}
	reply := `{"allow":true,"reason":"booking requested table","quote":"Book a table for 2 at Tasca"}`

	// Clicks/checks/presses cannot be safely auto-approved without element
	// labels, so even a matching contract + quote must still ask the person.
	for _, tool := range []string{"browser_click", "browser_check", "browser_press"} {
		if ok, _ := evaluateIntent(ctx, stubModel{reply: reply}, prompt, c, tool, map[string]any{"ref": 12}); ok {
			t.Fatalf("%s must never be auto-allowed without a card", tool)
		}
	}

	// Other high-risk / freeform tools likewise never auto-allow.
	for _, tool := range []string{"browser_type", "m12345678__send_email", "vault_type", "computer_shell", "routine_create", "bot_archive"} {
		if ok, _ := evaluateIntent(ctx, stubModel{reply: reply}, prompt, c, tool, map[string]any{}); ok {
			t.Fatalf("disallowed tool %s must never be auto-allowed", tool)
		}
	}
}

func TestBuildIntentCheckerCookiesOnly(t *testing.T) {
	r := &Runtime{}
	rc := &runCtx{ownerPrompt: "Find flights to Paris"}
	check := r.buildIntentChecker("mock:test", rc)

	ok, reason := check(context.Background(), "browser_cookies", nil)
	if !ok || reason == "" {
		t.Fatalf("browser_cookies should auto-allow during requested browsing, got ok=%v reason=%q", ok, reason)
	}
	for _, tool := range []string{"browser_click", "browser_check", "browser_press", "browser_type"} {
		if ok, _ := check(context.Background(), tool, map[string]any{"ref": 1}); ok {
			t.Fatalf("%s must ask the person", tool)
		}
	}
}
