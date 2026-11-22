package main

import (
	"time"

	"etheyl.local/backend/internal/auth"
	"etheyl.local/backend/internal/store"
)

const deletionFixtureNickname = "seed-daria-sokol"

func (s *seeder) createAccountManagementFixtures() error {
	for _, fixture := range []struct {
		agent string
		age   time.Duration
	}{
		{"Mozilla/5.0 (Windows NT 10.0) Chrome/131.0", 48 * time.Hour},
		{"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Safari/604.1", 24 * time.Hour},
	} {
		token, err := auth.Token()
		if err != nil {
			return err
		}
		created := s.now.Add(-fixture.age)
		if _, err := s.tx.Exec(s.ctx, `INSERT INTO sessions(token_hash,user_id,expires_at,created_at,last_used_at,user_agent)
			VALUES($1,$2,$3,$4,$5,$6)`, auth.Digest(token), s.users["mikhail-nord"], s.now.Add(27*24*time.Hour),
			created, created.Add(15*time.Minute), fixture.agent); err != nil {
			return err
		}
	}
	token, err := auth.Token()
	if err != nil {
		return err
	}
	hash := auth.Digest(token)
	userID := s.users["reader"]
	if err := s.q.PutActionToken(s.ctx, store.PutActionTokenParams{
		TokenHash: hash, UserID: userID, Purpose: "email_change", ExpiresAt: instant(s.now.Add(24 * time.Hour)),
	}); err != nil {
		return err
	}
	return s.q.PutPendingEmailChange(s.ctx, store.PutPendingEmailChangeParams{
		UserID: userID, TokenHash: hash, NewEmail: "seed-reader-new" + emailSuffix,
	})
}
