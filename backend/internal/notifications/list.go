package notifications

import (
	"context"
	"strconv"
	"time"

	"etheyl.local/backend/internal/store"
)

type Notification struct {
	ID           string        `json:"id"`
	Type         Type          `json:"type"`
	Category     Category      `json:"category"`
	Count        int64         `json:"count"`
	CreatedAt    time.Time     `json:"createdAt"`
	UpdatedAt    time.Time     `json:"updatedAt"`
	Read         bool          `json:"read"`
	Available    bool          `json:"available"`
	Author       *Author       `json:"author"`
	Post         *Post         `json:"post"`
	Tier         *Tier         `json:"tier"`
	Subscription *Subscription `json:"subscription"`
	Payment      *Payment      `json:"payment"`
	Code         *string       `json:"code"`
}

type Author struct {
	Nickname    string `json:"nickname"`
	DisplayName string `json:"displayName"`
}

type Post struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

type Tier struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type Subscription struct {
	ID        string     `json:"id"`
	PaidUntil *time.Time `json:"paidUntil"`
}

type Payment struct {
	ID            string `json:"id"`
	AmountKopecks int64  `json:"amountKopecks"`
	Status        string `json:"status"`
}

type targets struct {
	posts         map[int64]store.NotificationPostsRow
	comments      map[int64]store.NotificationCommentPostsRow
	tiers         map[int64]store.NotificationTiersRow
	subscriptions map[int64]store.NotificationSubscriptionsRow
	payments      map[string]store.NotificationPaymentsRow
}

// Resolve fetches at most one batch per entity kind. The caller supplies the
// same read-only snapshot used to fetch rows.
func Resolve(ctx context.Context, q *store.Queries, viewer int64, rows []store.Notification) ([]Notification, error) {
	var posts, comments, tiers, subscriptions []int64
	var payments []string
	items := make([]Notification, len(rows))
	parsed := make([]parameters, len(rows))
	valid := make([]bool, len(rows))
	for i, r := range rows {
		items[i] = Notification{
			ID: idString(r.ID), Type: Type(r.Type), Category: Category(r.Category), Count: r.Count,
			CreatedAt: r.CreatedAt.Time.UTC(), UpdatedAt: r.UpdatedAt.Time.UTC(), Read: r.ReadAt.Valid,
		}
		d, ok := registry[items[i].Type]
		if !ok || d.category != items[i].Category {
			continue
		}
		p, err := d.parse(r.Params)
		if err != nil {
			continue
		}
		parsed[i], valid[i] = p, true
		switch d.recipient {
		case subscriberToAuthor:
			posts = append(posts, p.postIDs...)
		case postOwner:
			posts = append(posts, p.postID)
		case moderatedContentOwner:
			if p.targetKind == "post" {
				posts = append(posts, p.targetID)
			} else {
				comments = append(comments, p.targetID)
			}
		case tierOwner:
			tiers = append(tiers, p.tierID)
		case subscriptionOwner:
			subscriptions = append(subscriptions, p.subscriptionID)
		case paymentOwner:
			payments = append(payments, p.paymentID)
		}
	}

	var t targets
	if len(posts) > 0 {
		values, err := q.NotificationPosts(ctx, store.NotificationPostsParams{ViewerID: viewer, PostIds: posts})
		if err != nil {
			return nil, err
		}
		t.posts = make(map[int64]store.NotificationPostsRow, len(values))
		for _, value := range values {
			t.posts[value.ID] = value
		}
	}
	if len(comments) > 0 {
		values, err := q.NotificationCommentPosts(ctx, store.NotificationCommentPostsParams{ViewerID: viewer, CommentIds: comments})
		if err != nil {
			return nil, err
		}
		t.comments = make(map[int64]store.NotificationCommentPostsRow, len(values))
		for _, value := range values {
			t.comments[value.CommentID] = value
		}
	}
	if len(tiers) > 0 {
		values, err := q.NotificationTiers(ctx, store.NotificationTiersParams{ViewerID: viewer, TierIds: tiers})
		if err != nil {
			return nil, err
		}
		t.tiers = make(map[int64]store.NotificationTiersRow, len(values))
		for _, value := range values {
			t.tiers[value.ID] = value
		}
	}
	if len(subscriptions) > 0 {
		values, err := q.NotificationSubscriptions(ctx, store.NotificationSubscriptionsParams{ViewerID: viewer, SubscriptionIds: subscriptions})
		if err != nil {
			return nil, err
		}
		t.subscriptions = make(map[int64]store.NotificationSubscriptionsRow, len(values))
		for _, value := range values {
			t.subscriptions[value.ID] = value
		}
	}
	if len(payments) > 0 {
		values, err := q.NotificationPayments(ctx, store.NotificationPaymentsParams{ViewerID: viewer, PaymentIds: payments})
		if err != nil {
			return nil, err
		}
		t.payments = make(map[string]store.NotificationPaymentsRow, len(values))
		for _, value := range values {
			t.payments[value.ID] = value
		}
	}
	for i := range items {
		if valid[i] {
			t.populate(&items[i], parsed[i], viewer)
		}
	}
	return items, nil
}

func idString(id int64) string { return strconv.FormatInt(id, 10) }

func (n *Notification) showPost(id int64, title, nickname, name string) {
	n.Available = true
	n.Post = &Post{idString(id), title}
	n.Author = &Author{nickname, name}
}

func (t targets) populate(n *Notification, p parameters, viewer int64) {
	switch registry[n.Type].recipient {
	case accountOwner:
		n.Available = true
	case subscriberToAuthor:
		for _, id := range p.postIDs {
			if row, ok := t.posts[id]; ok && row.AuthorID == p.authorID {
				n.showPost(row.ID, row.Title, row.Nickname, row.DisplayName)
				break
			}
		}
	case postOwner:
		if row, ok := t.posts[p.postID]; ok && row.AuthorID == viewer {
			n.showPost(row.ID, row.Title, row.Nickname, row.DisplayName)
		}
	case moderatedContentOwner:
		if p.targetKind == "post" {
			if row, ok := t.posts[p.targetID]; ok && row.AuthorID == viewer {
				n.showPost(row.ID, row.Title, row.Nickname, row.DisplayName)
			}
		} else if row, ok := t.comments[p.targetID]; ok {
			n.showPost(row.ID, row.Title, row.Nickname, row.DisplayName)
		}
	case tierOwner:
		if row, ok := t.tiers[p.tierID]; ok {
			n.Available = true
			n.Tier = &Tier{idString(row.ID), row.Name}
		}
	case subscriptionOwner:
		if row, ok := t.subscriptions[p.subscriptionID]; ok && row.AuthorID == p.authorID {
			n.Available = true
			n.Author = &Author{row.Nickname, row.DisplayName}
			n.Tier = &Tier{idString(row.TierID), row.TierName}
			n.Subscription = &Subscription{ID: idString(row.ID)}
			if !p.paidUntil.IsZero() {
				n.Subscription.PaidUntil = new(p.paidUntil.UTC())
			} else if row.PaidUntil.Valid {
				n.Subscription.PaidUntil = new(row.PaidUntil.Time.UTC())
			}
		}
	case paymentOwner:
		if row, ok := t.payments[p.paymentID]; ok {
			n.Available = true
			n.Payment = &Payment{row.ID, row.AmountKopecks, row.Status}
		}
	}
	if n.Available && p.code != "" {
		n.Code = new(p.code)
	}
}
