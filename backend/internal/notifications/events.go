package notifications

import (
	"context"
	"encoding/json/jsontext"
	"fmt"
	"strings"

	"etheyl.local/backend/internal/store"
)

func PaymentEvent(userID int64, id, status, code string, renewal bool) Event {
	event := Event{RecipientID: userID, DedupeKey: "payment:" + id + ":" + status}
	switch status {
	case "succeeded":
		event.Type = PaymentSucceeded
		event.Params = jsontext.Value(fmt.Sprintf(`{"paymentId":%q,"renewal":%t}`, id, renewal))
	case "canceled", "review":
		event.Type = PaymentFailed
		if status == "review" {
			event.Type = PaymentReview
		}
		event.Params = jsontext.Value(fmt.Sprintf(`{"paymentId":%q,"renewal":%t,"failureCode":%q}`, id, renewal, code))
	}
	return event
}

func DeleteByPrefix(ctx context.Context, q *store.Queries, userID int64, kind Type, prefix string, unreadOnly bool) error {
	pattern := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(prefix) + "%"
	return q.DeleteNotificationPrefix(ctx, store.DeleteNotificationPrefixParams{
		Type: string(kind), UserID: userID, PrefixPattern: pattern, UnreadOnly: unreadOnly,
	})
}
