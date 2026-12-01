package httpapi

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"etheyl.local/backend/internal/store"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type Tier struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Description  string `json:"description"`
	PriceKopecks int64  `json:"priceKopecks"`
	Used         bool   `json:"used"`
	Archived     bool   `json:"archived"`
}

func tierDTO(t store.SubscriptionTier) Tier {
	return Tier{strconv.FormatInt(t.ID, 10), t.Name, t.Description, t.PriceKopecks, t.UsedAt.Valid, t.ArchivedAt.Valid}
}

type OwnTier struct {
	Tier
	ActiveSubscribers     int64 `json:"activeSubscribers"`
	MonthlyRevenueKopecks int64 `json:"monthlyRevenueKopecks"`
}

type tierInput struct {
	Name         string
	Description  string
	PriceKopecks int64
}

func readTier(r *http.Request) (tierInput, error) {
	wire, err := decode[struct {
		Name         string  `json:"name"`
		Description  *string `json:"description"`
		PriceKopecks *int64  `json:"priceKopecks"`
	}](r)
	if err != nil {
		return tierInput{}, err
	}
	if wire.Description == nil || wire.PriceKopecks == nil {
		return tierInput{}, invalid()
	}
	in := tierInput{
		Name:         strings.TrimSpace(wire.Name),
		Description:  strings.TrimSpace(*wire.Description),
		PriceKopecks: *wire.PriceKopecks,
	}
	if utf8.RuneCountInString(in.Name) < 1 || utf8.RuneCountInString(in.Name) > 80 || utf8.RuneCountInString(in.Description) > 5000 || in.PriceKopecks < 0 || in.PriceKopecks > 100000000 {
		return tierInput{}, invalid()
	}
	if strings.ContainsRune(in.Name, 0) || strings.ContainsRune(in.Description, 0) {
		return tierInput{}, invalid()
	}
	return in, nil
}
func (s *Server) ownTiers(w http.ResponseWriter, r *http.Request) error {
	u, err := s.requireUser(r)
	if err != nil {
		return err
	}
	rows, err := s.q.ActiveSubscriptionsByTier(r.Context(), u.ID)
	if err != nil {
		return err
	}
	tiers := make([]OwnTier, 0, len(rows))
	var total int64
	for _, row := range rows {
		tiers = append(tiers, OwnTier{tierDTO(row.SubscriptionTier), row.SubscriberCount, row.MonthlyRevenueKopecks})
		total += row.MonthlyRevenueKopecks
	}
	return respond(w, 200, map[string]any{"tiers": tiers, "totalMonthlyRevenueKopecks": total})
}

func tierPriceExists() error {
	return problem(409, "tier_price_exists", "У вас уже есть активный уровень с такой ценой.")
}

func tierWriteError(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return missing()
	}
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok &&
		pgErr.Code == "23505" && pgErr.ConstraintName == "subscription_tiers_active_price_unique" {
		return tierPriceExists()
	}
	return err
}

func checkTierPrice(ctx context.Context, q *store.Queries, authorID, price, excludeID int64) error {
	exists, err := q.ActiveTierPriceExists(ctx, store.ActiveTierPriceExistsParams{
		AuthorID: authorID, PriceKopecks: price, ExcludeID: excludeID,
	})
	if err != nil {
		return err
	}
	if exists {
		return tierPriceExists()
	}
	return nil
}

func checkTierLimit(ctx context.Context, q *store.Queries, authorID int64) error {
	active, err := q.CountActiveTiers(ctx, authorID)
	if err != nil {
		return err
	}
	if active >= 50 {
		return problem(422, "tier_limit", "У автора может быть не более 50 активных уровней.")
	}
	return nil
}

func (s *Server) createTier(w http.ResponseWriter, r *http.Request) error {
	in, err := readTier(r)
	if err != nil {
		return err
	}
	tx, q, id, err := s.creatorTx(r)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(r.Context()) }()
	if err := checkTierPrice(r.Context(), q, id, in.PriceKopecks, 0); err != nil {
		return err
	}
	if err := checkTierLimit(r.Context(), q, id); err != nil {
		return err
	}
	row, err := q.CreateTier(r.Context(), store.CreateTierParams{AuthorID: id, Name: in.Name, Description: in.Description, PriceKopecks: in.PriceKopecks})
	if err != nil {
		return tierWriteError(err)
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	return respond(w, 201, map[string]any{"tier": tierDTO(row)})
}
func (s *Server) updateTier(w http.ResponseWriter, r *http.Request) error {
	in, err := readTier(r)
	if err != nil {
		return err
	}
	tierID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || tierID < 1 {
		return missing()
	}
	tx, q, id, err := s.creatorTx(r)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(r.Context()) }()
	current, err := q.GetTier(r.Context(), store.GetTierParams{ID: tierID, AuthorID: id})
	if err != nil {
		return tierWriteError(err)
	}
	if current.ArchivedAt.Valid {
		return missing()
	}
	if err := checkTierPrice(r.Context(), q, id, in.PriceKopecks, tierID); err != nil {
		return err
	}
	row, err := q.UpdateTier(r.Context(), store.UpdateTierParams{ID: tierID, AuthorID: id, Name: in.Name, Description: in.Description, PriceKopecks: in.PriceKopecks})
	if err != nil {
		return tierWriteError(err)
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	return respond(w, 200, map[string]any{"tier": tierDTO(row)})
}
func (s *Server) archiveTier(w http.ResponseWriter, r *http.Request) error {
	return s.retireTier(w, r, false)
}
func (s *Server) deleteTier(w http.ResponseWriter, r *http.Request) error {
	return s.retireTier(w, r, true)
}
func (s *Server) retireTier(w http.ResponseWriter, r *http.Request, remove bool) error {
	tierID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || tierID < 1 {
		return missing()
	}
	tx, q, id, err := s.creatorTx(r)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(r.Context()) }()
	var n int64
	if remove {
		n, err = q.DeleteUnusedTier(r.Context(), store.DeleteUnusedTierParams{ID: tierID, AuthorID: id})
		if err != nil {
			return err
		}
	}
	archived := n == 0
	if archived {
		n, err = q.ArchiveTier(r.Context(), store.ArchiveTierParams{ID: tierID, AuthorID: id})
		if err != nil {
			return err
		}
	}
	if n == 0 {
		return missing()
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	return respond(w, 200, map[string]any{"message": "Уровень убран с публичной страницы.", "archived": archived})
}
func (s *Server) unarchiveTier(w http.ResponseWriter, r *http.Request) error {
	tierID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || tierID < 1 {
		return missing()
	}
	tx, q, id, err := s.creatorTx(r)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(r.Context()) }()
	row, err := q.GetTier(r.Context(), store.GetTierParams{ID: tierID, AuthorID: id})
	if err != nil {
		return tierWriteError(err)
	}
	if row.ArchivedAt.Valid {
		if err := checkTierPrice(r.Context(), q, id, row.PriceKopecks, tierID); err != nil {
			return err
		}
		if err := checkTierLimit(r.Context(), q, id); err != nil {
			return err
		}
		row, err = q.UnarchiveTier(r.Context(), store.UnarchiveTierParams{ID: tierID, AuthorID: id})
		if err != nil {
			return tierWriteError(err)
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		return err
	}
	return respond(w, 200, map[string]any{"tier": tierDTO(row)})
}
