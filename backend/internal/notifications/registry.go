package notifications

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"regexp"
	"slices"
	"strconv"
	"time"
)

type Category string

const (
	Content      Category = "content"
	Interactions Category = "interactions"
	Audience     Category = "audience"
	Billing      Category = "billing"
	Moderation   Category = "moderation"
	Security     Category = "security"
)

type categoryDefinition struct {
	category Category
	locked   bool
}

var categories = [...]categoryDefinition{
	{Content, false},
	{Interactions, false},
	{Audience, false},
	{Billing, true},
	{Moderation, true},
	{Security, true},
}

func (c Category) Valid() bool {
	return slices.ContainsFunc(categories[:], func(d categoryDefinition) bool { return d.category == c })
}

func (c Category) locked() bool {
	return slices.Contains(categories[:], categoryDefinition{c, true})
}

type Type string

const (
	NewPosts             Type = "new_posts"
	PostComments         Type = "post_comments"
	PostLikes            Type = "post_likes"
	NewSubscription      Type = "new_subscription"
	SubscriptionExpiring Type = "subscription_expiring"
	SubscriptionStopped  Type = "subscription_stopped"
	PaymentSucceeded     Type = "payment_succeeded"
	PaymentFailed        Type = "payment_failed"
	PaymentReview        Type = "payment_review"
	ContentHidden        Type = "content_hidden"
	ContentRestored      Type = "content_restored"
	AccountUnblocked     Type = "account_unblocked"
	PasswordChanged      Type = "password_changed"
	EmailChangeRequested Type = "email_change_requested"
	EmailChanged         Type = "email_changed"
)

type recipientRole int

const (
	accountOwner recipientRole = iota
	subscriberToAuthor
	postOwner
	tierOwner
	subscriptionOwner
	paymentOwner
	moderatedContentOwner
)

type definition struct {
	category  Category
	recipient recipientRole
	group     func(parameters) int64
	required  []parameter
}

type parameters struct {
	authorID       int64
	postIDs        []int64
	postID         int64
	tierID         int64
	subscriptionID int64
	paidUntil      time.Time
	paymentID      string
	renewal        bool
	code           string
	targetKind     string
	targetID       int64
}

type parameter struct {
	name string
	set  func(*parameters, jsontext.Value) bool
}

func field[T any](name string, dest func(*parameters) *T, valid func(T) bool) parameter {
	return parameter{name, func(p *parameters, raw jsontext.Value) bool {
		value := dest(p)
		return raw.Kind() != 'n' && json.Unmarshal(raw, value) == nil && (valid == nil || valid(*value))
	}}
}

func positive(id int64) bool { return id > 0 }

func recentPosts(ids []int64) bool {
	if len(ids) < 1 || len(ids) > 3 {
		return false
	}
	for i, id := range ids {
		if id <= 0 || slices.Contains(ids[:i], id) {
			return false
		}
	}
	return true
}

var paymentIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

func commonPaymentFailure(code string) bool {
	switch code {
	case "payment_canceled", "provider_rejected", "provider_unavailable", "renewal_stopped", "unknown_result",
		"author_blocked", "account_blocked", "author_deleted", "account_deleted", "tier_archived", "canceled":
		return true
	}
	return false
}

var (
	authorID = field("authorId", func(p *parameters) *int64 { return &p.authorID }, positive)
	postIDs  = field("postIds", func(p *parameters) *[]int64 { return &p.postIDs }, recentPosts)
	postID   = field("postId", func(p *parameters) *int64 { return &p.postID }, positive)
	tierID   = field("tierId", func(p *parameters) *int64 { return &p.tierID }, positive)

	subscriptionID = field("subscriptionId", func(p *parameters) *int64 { return &p.subscriptionID }, positive)
	paidUntil      = field("paidUntil", func(p *parameters) *time.Time { return &p.paidUntil }, func(t time.Time) bool {
		return !t.IsZero() && t.UTC().Year() >= 1 && t.UTC().Year() <= 9999
	})
	stopCode = field("code", func(p *parameters) *string { return &p.code }, func(code string) bool {
		switch code {
		case "canceled", "tier_archived", "author_blocked", "account_blocked", "author_deleted", "account_deleted",
			"payment_canceled", "provider_rejected":
			return true
		}
		return false
	})

	paymentID   = field("paymentId", func(p *parameters) *string { return &p.paymentID }, paymentIDPattern.MatchString)
	renewal     = field("renewal", func(p *parameters) *bool { return &p.renewal }, nil)
	failureCode = field("failureCode", func(p *parameters) *string { return &p.code }, commonPaymentFailure)
	reviewCode  = field("failureCode", func(p *parameters) *string { return &p.code }, func(code string) bool {
		switch code {
		case "provider_mismatch", "unexpected_status", "moderation_unknown_result", "moderation_payment_captured":
			return true
		}
		return commonPaymentFailure(code)
	})

	targetKind = field("targetKind", func(p *parameters) *string { return &p.targetKind }, func(kind string) bool {
		return kind == "post" || kind == "comment"
	})
	targetID = field("targetId", func(p *parameters) *int64 { return &p.targetID }, positive)
)

var registry = map[Type]definition{
	NewPosts:             {Content, subscriberToAuthor, func(p parameters) int64 { return p.authorID }, []parameter{authorID, postIDs}},
	PostComments:         {Interactions, postOwner, func(p parameters) int64 { return p.postID }, []parameter{postID}},
	PostLikes:            {Interactions, postOwner, func(p parameters) int64 { return p.postID }, []parameter{postID}},
	NewSubscription:      {Audience, tierOwner, func(p parameters) int64 { return p.tierID }, []parameter{tierID}},
	SubscriptionExpiring: {Billing, subscriptionOwner, nil, []parameter{subscriptionID, authorID, paidUntil}},
	SubscriptionStopped:  {Billing, subscriptionOwner, nil, []parameter{subscriptionID, authorID, stopCode}},
	PaymentSucceeded:     {Billing, paymentOwner, nil, []parameter{paymentID, renewal}},
	PaymentFailed:        {Billing, paymentOwner, nil, []parameter{paymentID, renewal, failureCode}},
	PaymentReview:        {Billing, paymentOwner, nil, []parameter{paymentID, renewal, reviewCode}},
	ContentHidden:        {Moderation, moderatedContentOwner, nil, []parameter{targetKind, targetID}},
	ContentRestored:      {Moderation, moderatedContentOwner, nil, []parameter{targetKind, targetID}},
	AccountUnblocked:     {Moderation, accountOwner, nil, nil},
	PasswordChanged:      {Security, accountOwner, nil, nil},
	EmailChangeRequested: {Security, accountOwner, nil, nil},
	EmailChanged:         {Security, accountOwner, nil, nil},
}

var (
	ErrInvalidType   = errors.New("invalid notification type")
	ErrInvalidParams = errors.New("invalid notification params")
	ErrInvalidKeys   = errors.New("invalid notification keys")
)

func (d definition) parse(raw jsontext.Value) (parameters, error) {
	var p parameters
	if len(raw) == 0 && len(d.required) == 0 {
		return p, nil
	}
	var values map[string]jsontext.Value
	if len(raw) > 2048 || raw.Kind() != '{' || json.Unmarshal(raw, &values) != nil || len(values) != len(d.required) {
		return p, ErrInvalidParams
	}
	for _, f := range d.required {
		if !f.set(&p, values[f.name]) {
			return p, ErrInvalidParams
		}
	}
	return p, nil
}

func (d definition) groupKey(kind Type, p parameters) string {
	if d.group == nil {
		return ""
	}
	return string(kind) + ":" + strconv.FormatInt(d.group(p), 10)
}
