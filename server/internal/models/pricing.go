package models

import "strings"

// PricePerMillion is estimated USD per 1M input and output tokens.
type PricePerMillion struct {
	Input  float64
	Output float64
}

// knownPrices lists approximate API list prices per 1M tokens.
// Local / Ollama / self-hosted models are unpriced ($0, priced=false).
var knownPrices = []struct {
	prefix string
	price  PricePerMillion
}{
	{"claude-opus-4", PricePerMillion{15.0, 75.0}},
	{"claude-opus-5", PricePerMillion{15.0, 75.0}},
	{"claude-sonnet-4", PricePerMillion{3.0, 15.0}},
	{"claude-sonnet-5", PricePerMillion{3.0, 15.0}},
	{"claude-3-7-sonnet", PricePerMillion{3.0, 15.0}},
	{"claude-3-5-sonnet", PricePerMillion{3.0, 15.0}},
	{"claude-haiku-4", PricePerMillion{0.8, 4.0}},
	{"claude-haiku-5", PricePerMillion{0.8, 4.0}},
	{"claude-3-5-haiku", PricePerMillion{0.8, 4.0}},
	{"gpt-5-mini", PricePerMillion{0.25, 2.0}},
	{"gpt-5-nano", PricePerMillion{0.05, 0.4}},
	{"gpt-5", PricePerMillion{1.25, 10.0}},
	{"gpt-4.1-mini", PricePerMillion{0.4, 1.6}},
	{"gpt-4.1-nano", PricePerMillion{0.1, 0.4}},
	{"gpt-4.1", PricePerMillion{2.0, 8.0}},
	{"gpt-4o-mini", PricePerMillion{0.15, 0.6}},
	{"gpt-4o", PricePerMillion{2.5, 10.0}},
	{"o4-mini", PricePerMillion{1.1, 4.4}},
	{"o3-mini", PricePerMillion{1.1, 4.4}},
	{"o3", PricePerMillion{2.0, 8.0}},
	{"gemini-2.5-pro", PricePerMillion{1.25, 10.0}},
	{"gemini-2.5-flash", PricePerMillion{0.15, 0.6}},
	{"gemini-3-pro", PricePerMillion{1.25, 10.0}},
	{"gemini-3-flash", PricePerMillion{0.15, 0.6}},
	{"gemini-2.0-flash", PricePerMillion{0.1, 0.4}},
	{"deepseek-reasoner", PricePerMillion{0.55, 2.19}},
	{"deepseek-chat", PricePerMillion{0.27, 1.1}},
}

// EstimateCost returns the estimated API cost in USD for a model call, and
// whether the model has a known price. Unpriced/local models return (0, false).
// Model IDs in gbot have the form "provider:model" (e.g. "anthropic:claude-sonnet-4",
// "openai:gpt-4o", "ollama:lfm3-omni:latest") or "provider/model".
func EstimateCost(model string, inputTokens, outputTokens int) (float64, bool) {
	m := strings.ToLower(strings.TrimSpace(model))
	if m == "" {
		return 0, false
	}
	// Local / offline / mock providers are never billed per token.
	// Note: ChatGPT-plan Codex uses an account prefix (mp…:model), not "codex:".
	// Runtime.estimateCost looks up the provider kind and skips pricing those.
	for _, localPrefix := range []string{"ollama:", "ollama/", "local:", "local/", "mock:", "mockscript:", "codex:"} {
		if strings.HasPrefix(m, localPrefix) {
			return 0, false
		}
	}
	// Strip gbot's "provider:" prefix (e.g. "anthropic:claude-sonnet-4", "<uuid>:gpt-4o").
	if i := strings.Index(m, ":"); i >= 0 {
		m = m[i+1:]
	}
	// Strip router/vendor path prefixes (e.g. "openai/gpt-4o", "anthropic/claude-sonnet-4").
	if i := strings.LastIndex(m, "/"); i >= 0 {
		m = m[i+1:]
	}
	// Remaining ":tag" (like Ollama "llama3:8b") is a local tag, not a cloud model.
	if strings.Contains(m, ":") {
		return 0, false
	}
	for _, entry := range knownPrices {
		if strings.HasPrefix(m, entry.prefix) {
			in := float64(max(inputTokens, 0)) / 1_000_000.0 * entry.price.Input
			out := float64(max(outputTokens, 0)) / 1_000_000.0 * entry.price.Output
			return in + out, true
		}
	}
	return 0, false
}
