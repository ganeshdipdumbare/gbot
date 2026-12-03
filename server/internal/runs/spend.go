package runs

import (
	"errors"
	"fmt"
	"strings"

	"gbot/internal/models"
)

// ErrTaskCheckin marks a run paused because it hit the per-task spend check-in.
var ErrTaskCheckin = errors.New("task check-in")

type taskCheckinError struct {
	Limit float64
	Spent float64
}

func (e *taskCheckinError) Error() string {
	return fmt.Sprintf("task check-in limit of $%.2f reached ($%.2f spent in this run). Reply to continue or adjust your limit in Settings → Usage", e.Limit, e.Spent)
}

func (e *taskCheckinError) Is(target error) bool { return target == ErrTaskCheckin }

// providerKind returns the configured kind behind a "prefix:name" model id
// (e.g. "codex", "openai", "ollama"). Empty when unknown.
func (r *Runtime) providerKind(model string) string {
	prefix, _, ok := strings.Cut(model, ":")
	if !ok || prefix == "" {
		return ""
	}
	switch prefix {
	case "ollama", "mock", "mockscript", "anthropic", "gemini", "openai", "deepseek", "groq", "openrouter":
		return prefix
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, p := range r.providers {
		if p.srv.prefix == prefix {
			return p.srv.kind
		}
	}
	return ""
}

// estimateCost prices a model call. Subscription-billed Codex providers and
// local/mock models are unpriced so they never inflate MonthlySpend or trip
// the monthly/task check-in caps.
func (r *Runtime) estimateCost(model string, in, out int) (float64, bool) {
	switch r.providerKind(model) {
	case "codex", "ollama", "mock", "mockscript", "local":
		return 0, false
	}
	return models.EstimateCost(model, in, out)
}
