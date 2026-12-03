package models

import (
	"math"
	"testing"
)

func TestEstimateCost(t *testing.T) {
	// Real gbot prefix:name model IDs.
	cost, ok := EstimateCost("anthropic:claude-sonnet-4-20250514", 1_000_000, 1_000_000)
	if !ok {
		t.Fatal("expected anthropic:claude-sonnet-4 to be priced")
	}
	if math.Abs(cost-18.0) > 1e-9 {
		t.Fatalf("got cost=%v, want 18.0", cost)
	}

	cost, ok = EstimateCost("openai:gpt-4o-mini", 500_000, 500_000)
	if !ok || math.Abs(cost-0.375) > 1e-9 {
		t.Fatalf("got cost=%v ok=%v, want 0.375", cost, ok)
	}

	// Custom provider prefix with router path (e.g. OpenRouter).
	cost, ok = EstimateCost("p12345:anthropic/claude-sonnet-4", 1_000_000, 0)
	if !ok || math.Abs(cost-3.0) > 1e-9 {
		t.Fatalf("got cost=%v ok=%v, want 3.0", cost, ok)
	}

	// Local/Ollama/mock/codex models remain unpriced.
	for _, id := range []string{"ollama:lfm3-omni:latest", "ollama:gpt-4o", "mock:test", "codex:gpt-5"} {
		if cost, ok := EstimateCost(id, 10_000, 2_000); ok || cost != 0 {
			t.Fatalf("local/plan model %q should be unpriced, got cost=%v ok=%v", id, cost, ok)
		}
	}
}
