package runs

import "testing"

func TestProviderKindAndCodexUnpriced(t *testing.T) {
	r := &Runtime{providers: map[string]providerState{
		"a": {srv: providerServer{prefix: "mpcodex01", kind: "codex"}, loaded: true},
		"b": {srv: providerServer{prefix: "mpopenai1", kind: "openai"}, loaded: true},
	}}

	if got := r.providerKind("mpcodex01:gpt-5"); got != "codex" {
		t.Fatalf("providerKind(codex)=%q", got)
	}
	if cost, ok := r.estimateCost("mpcodex01:gpt-5", 1_000_000, 1_000_000); ok || cost != 0 {
		t.Fatalf("codex must be unpriced, got cost=%v ok=%v", cost, ok)
	}
	if cost, ok := r.estimateCost("mpopenai1:gpt-4o-mini", 500_000, 500_000); !ok || cost <= 0 {
		t.Fatalf("openai account provider should be priced, got cost=%v ok=%v", cost, ok)
	}
	if cost, ok := r.estimateCost("ollama:lfm3-omni:latest", 10_000, 2_000); ok || cost != 0 {
		t.Fatalf("ollama must be unpriced, got cost=%v ok=%v", cost, ok)
	}
}
