package billing

import (
	"context"

	"etheyl.local/backend/internal/notifications"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func (s *Service) markForReview(ctx context.Context, p store.Payment, reason string) error {
	tx, q, a, err := s.lockAgreement(ctx, p.AgreementID, 0)
	if err != nil {
		return err
	}
	defer rollback(tx)
	if err := s.reviewPayment(ctx, tx, q, a, p, reason); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) reviewPayment(ctx context.Context, tx pgx.Tx, q *store.Queries, a store.BillingAgreement, p store.Payment, reason string) error {
	n, err := q.ReviewPayment(ctx, store.ReviewPaymentParams{ID: p.ID, FailureCode: reason})
	if err == nil && n > 0 {
		_ = s.notices.Emit(ctx, tx, notifications.PaymentEvent(a.SubscriberID, p.ID, "review", reason, p.Renewal))
	}
	return err
}

func (s *Service) finishPayment(ctx context.Context, tx pgx.Tx, q *store.Queries, a store.BillingAgreement, p store.Payment, update store.FinishPaymentParams) error {
	if err := q.FinishPayment(ctx, update); err != nil {
		return err
	}
	if update.FailureCode == "renewal_stopped" && a.StoppedReason == "canceled" {
		return nil
	}
	event := notifications.PaymentEvent(a.SubscriberID, p.ID, update.Status, update.FailureCode, p.Renewal)
	_ = s.notices.Emit(ctx, tx, event)
	if p.Status == "review" && update.Status == "review" {
		return q.RefreshPaymentReviewNotice(ctx, store.RefreshPaymentReviewNoticeParams{
			UserID: a.SubscriberID, DedupeKey: pgtype.Text{String: event.DedupeKey, Valid: true}, FailureCode: update.FailureCode,
		})
	}
	return nil
}
