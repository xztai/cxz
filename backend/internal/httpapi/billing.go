package httpapi

import (
	"encoding/json/v2"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"etheyl.local/backend/internal/auth"
	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type PaymentParty struct {
	Nickname    string  `json:"nickname"`
	DisplayName string  `json:"displayName"`
	TierID      *string `json:"tierId"`
	TierName    string  `json:"tierName"`
}

type PaymentHistory struct {
	PaymentParty
	ID            string  `json:"id"`
	AgreementID   string  `json:"agreementId"`
	Status        string  `json:"status"`
	AmountKopecks int64   `json:"amountKopecks"`
	Renewal       bool    `json:"renewal"`
	Test          bool    `json:"test"`
	CreatedAt     string  `json:"createdAt"`
	PeriodStart   *string `json:"periodStart"`
	PeriodEnd     *string `json:"periodEnd"`
	FailureCode   string  `json:"failureCode"`
}

type Payment struct {
	PaymentHistory
	ConfirmationURL string         `json:"confirmationUrl"`
	Avatar          *ImageMetadata `json:"avatar"`
}

func paymentPartyDTO(nickname, displayName string, tierID int64, tierName string, authorDeleted bool) PaymentParty {
	party := PaymentParty{Nickname: nickname, DisplayName: displayName, TierName: tierName}
	if authorDeleted {
		party.Nickname = auth.DeletedAuthorNickname
	} else {
		party.TierID = new(strconv.FormatInt(tierID, 10))
	}
	return party
}

func billingTime(t pgtype.Timestamptz) *string {
	if !t.Valid {
		return nil
	}
	return new(t.Time.UTC().Format(time.RFC3339))
}
func paymentDTO(p store.PaymentDetailsRow) Payment {
	if p.ModerationHold || p.Status != "pending" || p.Renewal {
		p.ConfirmationUrl = ""
	}
	var avatar *ImageMetadata
	if p.AvatarSha256 != "" {
		avatar = publicImageMetadata(p.Nickname, "avatar", p.AvatarSha256, p.AvatarContentType, p.AvatarSizeBytes, p.AvatarWidth, p.AvatarHeight)
	}
	return Payment{
		PaymentParty: paymentPartyDTO(p.Nickname, p.DisplayName, p.TierID, p.TierName, p.AuthorDeleted),
		ID:           p.ID, AgreementID: strconv.FormatInt(p.AgreementID, 10), Status: p.Status, AmountKopecks: p.AmountKopecks,
		ConfirmationURL: p.ConfirmationUrl, Renewal: p.Renewal, Test: true, CreatedAt: p.CreatedAt.Time.UTC().Format(time.RFC3339),
		PeriodStart: billingTime(p.PeriodStart), PeriodEnd: billingTime(p.PeriodEnd), FailureCode: p.FailureCode,
		Avatar: avatar,
	}
}
func (s *Server) checkout(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	in, err := decode[struct {
		TierID    string `json:"tierId"`
		Price     *int64 `json:"priceKopecks"`
		AutoRenew *bool  `json:"autoRenew"`
	}](r)
	if err != nil {
		return err
	}
	id, err := strconv.ParseInt(in.TierID, 10, 64)
	if err != nil || id < 1 || in.Price == nil || in.AutoRenew == nil {
		return invalid()
	}
	p, err := s.billing.Checkout(r.Context(), u.ID, id, *in.Price, *in.AutoRenew)
	if err != nil {
		return err
	}
	return respond(w, 202, map[string]any{"payment": paymentDTO(p)})
}
func (s *Server) getPayment(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	id := r.PathValue("id")
	if strings.ContainsRune(id, 0) {
		return missing()
	}
	p, err := s.q.PaymentDetails(r.Context(), store.PaymentDetailsParams{ID: id, SubscriberID: u.ID})
	if errors.Is(err, pgx.ErrNoRows) {
		return missing()
	}
	if err != nil {
		return err
	}
	return respond(w, 200, map[string]any{"payment": paymentDTO(p)})
}
func (s *Server) ownSubscriptions(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	offset, err := postOffset(r)
	if err != nil {
		return err
	}
	rows, err := s.q.ListAgreements(r.Context(), store.ListAgreementsParams{SubscriberID: u.ID, Offset: offset})
	if err != nil {
		return err
	}
	items := make([]map[string]any, 0, min(24, len(rows)))
	for _, a := range rows[:min(24, len(rows))] {
		var nextID *string
		if a.NextTierID.Valid {
			nextID = new(strconv.FormatInt(a.NextTierID.Int64, 10))
		}
		var nextPrice *int64
		if a.NextPriceKopecks.Valid {
			nextPrice = new(a.NextPriceKopecks.Int64)
		}
		items = append(items, map[string]any{"id": strconv.FormatInt(a.ID, 10), "authorId": strconv.FormatInt(a.AuthorID, 10), "nickname": a.Nickname, "displayName": a.DisplayName, "tierId": strconv.FormatInt(a.TierID, 10), "tierName": a.TierName, "priceKopecks": a.PriceKopecks, "autoRenew": a.AutoRenew, "paidUntil": billingTime(a.PaidUntil), "nextTierId": nextID, "nextPriceKopecks": nextPrice, "nextTierName": a.NextTierName.String, "stoppedReason": a.StoppedReason, "active": a.Active})
	}
	return respond(w, 200, map[string]any{"subscriptions": items, "hasMore": len(rows) > 24, "paymentsEnabled": s.billing.Enabled()})
}
func (s *Server) ownPayments(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	offset, err := postOffset(r)
	if err != nil {
		return err
	}
	rows, err := s.q.ListPayments(r.Context(), store.ListPaymentsParams{SubscriberID: u.ID, Offset: offset})
	if err != nil {
		return err
	}
	items := make([]PaymentHistory, 0, min(24, len(rows)))
	for _, p := range rows[:min(24, len(rows))] {
		items = append(items, PaymentHistory{
			PaymentParty: paymentPartyDTO(p.Nickname, p.DisplayName, p.TierID, p.TierName, p.AuthorDeleted),
			ID:           p.ID, AgreementID: strconv.FormatInt(p.AgreementID, 10), Status: p.Status, AmountKopecks: p.AmountKopecks,
			Renewal: p.Renewal, Test: true, CreatedAt: p.CreatedAt.Time.UTC().Format(time.RFC3339),
			PeriodStart: billingTime(p.PeriodStart), PeriodEnd: billingTime(p.PeriodEnd), FailureCode: p.FailureCode,
		})
	}
	return respond(w, 200, map[string]any{"payments": items, "hasMore": len(rows) > 24})
}
func (s *Server) cancelSubscription(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	if err = s.billing.Cancel(r.Context(), id, u.ID); errors.Is(err, pgx.ErrNoRows) {
		return missing()
	} else if err != nil {
		return err
	}
	return respond(w, 200, map[string]string{"message": "Автопродление отключено. Оплаченный доступ сохранён."})
}
func (s *Server) changeSubscriptionTier(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	in, err := decode[struct {
		TierID string `json:"tierId"`
		Price  *int64 `json:"priceKopecks"`
	}](r)
	if err != nil {
		return err
	}
	tier, err := strconv.ParseInt(in.TierID, 10, 64)
	if err != nil || tier < 1 || in.Price == nil {
		return invalid()
	}
	if err = s.billing.ChangeTier(r.Context(), id, u.ID, tier, *in.Price); errors.Is(err, pgx.ErrNoRows) {
		return missing()
	} else if err != nil {
		return err
	}
	return respond(w, 200, map[string]string{"message": "Уровень изменится со следующего оплаченного периода."})
}

// This machine-to-machine endpoint never accepts browser credentials or trusts the event payload.
func (s *Server) yooKassaWebhook(w http.ResponseWriter, r *http.Request) {
	if len(r.Header.Values("Cookie")) != 0 || len(r.Header.Values("Origin")) != 0 {
		s.writeError(w, problem(403, "forbidden", "Запрос недоступен."))
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	var event struct {
		Type   string `json:"type"`
		Event  string `json:"event"`
		Object struct {
			ID string `json:"id"`
		} `json:"object"`
	}
	if err := json.UnmarshalRead(r.Body, &event); err != nil || event.Type != "notification" || event.Event == "" || event.Object.ID == "" {
		s.writeError(w, invalid())
		return
	}
	if event.Event != "payment.succeeded" && event.Event != "payment.canceled" && event.Event != "payment.waiting_for_capture" {
		_ = respond(w, 200, map[string]string{"message": "Принято."})
		return
	}
	if err := s.billing.Webhook(r.Context(), event.Object.ID); err != nil {
		s.writeError(w, problem(503, "provider_unavailable", "Не удалось проверить оплату."))
		return
	}
	_ = respond(w, 200, map[string]string{"message": "Принято."})
}
