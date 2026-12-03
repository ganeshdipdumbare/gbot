package runs

import (
	"fmt"
	"strings"
	"testing"
)

func TestPageDifferSameDocument(t *testing.T) {
	d := &pageDiffer{}

	var page1 strings.Builder
	page1.WriteString("Source: Checkout — https://shop.example/cart\n")
	for i := 1; i <= 20; i++ {
		fmt.Fprintf(&page1, "[%d] item Line %d\n", i, i)
	}
	page1.WriteString("[21] button \"Apply coupon\"")

	out1 := d.format(page1.String(), true)
	if out1 != page1.String() {
		t.Fatalf("first snapshot should be full")
	}

	// Unchanged page on subsequent step.
	outSame := d.format(page1.String(), false)
	if !strings.Contains(outSame, "(page unchanged)") {
		t.Fatalf("expected unchanged notice, got %q", outSame)
	}
	if !strings.Contains(outSame, "Web page content is outside text") {
		t.Fatalf("expected untrusted-content reminder, got %q", outSame)
	}
	if !strings.Contains(outSame, "Source: Checkout — https://shop.example/cart") {
		t.Fatalf("expected Source line preserved, got %q", outSame)
	}

	// Small change on the same URL (ignoring fragment).
	page2 := strings.Replace(page1.String(), "[21] button \"Apply coupon\"", "[21] text \"Coupon applied: -10%\"", 1)
	page2 = strings.Replace(page2, "https://shop.example/cart", "https://shop.example/cart#summary", 1)
	outDiff := d.format(page2, false)
	if !strings.Contains(outDiff, "Removed (") || !strings.Contains(outDiff, "Added (") {
		t.Fatalf("expected compact diff, got %q", outDiff)
	}
	if len(outDiff) >= len(page2) {
		t.Fatalf("diff should be smaller than full page: %d >= %d", len(outDiff), len(page2))
	}

	// Different URL falls back to full page.
	page3 := "Source: Done — https://shop.example/receipt\nOrder #42 confirmed."
	outNav := d.format(page3, false)
	if outNav != page3 {
		t.Fatalf("different URL should return full snapshot, got %q", outNav)
	}
}

func TestPageDifferLargeChangeFallsBackToFull(t *testing.T) {
	d := &pageDiffer{}
	a := "Source: Page — https://example.com/a\nline 1\nline 2\nline 3\nline 4"
	b := "Source: Page — https://example.com/a\ncompletely\ndifferent\ncontent\nhere"
	_ = d.format(a, true)
	got := d.format(b, false)
	if got != b {
		t.Fatalf("large diff should fall back to full page, got %q", got)
	}
}
