package models

import (
	"math"
	"testing"
)

func TestEstimateCost(t *testing.T) {
	cost, ok := EstimateCost("anthropic/claude-sonnet-4-20250514", 1_000_000, 1_000_000)
	if !ok {
		t.Fatal("expected claude-sonnet-4 to be priced")
	}
	if math.Abs(cost-18.0) > 1e-9 {
		t.Fatalf("got cost=%v, want 18.0", cost)
	}

	cost, ok = EstimateCost("openai/gpt-4o-mini", 500_000, 500_000)
	if !ok || math.Abs(cost-0.375) > 1e-9 {
		t.Fatalf("got cost=%v ok=%v, want 0.375", cost, ok)
	}

	if cost, ok := EstimateCost("ollama/lfm3-omni:latest", 10_000, 2_000); ok || cost != 0 {
		t.Fatalf("local model should be unpriced, got cost=%v ok=%v", cost, ok)
	}
}
