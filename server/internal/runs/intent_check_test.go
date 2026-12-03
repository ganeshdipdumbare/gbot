package runs

import (
	"context"
	"testing"
)

func TestBuildIntentCheckerCookiesOnly(t *testing.T) {
	r := &Runtime{}
	rc := &runCtx{ownerPrompt: "Find flights to Paris"}
	check := r.buildIntentChecker("mock:test", rc)

	ok, reason := check(context.Background(), "browser_cookies", nil)
	if !ok || reason == "" {
		t.Fatalf("browser_cookies should auto-allow during requested browsing, got ok=%v reason=%q", ok, reason)
	}

	// Empty owner prompt: no shortcut.
	empty := r.buildIntentChecker("mock:test", &runCtx{})
	if ok, _ := empty(context.Background(), "browser_cookies", nil); ok {
		t.Fatal("browser_cookies must not auto-allow without a user request")
	}

	// Committing / freeform tools always ask.
	for _, tool := range []string{
		"browser_click", "browser_check", "browser_press", "browser_type",
		"browser_navigate", "vault_type", "computer_shell", "routine_create", "bot_archive",
		"m12345678__send_email",
	} {
		if ok, _ := check(context.Background(), tool, map[string]any{"ref": 1}); ok {
			t.Fatalf("%s must ask the person", tool)
		}
	}
}
