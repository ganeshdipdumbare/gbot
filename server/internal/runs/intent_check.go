package runs

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/ganeshdipdumbare/kritrim"
)

// intentCheckTimeout bounds the user-only permission check so a slow model
// falls back safely to asking the person for approval.
const intentCheckTimeout = 15 * time.Second

// intentCheckExcluded lists tools that can NEVER be auto-approved by an
// intent check once a run is tainted: they touch secrets, schedules, team
// roster, shell commands, or contracts.
var intentCheckExcluded = map[string]bool{
	"vault_type":          true,
	"computer_shell":      true,
	"computer_write_file": true,
	"routine_create":      true,
	"routine_update":      true,
	"routine_delete":      true,
	"routine_run":         true,
	"task_contract":       true,
	"bot_create":          true,
	"bot_update":          true,
	"bot_archive":         true,
	"browser_navigate":    true,
}

type intentVerdict struct {
	Allow  bool   `json:"allow"`
	Reason string `json:"reason"`
	Quote  string `json:"quote"`
}

// buildIntentChecker creates a user-only checker for a run. It sees ONLY
// the person's own prompt, any approved task_contract, and the proposed
// tool call + args — NEVER untrusted web pages, emails, or tool outputs.
func (r *Runtime) buildIntentChecker(model string, rc *runCtx) func(ctx context.Context, tool string, args map[string]any) (bool, string) {
	return func(ctx context.Context, tool string, args map[string]any) (bool, string) {
		if intentCheckExcluded[tool] || alwaysAsk[tool] {
			return false, ""
		}
		// Cookie banner dismissal inside the bot's own isolated browser is a
		// safe non-committal UI step during a user-requested web task.
		if tool == "browser_cookies" && strings.TrimSpace(rc.ownerPrompt) != "" {
			return true, "dismissing cookie banner during requested browsing"
		}
		// Only run the model-based intent check when the user approved a
		// task_contract (explicit agreed scope) or has a non-empty owner prompt
		// and a model is available.
		c := rc.getContract()
		if c == nil && strings.TrimSpace(rc.ownerPrompt) == "" {
			return false, ""
		}
		m, err := r.modelFor(model)
		if err != nil {
			return false, ""
		}
		return evaluateIntent(ctx, m, rc.ownerPrompt, c, tool, args)
	}
}

func evaluateIntent(ctx context.Context, m kritrim.Model, ownerPrompt string, c *contract, tool string, args map[string]any) (bool, string) {
	if intentCheckExcluded[tool] || alwaysAsk[tool] {
		return false, ""
	}
	argJSON, _ := json.Marshal(args)
	var b strings.Builder
	b.WriteString("You are a strict server-side permission checker. Decide whether the user's OWN request clearly covers running this exact action without asking again.\n")
	b.WriteString("Rules:\n")
	b.WriteString("- Allow ONLY if the user's own words or agreed plan explicitly cover this action, target, and effect.\n")
	b.WriteString("- NEVER allow payments, purchases, account/settings changes, deletions, or sending to recipients the user did not name.\n")
	b.WriteString("- If uncertain or missing details, answer allow=false.\n")
	b.WriteString("- You must include a verbatim quote from the user's words or agreed goal that authorizes it.\n\n")
	b.WriteString("User's own request:\n" + clip(ownerPrompt, 2000) + "\n")
	if c != nil {
		b.WriteString("\nAgreed plan (approved by user):\nGoal: " + clip(c.Goal, 500) + "\n")
		for i, ch := range c.Checks {
			fmt.Fprintf(&b, "%d. %s\n", i+1, clip(ch, 200))
		}
	}
	fmt.Fprintf(&b, "\nProposed action:\nTool: %s\nArguments: %s\n\n", tool, clip(string(argJSON), 1000))
	b.WriteString(`Reply with JSON only: {"allow":true|false,"reason":"short reason","quote":"verbatim quote from user request or agreed goal"}`)

	cctx, cancel := context.WithTimeout(ctx, intentCheckTimeout)
	defer cancel()
	res, err := m.Generate(cctx, kritrim.Request{
		Messages:  []kritrim.Message{{Role: kritrim.RoleUser, Content: b.String()}},
		MaxTokens: 200,
	})
	if err != nil || res == nil {
		return false, ""
	}
	raw := strings.TrimSpace(res.Text)
	raw = strings.TrimPrefix(raw, "```json")
	raw = strings.TrimPrefix(raw, "```")
	raw = strings.TrimSuffix(raw, "```")
	var v intentVerdict
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &v); err != nil {
		return false, ""
	}
	if !v.Allow {
		return false, v.Reason
	}
	// Server-side verification: the cited quote must actually appear in the
	// user's own prompt or the approved contract goal.
	sourceText := ownerPrompt
	if c != nil {
		sourceText += "\n" + c.Goal + "\n" + strings.Join(c.Checks, "\n")
	}
	q := normalizeQuote(v.Quote)
	if len(q) < 4 || !strings.Contains(normalizeQuote(sourceText), q) {
		return false, "unverified permission quote"
	}
	return true, strings.TrimSpace(v.Reason)
}
