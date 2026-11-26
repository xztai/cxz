package notifications

import (
	"context"
	"errors"

	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
)

type Preference struct {
	Category Category `json:"category"`
	Enabled  bool     `json:"enabled"`
	Locked   bool     `json:"locked"`
}

type PreferenceChange struct {
	Category Category `json:"category"`
	Enabled  *bool    `json:"enabled"`
}

type Preferences struct {
	Categories []Preference `json:"categories"`
}

var (
	ErrInvalidPreference = errors.New("invalid notification preference")
	ErrCategoryLocked    = errors.New("notification category is locked")
)

func GetPreferences(ctx context.Context, q *store.Queries, userID int64) (Preferences, error) {
	rows, err := q.ListNotificationPreferences(ctx, userID)
	if err != nil {
		return Preferences{}, err
	}
	disabled := make(map[Category]bool, len(rows))
	for _, r := range rows {
		disabled[Category(r.Category)] = !r.Enabled
	}
	prefs := Preferences{Categories: make([]Preference, 0, len(categories))}
	for _, d := range categories {
		prefs.Categories = append(prefs.Categories, Preference{d.category, d.locked || !disabled[d.category], d.locked})
	}
	return prefs, nil
}

func UpdatePreferences(ctx context.Context, q *store.Queries, userID int64, changes []PreferenceChange) (Preferences, error) {
	if changes == nil || len(changes) > len(categories) {
		return Preferences{}, ErrInvalidPreference
	}
	args := store.UpsertNotificationPreferencesParams{UserID: userID}
	seen := make(map[Category]bool, len(changes))
	for _, p := range changes {
		if !p.Category.Valid() || p.Enabled == nil || seen[p.Category] {
			return Preferences{}, ErrInvalidPreference
		}
		if p.Category.locked() && !*p.Enabled {
			return Preferences{}, ErrCategoryLocked
		}
		seen[p.Category] = true
		args.Categories = append(args.Categories, string(p.Category))
		args.EnabledFlags = append(args.EnabledFlags, *p.Enabled)
	}
	if len(changes) > 0 {
		// Share the account deletion lock so preferences cannot be recreated after deletion.
		users, err := q.LockNotificationRecipients(ctx, store.LockNotificationRecipientsParams{UserIds: []int64{userID}})
		if err != nil {
			return Preferences{}, err
		}
		if len(users) == 0 {
			return Preferences{}, pgx.ErrNoRows
		}
		if err := q.UpsertNotificationPreferences(ctx, args); err != nil {
			return Preferences{}, err
		}
	}
	return GetPreferences(ctx, q, userID)
}
