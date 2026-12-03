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
func EstimateCost(model string, inputTokens, outputTokens int) (float64, bool) {
	m := strings.ToLower(strings.TrimSpace(model))
	if m == "" {
		return 0, false
	}
	// Strip provider prefix (e.g. "anthropic/claude-...", "openai/gpt-...", "provider:<uuid>/...").
	if i := strings.LastIndex(m, "/"); i >= 0 {
		m = m[i+1:]
	}
	if i := strings.LastIndex(m, ":"); i >= 0 && !strings.HasPrefix(m, "gpt-") {
		// Ollama tags like "lfm3-omni:latest" are local and unpriced.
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
