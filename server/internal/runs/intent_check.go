package runs

import (
	"context"
	"strings"
)

// buildIntentChecker returns the Auto-mode tainted-run shortcut: only
// browser_cookies may auto-approve without a card. Cookie banners are
// non-committal UI inside the bot's isolated browser during a user-requested
// browse. Committing actions (clicks, checks, presses, typing, navigate,
// shell, vault, MCP writes, etc.) always pause — without element labels a
// model cannot safely tell "Next" from "Pay" or "Delete".
func (r *Runtime) buildIntentChecker(_ string, rc *runCtx) func(ctx context.Context, tool string, args map[string]any) (bool, string) {
	return func(_ context.Context, tool string, _ map[string]any) (bool, string) {
		if alwaysAsk[tool] {
			return false, ""
		}
		if tool == "browser_cookies" && strings.TrimSpace(rc.ownerPrompt) != "" {
			return true, "dismissing cookie banner during requested browsing"
		}
		return false, ""
	}
}
