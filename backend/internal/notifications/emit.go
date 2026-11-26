package notifications

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"regexp"
	"time"

	"etheyl.local/backend/internal/observability"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
)

type Event struct {
	Type        Type
	RecipientID int64
	InitiatorID int64
	Params      jsontext.Value
	GroupKey    string
	DedupeKey   string
}

type Service struct {
	log *slog.Logger
}

func New(log *slog.Logger) *Service {
	return &Service{log: log}
}

var (
	dedupePattern         = regexp.MustCompile(`^[A-Za-z0-9:_-]{1,128}$`)
	ErrDuplicateRecipient = errors.New("duplicate notification recipient in batch")
)

type delivery struct {
	UserID int64          `json:"user_id"`
	Params jsontext.Value `json:"params"`
	Key    string         `json:"delivery_key"`
	group  bool
}

func (d definition) prepare(event Event) (delivery, error) {
	p, err := d.parse(event.Params)
	if err != nil {
		return delivery{}, err
	}
	groupKey := d.groupKey(event.Type, p)
	if (event.GroupKey != "" && event.GroupKey != groupKey) ||
		(event.DedupeKey != "" && !dedupePattern.MatchString(event.DedupeKey)) {
		return delivery{}, ErrInvalidKeys
	}
	row := delivery{UserID: event.RecipientID, Params: event.Params}
	if len(row.Params) == 0 {
		row.Params = jsontext.Value("{}")
	}
	if event.DedupeKey != "" {
		row.Key = event.DedupeKey
	} else if groupKey != "" {
		row.Key, row.group = groupKey, true
	}
	return row, nil
}

// Emit writes within tx. Notification failures are logged and callers may ignore
// the returned error. The caller retains ownership of the enclosing transaction.
func (s *Service) Emit(ctx context.Context, tx pgx.Tx, event Event) error {
	return s.EmitBatch(ctx, tx, []Event{event})
}

// EmitBatch writes events of one type for distinct recipients. Each recipient
// can have distinct parameters and keys.
func (s *Service) EmitBatch(ctx context.Context, tx pgx.Tx, events []Event) (err error) {
	defer func() {
		if err != nil {
			// An unrecognized type may contain arbitrary caller input.
			observability.Failure(s.log, "notification emit", err)
		}
	}()
	if len(events) == 0 {
		return nil
	}
	kind := events[0].Type
	d, ok := registry[kind]
	if !ok {
		return ErrInvalidType
	}
	ids := make([]int64, 0, len(events))
	deliveries := make(map[int64]delivery, len(events))
	for _, event := range events {
		if event.Type != kind {
			return ErrInvalidType
		}
		row, err := d.prepare(event)
		if err != nil {
			return err
		}
		if event.RecipientID <= 0 || event.RecipientID == event.InitiatorID {
			continue
		}
		if _, ok := deliveries[event.RecipientID]; ok {
			return ErrDuplicateRecipient
		}
		ids = append(ids, event.RecipientID)
		deliveries[event.RecipientID] = row
	}
	if len(ids) == 0 {
		return nil
	}

	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() {
		rollbackCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
		defer cancel()
		if rollbackErr := sp.Rollback(rollbackCtx); rollbackErr != nil && !errors.Is(rollbackErr, pgx.ErrTxClosed) {
			err = errors.Join(err, rollbackErr)
		}
	}()
	q := store.New(sp)
	ids, err = q.LockNotificationRecipients(ctx, store.LockNotificationRecipientsParams{
		UserIds: ids, AllowBlocked: kind == AccountUnblocked,
	})
	if err != nil {
		return err
	}
	if len(ids) > 0 && !d.category.locked() {
		disabled, err := q.NotificationRecipientsWithPreference(ctx, store.NotificationRecipientsWithPreferenceParams{
			UserIds: ids, Category: string(d.category),
		})
		if err != nil {
			return err
		}
		for _, id := range disabled {
			delete(deliveries, id)
		}
	}
	var plain, grouped []delivery
	for _, id := range ids {
		if row, ok := deliveries[id]; ok {
			if row.group {
				grouped = append(grouped, row)
			} else {
				plain = append(plain, row)
			}
		}
	}
	if len(plain) > 0 {
		raw, err := json.Marshal(plain)
		if err != nil {
			return err
		}
		if err := q.InsertNotifications(ctx, store.InsertNotificationsParams{
			Type: string(kind), Category: string(d.category), Deliveries: raw,
		}); err != nil {
			return err
		}
	}
	if len(grouped) > 0 {
		raw, err := json.Marshal(grouped)
		if err != nil {
			return err
		}
		if err := q.GroupNotifications(ctx, store.GroupNotificationsParams{
			Type: string(kind), Category: string(d.category), Deliveries: raw, MergePostIds: kind == NewPosts,
		}); err != nil {
			return err
		}
	}
	return sp.Commit(ctx)
}
