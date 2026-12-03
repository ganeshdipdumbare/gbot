package store

import (
	"context"
	"strings"
	"time"

	"github.com/ganeshdipdumbare/kritrim/memory"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Memory is the agent's long-term memory, scoped to the bot and person
// pair on the run's context.
type Memory struct{ DB *pgxpool.Pool }

func NewMemory(s *Store) *Memory { return &Memory{DB: s.DB} }

// MemoryNote is a structured memory entry with provenance and lifecycle state.
type MemoryNote struct {
	Key             string     `json:"key"`
	Value           string     `json:"value"`
	Area            string     `json:"area"`
	Status          string     `json:"status"` // tentative | observed | stated | archived
	SourceQuote     string     `json:"sourceQuote,omitempty"`
	SourceMessageID string     `json:"sourceMessageId,omitempty"`
	ExpiresAt       *time.Time `json:"expiresAt,omitempty"`
	VerifiedOwner   bool       `json:"verifiedOwner"`
	UpdatedAt       time.Time  `json:"updatedAt"`
}

// OwnerMessage is a message written directly by the person (never assistant or tool text).
type OwnerMessage struct {
	ID        string
	Text      string
	CreatedAt time.Time
}

var validMemoryAreas = map[string]bool{
	"about": true, "preferences": true, "people": true, "routines": true, "lessons": true,
}

func NormalizeMemoryArea(area string) string {
	a := strings.ToLower(strings.TrimSpace(area))
	if validMemoryAreas[a] {
		return a
	}
	return "about"
}

type scopeKey struct{}

// WithScope names the memory namespace for a run.
func WithScope(ctx context.Context, ns string) context.Context {
	return context.WithValue(ctx, scopeKey{}, ns)
}

func (m *Memory) ns(ctx context.Context) string {
	if ns, _ := ctx.Value(scopeKey{}).(string); ns != "" {
		return ns
	}
	return "default"
}

func (m *Memory) Put(ctx context.Context, key, value string) error {
	_, err := m.DB.Exec(ctx, `INSERT INTO agent_memory(ns, key, value, status, verified_owner, source_quote, source_message_id)
		VALUES($1,$2,$3,'stated',false,'',NULL)
		ON CONFLICT (ns, key) DO UPDATE SET
			value=EXCLUDED.value, status='stated', verified_owner=false,
			source_quote='', source_message_id=NULL, updated_at=now()`, m.ns(ctx), key, value)
	return err
}

// PutVerified saves a structured note with area/expires/provenance. Pass
// VerifiedOwner=true only when the value is grounded in the owner's words;
// paraphrased notes keep VerifiedOwner=false so recall still taints.
func (m *Memory) PutVerified(ctx context.Context, ns string, n MemoryNote) error {
	area := NormalizeMemoryArea(n.Area)
	status := strings.ToLower(strings.TrimSpace(n.Status))
	switch status {
	case "tentative", "observed", "stated", "archived":
	default:
		status = "stated"
	}
	var msgID *string
	if strings.TrimSpace(n.SourceMessageID) != "" {
		id := strings.TrimSpace(n.SourceMessageID)
		msgID = &id
	}
	_, err := m.DB.Exec(ctx, `INSERT INTO agent_memory(ns, key, value, area, status, source_quote, source_message_id, expires_at, verified_owner)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
		ON CONFLICT (ns, key) DO UPDATE SET
			value=EXCLUDED.value, area=EXCLUDED.area, status=EXCLUDED.status,
			source_quote=EXCLUDED.source_quote, source_message_id=EXCLUDED.source_message_id,
			expires_at=EXCLUDED.expires_at, verified_owner=EXCLUDED.verified_owner, updated_at=now()`,
		ns, n.Key, n.Value, area, status, n.SourceQuote, msgID, n.ExpiresAt, n.VerifiedOwner)
	return err
}

func (m *Memory) Get(ctx context.Context, key string) (string, bool) {
	var value string
	err := m.DB.QueryRow(ctx, `SELECT value FROM agent_memory
		WHERE ns=$1 AND key=$2 AND status <> 'archived' AND (expires_at IS NULL OR expires_at > now())`,
		m.ns(ctx), key).Scan(&value)
	if err != nil {
		return "", false
	}
	return value, true
}

func (m *Memory) Search(ctx context.Context, query string, limit int) ([]memory.Item, error) {
	if limit <= 0 {
		limit = 5
	}
	pattern := "%" + escapeLike(query) + "%"
	rows, err := m.DB.Query(ctx, `SELECT key, value, updated_at FROM agent_memory
		WHERE ns=$1 AND status <> 'archived' AND (expires_at IS NULL OR expires_at > now())
		AND (key ILIKE $2 ESCAPE '\' OR value ILIKE $2 ESCAPE '\' OR area ILIKE $2 ESCAPE '\')
		ORDER BY verified_owner DESC, updated_at DESC LIMIT $3`, m.ns(ctx), pattern, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []memory.Item
	for rows.Next() {
		var it memory.Item
		if err := rows.Scan(&it.Key, &it.Value, &it.Updated); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

func (m *Memory) Delete(ctx context.Context, key string) error {
	_, err := m.DB.Exec(ctx, `DELETE FROM agent_memory WHERE ns=$1 AND key=$2`, m.ns(ctx), key)
	return err
}

// ListNotes returns all notes (active and archived) for a namespace.
func (m *Memory) ListNotes(ctx context.Context, ns string) ([]MemoryNote, error) {
	rows, err := m.DB.Query(ctx, `SELECT key, value, area, status, source_quote, COALESCE(source_message_id::text,''), expires_at, verified_owner, updated_at
		FROM agent_memory WHERE ns=$1 ORDER BY (status = 'archived'), updated_at DESC`, ns)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MemoryNote{}
	for rows.Next() {
		var n MemoryNote
		if err := rows.Scan(&n.Key, &n.Value, &n.Area, &n.Status, &n.SourceQuote, &n.SourceMessageID, &n.ExpiresAt, &n.VerifiedOwner, &n.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// UpdateNote updates a note's value, area, status or expiry from Settings/API.
func (m *Memory) UpdateNote(ctx context.Context, ns, key, value, area, status string, expiresAt *time.Time) (*MemoryNote, error) {
	var n MemoryNote
	err := m.DB.QueryRow(ctx, `UPDATE agent_memory SET
		value = COALESCE(NULLIF($3,''), value),
		area = COALESCE(NULLIF($4,''), area),
		status = COALESCE(NULLIF($5,''), status),
		expires_at = COALESCE($6, expires_at),
		verified_owner = true,
		updated_at = now()
		WHERE ns=$1 AND key=$2
		RETURNING key, value, area, status, source_quote, COALESCE(source_message_id::text,''), expires_at, verified_owner, updated_at`,
		ns, key, strings.TrimSpace(value), strings.TrimSpace(area), strings.TrimSpace(status), expiresAt).
		Scan(&n.Key, &n.Value, &n.Area, &n.Status, &n.SourceQuote, &n.SourceMessageID, &n.ExpiresAt, &n.VerifiedOwner, &n.UpdatedAt)
	if err != nil {
		if err == pgx.ErrNoRows {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &n, nil
}

// DeleteNote permanently removes a note in ns.
func (m *Memory) DeleteNote(ctx context.Context, ns, key string) error {
	t, err := m.DB.Exec(ctx, `DELETE FROM agent_memory WHERE ns=$1 AND key=$2`, ns, key)
	if err == nil && t.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

// HasUnverifiedNotes reports whether any active note in ns was written without
// owner-message provenance verification. Empty ns uses the context scope.
func (m *Memory) HasUnverifiedNotes(ctx context.Context, ns string) bool {
	if ns == "" {
		ns = m.ns(ctx)
	}
	var exists bool
	err := m.DB.QueryRow(ctx, `SELECT EXISTS(
		SELECT 1 FROM agent_memory
		WHERE ns=$1 AND NOT verified_owner AND status <> 'archived' AND (expires_at IS NULL OR expires_at > now())
	)`, ns).Scan(&exists)
	if err != nil {
		return true // fail closed: treat as untrusted on DB error
	}
	return exists
}

// RecentOwnerMessages returns the person's own recent chat messages for a bot
// (role='user' only, never bot replies or tool outputs), capped at 4000 chars.
func (s *Store) RecentOwnerMessages(ctx context.Context, botID, userID string, limit int) ([]OwnerMessage, error) {
	if limit <= 0 || limit > 40 {
		limit = 20
	}
	rows, err := s.DB.Query(ctx, `SELECT id::text, content, created_at FROM messages
		WHERE bot_id=$1 AND user_id=$2 AND group_id IS NULL AND role='user' AND length(content) <= 4000
		ORDER BY created_at DESC, id DESC LIMIT $3`, botID, userID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []OwnerMessage
	for rows.Next() {
		var msg OwnerMessage
		if err := rows.Scan(&msg.ID, &msg.Text, &msg.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, msg)
	}
	return out, rows.Err()
}

func escapeLike(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}

var _ memory.Store = (*Memory)(nil)
