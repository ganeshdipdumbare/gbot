package runs

import (
	"errors"
	"regexp"
	"strings"
	"unicode/utf8"
)

const (
	maxLearnedSkills      = 40
	maxLearnedSkillDesc   = 200
	maxLearnedSkillBody   = 6000
	maxLearnedSkillName   = 80
)

var (
	emailRE = regexp.MustCompile(`\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b`)
	phoneRE = regexp.MustCompile(`(?:\+?\d{1,3}[\s\-]?)?(?:\(\d{3}\)|\d{3})[\s\-]\d{3}[\s\-]\d{4}\b`)
)

// SanitizeLearnedSkill validates a learned skill draft, refuses secrets/cards,
// and scrubs obvious personal contact info into reusable placeholders.
func SanitizeLearnedSkill(name, desc, body string) (string, string, string, error) {
	name = strings.TrimSpace(name)
	desc = strings.TrimSpace(desc)
	body = strings.TrimSpace(body)
	if name == "" || utf8.RuneCountInString(name) > maxLearnedSkillName {
		return "", "", "", errors.New("give the skill a short name (under 80 characters)")
	}
	if desc == "" || utf8.RuneCountInString(desc) > maxLearnedSkillDesc {
		return "", "", "", errors.New("give the skill a one-line description (under 200 characters)")
	}
	if body == "" || len(body) > maxLearnedSkillBody {
		return "", "", "", errors.New("keep the skill procedure under 6000 characters")
	}
	if ContainsSecret(name) || ContainsSecret(desc) || ContainsSecret(body) {
		return "", "", "", errors.New("refused: learned skills cannot contain secrets, API keys, card numbers, or login URLs")
	}
	body = emailRE.ReplaceAllString(body, "<email>")
	body = phoneRE.ReplaceAllString(body, "<phone>")
	desc = emailRE.ReplaceAllString(desc, "<email>")
	return name, desc, body, nil
}
