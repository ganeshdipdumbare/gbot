package runs

import (
	"regexp"
	"strings"
	"unicode"

	"gbot/internal/store"
)

var (
	// Common API keys, tokens, and credential-bearing URLs.
	secretPatterns = []*regexp.Regexp{
		regexp.MustCompile(`\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_\-]{20,}\b`),
		regexp.MustCompile(`\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b`),
		regexp.MustCompile(`\bxox[baprs]-[A-Za-z0-9\-]{10,}\b`),
		regexp.MustCompile(`\bxapp-[0-9]+-[A-Za-z0-9\-]{10,}\b`),
		regexp.MustCompile(`\bAKIA[0-9A-Z]{16}\b`),
		regexp.MustCompile(`\bAIza[0-9A-Za-z\-_]{30,}\b`),
		regexp.MustCompile(`(?i)\bBearer\s+[A-Za-z0-9\._\-]{20,}\b`),
		regexp.MustCompile(`https?://[^/\s:@]+:[^/\s@]+@`),
		regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY-----`),
	}
	// Candidate digit sequences that may be credit card numbers (with spaces/dashes/newlines).
	cardCandidateRE = regexp.MustCompile(`(?:\d[\s\-]*){13,19}`)
)

// ContainsSecret reports whether text contains an API key, private key,
// credential-bearing URL, or Luhn-valid payment card number.
func ContainsSecret(text string) bool {
	for _, re := range secretPatterns {
		if re.MatchString(text) {
			return true
		}
	}
	for _, m := range cardCandidateRE.FindAllString(text, 10) {
		digits := extractDigits(m)
		if len(digits) >= 13 && len(digits) <= 19 && looksLikeCardPrefix(digits) && luhnValid(digits) {
			return true
		}
	}
	return false
}

func extractDigits(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func looksLikeCardPrefix(d string) bool {
	if len(d) < 13 {
		return false
	}
	// Visa (4), Mastercard (51-55, 2221-2720), Amex (34, 37), Discover (6011, 65).
	switch d[0] {
	case '4':
		return len(d) == 13 || len(d) == 16 || len(d) == 19
	case '5':
		return len(d) == 16 && d[1] >= '1' && d[1] <= '5'
	case '2':
		return len(d) == 16 && d[:4] >= "2221" && d[:4] <= "2720"
	case '3':
		return len(d) == 15 && (d[1] == '4' || d[1] == '7')
	case '6':
		return len(d) == 16 && (strings.HasPrefix(d, "6011") || strings.HasPrefix(d, "65"))
	}
	return false
}

func luhnValid(digits string) bool {
	sum := 0
	alt := false
	for i := len(digits) - 1; i >= 0; i-- {
		n := int(digits[i] - '0')
		if alt {
			n *= 2
			if n > 9 {
				n -= 9
			}
		}
		sum += n
		alt = !alt
	}
	return sum%10 == 0
}

func normalizeQuote(s string) string {
	var b strings.Builder
	inSpace := false
	for _, r := range strings.ToLower(strings.TrimSpace(s)) {
		if unicode.IsSpace(r) {
			if !inSpace {
				b.WriteByte(' ')
				inSpace = true
			}
			continue
		}
		inSpace = false
		b.WriteRune(r)
	}
	return b.String()
}

// VerifyOwnerQuote checks that quote appears verbatim (up to whitespace/case)
// inside one of the owner's own messages (or the current owner prompt).
// It requires at least 8 normalized characters and returns the matching
// message ID and full message text so callers can also verify note values.
func VerifyOwnerQuote(quote, currentPrompt string, ownerMsgs []store.OwnerMessage) (msgID, matchedText string, ok bool) {
	q := normalizeQuote(quote)
	if len(q) < 8 {
		return "", "", false
	}
	for _, m := range ownerMsgs {
		if ContainsSecret(m.Text) {
			continue
		}
		if strings.Contains(normalizeQuote(m.Text), q) {
			return m.ID, m.Text, true
		}
	}
	if currentPrompt != "" && !ContainsSecret(currentPrompt) && strings.Contains(normalizeQuote(currentPrompt), q) {
		return "", currentPrompt, true
	}
	return "", "", false
}

// ValueGroundedIn reports whether value appears verbatim (up to whitespace/case)
// inside ownerText, preventing an injected model from pairing a trivial owner
// quote with an attacker-written memory value.
func ValueGroundedIn(value, ownerText string) bool {
	v := normalizeQuote(value)
	if len(v) < 4 {
		return false
	}
	return strings.Contains(normalizeQuote(ownerText), v)
}
