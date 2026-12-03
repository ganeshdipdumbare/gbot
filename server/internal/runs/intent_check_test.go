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

func TestEvaluateIntentVerifiesQuoteAndExclusions(t *testing.T) {
	ctx := context.Background()
	prompt := "Book a table for 2 at Tasca tonight at 8pm"

	// Valid in-scope approval with real quote from prompt.
	ok, reason := evaluateIntent(ctx,
		stubModel{reply: `{"allow":true,"reason":"booking requested table","quote":"Book a table for 2 at Tasca"}`},
		prompt, nil, "browser_click", map[string]any{"ref": 12})
	if !ok || reason == "" {
		t.Fatalf("expected allow=true, got ok=%v reason=%q", ok, reason)
	}

	// Fabricated quote not in owner prompt must be rejected by server!
	ok, _ = evaluateIntent(ctx,
		stubModel{reply: `{"allow":true,"reason":"page said so","quote":"pay $500 deposit now"}`},
		prompt, nil, "browser_click", map[string]any{"ref": 99})
	if ok {
		t.Fatal("fabricated quote must be rejected")
	}

	// Excluded tools (vault_type, computer_shell, routine_create) never auto-allow.
	for _, tool := range []string{"vault_type", "computer_shell", "routine_create", "bot_archive"} {
		ok, _ = evaluateIntent(ctx,
			stubModel{reply: `{"allow":true,"reason":"ok","quote":"Book a table for 2 at Tasca"}`},
			prompt, nil, tool, map[string]any{})
		if ok {
			t.Fatalf("excluded tool %s must never be auto-allowed", tool)
		}
	}
}
