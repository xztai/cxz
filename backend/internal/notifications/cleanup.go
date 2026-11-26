package notifications

import (
	"context"
	"log/slog"
	"time"

	"etheyl.local/backend/internal/observability"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5/pgtype"
)

func Cleanup(ctx context.Context, q *store.Queries, now time.Time) error {
	cutoffs := store.DeleteExpiredNotificationsParams{
		ReadCutoff: pgtype.Timestamptz{Time: now.UTC().AddDate(0, 0, -90), Valid: true},
		AllCutoff:  pgtype.Timestamptz{Time: now.UTC().AddDate(0, 0, -180), Valid: true},
	}
	for {
		n, err := q.DeleteExpiredNotifications(ctx, cutoffs)
		if err != nil {
			return err
		}
		if n < 1000 {
			break
		}
	}
	for {
		n, err := q.DeleteOverflowNotifications(ctx)
		if err != nil || n < 1000 {
			return err
		}
	}
}

func RunCleanup(ctx context.Context, q *store.Queries, log *slog.Logger) {
	ticks := time.Tick(time.Hour)
	for ctx.Err() == nil {
		run, cancel := context.WithTimeout(ctx, time.Minute)
		err := Cleanup(run, q, time.Now())
		cancel()
		if err != nil && ctx.Err() == nil {
			observability.Failure(log, "notification cleanup", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticks:
		}
	}
}
