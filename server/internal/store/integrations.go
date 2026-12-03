package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

type MCPServer struct {
	ID        string    `json:"id"`
	UserID    string    `json:"-"`
	Name      string    `json:"name"`
	URL       string    `json:"url"`
	HasAuth   bool      `json:"hasAuth"`
	Enabled   bool      `json:"enabled"`
	CreatedAt time.Time `json:"createdAt"`
	Sealed    []byte    `json:"-"` // encrypted headers
	OAuth     []byte    `json:"-"` // encrypted OAuth tokens
}

func scanMCP(row pgx.Row) (*MCPServer, error) {
	m := &MCPServer{}
	if err := row.Scan(&m.ID, &m.UserID, &m.Name, &m.URL, &m.Sealed, &m.OAuth, &m.Enabled, &m.CreatedAt); err != nil {
		return nil, notFound(err)
	}
	m.HasAuth = len(m.Sealed) > 0 || len(m.OAuth) > 0
	return m, nil
}

const mcpCols = `id, user_id, name, url, headers, oauth, enabled, created_at`

func (s *Store) collectMCP(ctx context.Context, q string, args ...any) ([]*MCPServer, error) {
	rows, err := s.DB.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*MCPServer{}
	for rows.Next() {
		m, err := scanMCP(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Store) ListMCP(ctx context.Context, userID string) ([]*MCPServer, error) {
	return s.collectMCP(ctx, `SELECT `+mcpCols+` FROM mcp_servers WHERE user_id=$1 ORDER BY created_at`, userID)
}

func (s *Store) AllEnabledMCP(ctx context.Context) ([]*MCPServer, error) {
	return s.collectMCP(ctx, `SELECT `+mcpCols+` FROM mcp_servers WHERE enabled`)
}

func (s *Store) CreateMCP(ctx context.Context, userID, name, url string, sealed []byte) (*MCPServer, error) {
	return scanMCP(s.DB.QueryRow(ctx, `INSERT INTO mcp_servers(user_id,name,url,headers) VALUES($1,$2,$3,$4) RETURNING `+mcpCols, userID, name, url, sealed))
}

func (s *Store) SetMCPEnabled(ctx context.Context, userID, id string, on bool) (*MCPServer, error) {
	return scanMCP(s.DB.QueryRow(ctx, `UPDATE mcp_servers SET enabled=$3 WHERE id=$1 AND user_id=$2 RETURNING `+mcpCols, id, userID, on))
}

// SetMCPOAuth stores sealed tokens after a sign-in or a refresh.
func (s *Store) SetMCPOAuth(ctx context.Context, userID, id string, sealed []byte) (*MCPServer, error) {
	return scanMCP(s.DB.QueryRow(ctx, `UPDATE mcp_servers SET oauth=$3 WHERE id=$1 AND user_id=$2 RETURNING `+mcpCols, id, userID, sealed))
}

func (s *Store) DeleteMCP(ctx context.Context, userID, id string) error {
	t, err := s.DB.Exec(ctx, `DELETE FROM mcp_servers WHERE id=$1 AND user_id=$2`, id, userID)
	if err == nil && t.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

type Skill struct {
	ID          string     `json:"id"`
	BotID       string     `json:"botId,omitempty"`
	Name        string     `json:"name"`
	Description string     `json:"description"`
	Body        string     `json:"body"`
	Learned     bool       `json:"learned"`
	OwnerEdited bool       `json:"ownerEdited"`
	LastUsedAt  *time.Time `json:"lastUsedAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
}

// ErrSkillLocked is returned when a bot tries to overwrite a manual or
// owner-edited skill.
var ErrSkillLocked = errors.New("skill is locked by owner")

const skillCols = `id, COALESCE(bot_id::text,''), name, description, body, learned, owner_edited, last_used_at, created_at`

func scanSkill(r pgx.CollectableRow) (*Skill, error) {
	k := &Skill{}
	return k, r.Scan(&k.ID, &k.BotID, &k.Name, &k.Description, &k.Body, &k.Learned, &k.OwnerEdited, &k.LastUsedAt, &k.CreatedAt)
}

func (s *Store) ListSkills(ctx context.Context, userID string) ([]*Skill, error) {
	rows, err := s.DB.Query(ctx, `SELECT `+skillCols+` FROM skills WHERE user_id=$1 ORDER BY learned, name`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanSkill)
}

// ListSkillsForBot returns account-wide skills plus learned skills for botID.
func (s *Store) ListSkillsForBot(ctx context.Context, userID, botID string) ([]*Skill, error) {
	rows, err := s.DB.Query(ctx, `SELECT `+skillCols+` FROM skills
		WHERE user_id=$1 AND (bot_id IS NULL OR bot_id=$2)
		ORDER BY learned, name`, userID, botID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanSkill)
}

func (s *Store) UpsertSkill(ctx context.Context, userID string, k *Skill) (*Skill, error) {
	out := &Skill{}
	err := s.DB.QueryRow(ctx, `INSERT INTO skills(user_id,name,description,body,learned,owner_edited) VALUES($1,$2,$3,$4,false,true)
		ON CONFLICT (user_id,name) DO UPDATE SET description=EXCLUDED.description, body=EXCLUDED.body, owner_edited=true
		RETURNING `+skillCols, userID, k.Name, k.Description, k.Body).
		Scan(&out.ID, &out.BotID, &out.Name, &out.Description, &out.Body, &out.Learned, &out.OwnerEdited, &out.LastUsedAt, &out.CreatedAt)
	return out, err
}

// SaveLearnedSkill saves or patches a bot-learned procedure. Manual skills
// and owner-edited skills cannot be overwritten. Oldest unused learned skills
// beyond maxLearned are evicted LRU-style.
func (s *Store) SaveLearnedSkill(ctx context.Context, userID, botID, name, description, body string, maxLearned int) (*Skill, error) {
	if maxLearned <= 0 {
		maxLearned = 40
	}
	var out *Skill
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var learned, ownerEdited bool
		err := tx.QueryRow(ctx, `SELECT learned, owner_edited FROM skills WHERE user_id=$1 AND name=$2`, userID, name).
			Scan(&learned, &ownerEdited)
		if err == nil {
			if !learned || ownerEdited {
				return ErrSkillLocked
			}
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}

		var bid *string
		if botID != "" {
			bid = &botID
		}
		k := &Skill{}
		err = tx.QueryRow(ctx, `INSERT INTO skills(user_id,bot_id,name,description,body,learned,owner_edited,last_used_at)
			VALUES($1,$2,$3,$4,$5,true,false,now())
			ON CONFLICT (user_id,name) DO UPDATE SET
				bot_id=COALESCE(EXCLUDED.bot_id, skills.bot_id),
				description=EXCLUDED.description,
				body=EXCLUDED.body,
				last_used_at=now()
			RETURNING `+skillCols, userID, bid, name, description, body).
			Scan(&k.ID, &k.BotID, &k.Name, &k.Description, &k.Body, &k.Learned, &k.OwnerEdited, &k.LastUsedAt, &k.CreatedAt)
		if err != nil {
			return err
		}
		out = k

		// LRU eviction for learned skills that the owner has not edited.
		_, err = tx.Exec(ctx, `DELETE FROM skills WHERE id IN (
			SELECT id FROM skills
			WHERE user_id=$1 AND learned AND NOT owner_edited
			ORDER BY COALESCE(last_used_at, created_at) DESC
			OFFSET $2
		)`, userID, maxLearned)
		return err
	})
	return out, err
}

func (s *Store) TouchSkill(ctx context.Context, id string) {
	_, _ = s.DB.Exec(ctx, `UPDATE skills SET last_used_at=now() WHERE id=$1`, id)
}

// UpdateSkill changes an existing skill in place, so renaming it keeps its
// row instead of leaving the old name behind. It returns ErrNotFound when
// the skill does not belong to userID.
func (s *Store) UpdateSkill(ctx context.Context, userID, id string, k *Skill) (*Skill, error) {
	out := &Skill{}
	err := s.DB.QueryRow(ctx, `UPDATE skills SET name=$3, description=$4, body=$5, owner_edited=true
		WHERE id=$1 AND user_id=$2
		RETURNING `+skillCols, id, userID, k.Name, k.Description, k.Body).
		Scan(&out.ID, &out.BotID, &out.Name, &out.Description, &out.Body, &out.Learned, &out.OwnerEdited, &out.LastUsedAt, &out.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return out, err
}

func (s *Store) DeleteSkill(ctx context.Context, userID, id string) error {
	t, err := s.DB.Exec(ctx, `DELETE FROM skills WHERE id=$1 AND user_id=$2`, id, userID)
	if err == nil && t.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}
