package notifications

import (
	"context"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"time"

	"etheyl.local/backend/internal/observability"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	AuthorBlocked = "author_blocked"
	AuthorDeleted = "author_deleted"

	jobBatchSize = 500
	maxAttempts  = 8
	pollInterval = 2 * time.Second
)

func (s *Service) RunJobs(ctx context.Context, pool *pgxpool.Pool) {
	ticks := time.Tick(pollInterval)
	q := store.New(pool)
	var scheduledDay string
	for ctx.Err() == nil {
		day := time.Now().UTC().Format(time.DateOnly)
		if day != scheduledDay {
			queueCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			err := q.EnqueueDailyNotificationReminders(queueCtx)
			cancel()
			if err == nil {
				scheduledDay = day
			} else if ctx.Err() == nil {
				observability.Failure(s.log, "schedule subscription reminders", err)
			}
		}
		for range 20 {
			found, err := s.ProcessJobBatch(ctx, pool)
			if err != nil && ctx.Err() == nil {
				observability.Failure(s.log, "process notification job", err)
			}
			if err != nil || !found {
				break
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticks:
		}
	}
}

// ProcessJobBatch claims one job for the duration of a single bounded batch.
func (s *Service) ProcessJobBatch(ctx context.Context, pool *pgxpool.Pool) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	tx, err := pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer rollbackJob(ctx, tx)
	q := store.New(tx)
	job, err := q.ClaimNotificationJob(ctx)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	batchErr := s.deliverJobBatch(ctx, tx, job)
	retry := false
	if batchErr != nil {
		attempt := job.Attempts + 1
		retry = attempt < maxAttempts
		status := "pending"
		if !retry {
			status = "attention"
		}
		// Store a fixed description. Driver errors can contain query values.
		delay := pollInterval << (attempt - 1)
		err = q.RetryNotificationJob(ctx, store.RetryNotificationJobParams{
			Kind: job.Kind, SubjectID: job.SubjectID, Status: status, LastError: "batch_failed",
			AvailableAt: pgtype.Timestamptz{Time: time.Now().Add(delay), Valid: true},
		})
		if err != nil {
			return true, errors.Join(batchErr, err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return true, errors.Join(batchErr, err)
	}
	if batchErr != nil && !retry {
		s.log.Error("notification job requires attention", "kind", job.Kind, "subject_id", job.SubjectID)
	}
	return true, batchErr
}

func rollbackJob(ctx context.Context, tx pgx.Tx) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
	defer cancel()
	_ = tx.Rollback(ctx)
}

func (s *Service) deliverJobBatch(ctx context.Context, tx pgx.Tx, job store.NotificationJob) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollbackJob(ctx, sp)
	if _, err := sp.Exec(ctx, "SET LOCAL lock_timeout = '750ms'; SET LOCAL statement_timeout = '4s'", pgx.QueryExecModeSimpleProtocol); err != nil {
		return err
	}
	q := store.New(sp)
	progress := store.AdvanceNotificationJobParams{
		Kind: job.Kind, SubjectID: job.SubjectID, NextCursor: job.Cursor,
		NextTime: job.CursorTime, Status: "done",
	}
	switch job.Kind {
	case string(NewPosts):
		err = s.deliverPublications(ctx, sp, q, job, &progress)
	case AuthorBlocked, AuthorDeleted:
		err = s.deliverStops(ctx, sp, q, job, &progress)
	case string(SubscriptionExpiring):
		err = s.deliverReminders(ctx, sp, q, job, &progress)
	default:
		err = ErrInvalidType
	}
	if err != nil {
		return err
	}
	if err := q.AdvanceNotificationJob(ctx, progress); err != nil {
		return err
	}
	return sp.Commit(ctx)
}

func (s *Service) deliverPublications(ctx context.Context, tx pgx.Tx, q *store.Queries, job store.NotificationJob, progress *store.AdvanceNotificationJobParams) error {
	authorID, err := q.LockNotificationPublication(ctx, store.LockNotificationPublicationParams{
		PostID: job.SubjectID, PublishedAt: job.PublishedAt,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	rows, err := q.PublicationNotificationRecipients(ctx, store.PublicationNotificationRecipientsParams{
		PostID: job.SubjectID, AfterUser: job.Cursor, BatchSize: jobBatchSize,
	})
	if err != nil {
		return err
	}
	params := jsontext.Value(fmt.Sprintf(`{"authorId":%d,"postIds":[%d]}`, authorID, job.SubjectID))
	events := make([]Event, 0, len(rows))
	for _, row := range rows {
		progress.NextCursor = row.SubscriberID
		if row.CanRead {
			events = append(events, Event{Type: NewPosts, RecipientID: row.SubscriberID, InitiatorID: authorID, Params: params})
		}
	}
	if len(rows) == jobBatchSize {
		progress.Status = "pending"
	}
	return s.EmitBatch(ctx, tx, events)
}

func (s *Service) deliverStops(ctx context.Context, tx pgx.Tx, q *store.Queries, job store.NotificationJob, progress *store.AdvanceNotificationJobParams) error {
	rows, err := q.StoppedNotificationRecipients(ctx, store.StoppedNotificationRecipientsParams{
		Kind: job.Kind, AuthorID: job.SubjectID, AfterUser: job.Cursor, BatchSize: jobBatchSize,
	})
	if err != nil {
		return err
	}
	events := make([]Event, 0, len(rows))
	for _, row := range rows {
		progress.NextCursor = row.SubscriberID
		events = append(events, Event{
			Type: SubscriptionStopped, RecipientID: row.SubscriberID,
			DedupeKey: fmt.Sprintf("sub_stopped:%d:%s", row.SubscriptionID, job.Kind),
			Params:    jsontext.Value(fmt.Sprintf(`{"subscriptionId":%d,"authorId":%d,"code":%q}`, row.SubscriptionID, job.SubjectID, job.Kind)),
		})
	}
	if len(rows) == jobBatchSize {
		progress.Status = "pending"
	}
	if err := s.EmitBatch(ctx, tx, events); err != nil {
		return err
	}
	return q.DeleteDeliveredStops(ctx, store.DeleteDeliveredStopsParams{
		Kind: job.Kind, AuthorID: job.SubjectID, ThroughUser: progress.NextCursor,
	})
}

func (s *Service) deliverReminders(ctx context.Context, tx pgx.Tx, q *store.Queries, job store.NotificationJob, progress *store.AdvanceNotificationJobParams) error {
	rows, err := q.ExpiringNotificationSubscriptions(ctx, store.ExpiringNotificationSubscriptionsParams{
		AfterID: job.Cursor, AfterTime: job.CursorTime, BatchSize: jobBatchSize,
	})
	if err != nil {
		return err
	}
	// Each EmitBatch accepts a recipient once. Put a subscriber's additional
	// agreements in subsequent batches, within the same outer transaction.
	var batches [][]Event
	occurrences := make(map[int64]int, len(rows))
	for _, row := range rows {
		progress.NextCursor, progress.NextTime = row.ID, row.PaidUntil
		until := row.PaidUntil.Time.UTC()
		event := Event{
			Type: SubscriptionExpiring, RecipientID: row.SubscriberID,
			DedupeKey: fmt.Sprintf("expiring:%d:%s", row.ID, until.Format(time.DateOnly)),
			Params:    jsontext.Value(fmt.Sprintf(`{"subscriptionId":%d,"authorId":%d,"paidUntil":%q}`, row.ID, row.AuthorID, until.Format(time.RFC3339Nano))),
		}
		index := occurrences[row.SubscriberID]
		if index == len(batches) {
			batches = append(batches, nil)
		}
		batches[index] = append(batches[index], event)
		occurrences[row.SubscriberID]++
	}
	if len(rows) == jobBatchSize {
		progress.Status = "pending"
	}
	for _, batch := range batches {
		if err := s.EmitBatch(ctx, tx, batch); err != nil {
			return err
		}
	}
	return nil
}
