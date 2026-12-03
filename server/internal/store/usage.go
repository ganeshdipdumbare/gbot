package store

import (
	"context"
	"time"
)

type UsageRecord struct {
	ID           string    `json:"id"`
	UserID       string    `json:"userId"`
	BotID        string    `json:"botId,omitempty"`
	RoutineID    string    `json:"routineId,omitempty"`
	RunID        string    `json:"runId,omitempty"`
	Model        string    `json:"model"`
	InputTokens  int       `json:"inputTokens"`
	OutputTokens int       `json:"outputTokens"`
	CostUSD      float64   `json:"costUsd"`
	Source       string    `json:"source"`
	CreatedAt    time.Time `json:"createdAt"`
}

type DailySpend struct {
	Day     string  `json:"day"`
	CostUSD float64 `json:"costUsd"`
	Tokens  int     `json:"tokens"`
}

type RoutineForecast struct {
	RoutineID      string  `json:"routineId"`
	Name           string  `json:"name"`
	Runs30d        int     `json:"runs30d"`
	Spend30dUSD    float64 `json:"spend30dUsd"`
	ProjectedMonth float64 `json:"projectedMonthUsd"`
}

type UsageLimits struct {
	MonthlyLimitUSD *float64 `json:"monthlyLimitUsd"`
	TaskCheckinUSD  *float64 `json:"taskCheckinUsd"`
}

type QuietHours struct {
	Start    *int   `json:"quietStart"` // 0-23, nil = off
	End      *int   `json:"quietEnd"`   // 0-23, nil = off
	Timezone string `json:"timezone"`
}

type UsageSummary struct {
	MonthSpendUSD   float64           `json:"monthSpendUsd"`
	MonthTokens     int               `json:"monthTokens"`
	MonthlyLimitUSD *float64          `json:"monthlyLimitUsd"`
	TaskCheckinUSD  *float64          `json:"taskCheckinUsd"`
	Daily           []DailySpend      `json:"daily"`
	Routines        []RoutineForecast `json:"routines"`
	Recent          []UsageRecord     `json:"recent"`
}

func (s *Store) RecordUsage(ctx context.Context, rec UsageRecord) error {
	var botID, routineID, runID *string
	if rec.BotID != "" {
		botID = &rec.BotID
	}
	if rec.RoutineID != "" {
		routineID = &rec.RoutineID
	}
	if rec.RunID != "" {
		runID = &rec.RunID
	}
	if rec.Source == "" {
		rec.Source = "chat"
	}
	_, err := s.DB.Exec(ctx, `INSERT INTO usage_ledger(user_id,bot_id,routine_id,run_id,model,input_tokens,output_tokens,cost_usd,source)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
		rec.UserID, botID, routineID, runID, rec.Model, rec.InputTokens, rec.OutputTokens, rec.CostUSD, rec.Source)
	return err
}

func monthStartUTC(now time.Time) time.Time {
	u := now.UTC()
	return time.Date(u.Year(), u.Month(), 1, 0, 0, 0, 0, time.UTC)
}

func (s *Store) MonthlySpend(ctx context.Context, userID string, now time.Time) (float64, error) {
	var total float64
	err := s.DB.QueryRow(ctx, `SELECT COALESCE(SUM(cost_usd), 0) FROM usage_ledger
		WHERE user_id=$1 AND created_at >= $2`, userID, monthStartUTC(now)).Scan(&total)
	return total, err
}

func (s *Store) GetUsageLimits(ctx context.Context, userID string) (UsageLimits, error) {
	var out UsageLimits
	err := s.DB.QueryRow(ctx, `SELECT monthly_limit_usd, task_checkin_usd FROM users WHERE id=$1`, userID).
		Scan(&out.MonthlyLimitUSD, &out.TaskCheckinUSD)
	return out, err
}

func (s *Store) SetUsageLimits(ctx context.Context, userID string, monthlyLimit, taskCheckin *float64) error {
	_, err := s.DB.Exec(ctx, `UPDATE users SET monthly_limit_usd=$2, task_checkin_usd=$3 WHERE id=$1`,
		userID, monthlyLimit, taskCheckin)
	return err
}

func (s *Store) GetQuietHours(ctx context.Context, userID string) (QuietHours, error) {
	var out QuietHours
	var s16, e16 *int16
	err := s.DB.QueryRow(ctx, `SELECT quiet_start, quiet_end, timezone FROM users WHERE id=$1`, userID).
		Scan(&s16, &e16, &out.Timezone)
	if err != nil {
		return out, err
	}
	if s16 != nil {
		v := int(*s16)
		out.Start = &v
	}
	if e16 != nil {
		v := int(*e16)
		out.End = &v
	}
	if out.Timezone == "" {
		out.Timezone = "UTC"
	}
	return out, nil
}

func (s *Store) SetQuietHours(ctx context.Context, userID string, start, end *int, tz string) error {
	if tz == "" {
		tz = "UTC"
	}
	_, err := s.DB.Exec(ctx, `UPDATE users SET quiet_start=$2, quiet_end=$3, timezone=$4 WHERE id=$1`,
		userID, start, end, tz)
	return err
}

func (s *Store) UsageSummaryFor(ctx context.Context, userID string, now time.Time) (*UsageSummary, error) {
	since := monthStartUTC(now)
	limits, err := s.GetUsageLimits(ctx, userID)
	if err != nil {
		return nil, err
	}
	out := &UsageSummary{
		MonthlyLimitUSD: limits.MonthlyLimitUSD,
		TaskCheckinUSD:  limits.TaskCheckinUSD,
		Daily:           []DailySpend{},
		Routines:        []RoutineForecast{},
		Recent:          []UsageRecord{},
	}

	if err := s.DB.QueryRow(ctx, `SELECT COALESCE(SUM(cost_usd),0), COALESCE(SUM(input_tokens + output_tokens),0)
		FROM usage_ledger WHERE user_id=$1 AND created_at >= $2`, userID, since).
		Scan(&out.MonthSpendUSD, &out.MonthTokens); err != nil {
		return nil, err
	}

	rows, err := s.DB.Query(ctx, `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
		COALESCE(SUM(cost_usd),0), COALESCE(SUM(input_tokens + output_tokens),0)
		FROM usage_ledger WHERE user_id=$1 AND created_at >= $2
		GROUP BY day ORDER BY day`, userID, since)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var d DailySpend
		if err := rows.Scan(&d.Day, &d.CostUSD, &d.Tokens); err != nil {
			rows.Close()
			return nil, err
		}
		out.Daily = append(out.Daily, d)
	}
	rows.Close()

	// Per-routine 30-day spend and projected monthly cost.
	ago30 := now.UTC().Add(-30 * 24 * time.Hour)
	rRows, err := s.DB.Query(ctx, `SELECT u.routine_id::text, COALESCE(r.name, 'Deleted routine'),
		COUNT(*), COALESCE(SUM(u.cost_usd), 0), MIN(u.created_at)
		FROM usage_ledger u
		LEFT JOIN routines r ON r.id = u.routine_id
		WHERE u.user_id=$1 AND u.routine_id IS NOT NULL AND u.created_at >= $2
		GROUP BY u.routine_id, r.name ORDER BY SUM(u.cost_usd) DESC`, userID, ago30)
	if err != nil {
		return nil, err
	}
	for rRows.Next() {
		var rf RoutineForecast
		var firstAt time.Time
		if err := rRows.Scan(&rf.RoutineID, &rf.Name, &rf.Runs30d, &rf.Spend30dUSD, &firstAt); err != nil {
			rRows.Close()
			return nil, err
		}
		spanDays := now.UTC().Sub(firstAt).Hours() / 24.0
		if spanDays < 1 {
			spanDays = 1
		}
		if spanDays > 30 {
			spanDays = 30
		}
		rf.ProjectedMonth = rf.Spend30dUSD / spanDays * 30.0
		out.Routines = append(out.Routines, rf)
	}
	rRows.Close()

	recent, err := s.ListUsageForExport(ctx, userID, 50)
	if err != nil {
		return nil, err
	}
	out.Recent = recent
	return out, nil
}

func (s *Store) ListUsageForExport(ctx context.Context, userID string, limit int) ([]UsageRecord, error) {
	if limit <= 0 || limit > 5000 {
		limit = 500
	}
	rows, err := s.DB.Query(ctx, `SELECT id::text, user_id::text, COALESCE(bot_id::text,''),
		COALESCE(routine_id::text,''), COALESCE(run_id::text,''), model,
		input_tokens, output_tokens, cost_usd, source, created_at
		FROM usage_ledger WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2`, userID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []UsageRecord{}
	for rows.Next() {
		var r UsageRecord
		if err := rows.Scan(&r.ID, &r.UserID, &r.BotID, &r.RoutineID, &r.RunID,
			&r.Model, &r.InputTokens, &r.OutputTokens, &r.CostUSD, &r.Source, &r.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}
