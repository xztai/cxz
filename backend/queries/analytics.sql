-- name: PaymentDailyStats :many
WITH confirmed AS (
 SELECT (p.completed_at AT TIME ZONE 'UTC')::date AS day,
  count(*)::bigint AS payment_count,sum(p.amount_kopecks)::bigint AS amount_kopecks
 FROM payments p JOIN billing_agreements a ON a.id=p.agreement_id
 WHERE a.author_id=sqlc.arg(author_id) AND p.status='succeeded' AND p.provider_id<>''
 AND p.completed_at>=sqlc.arg(period_from)::timestamptz AND p.completed_at<sqlc.arg(period_to)::timestamptz
 GROUP BY (p.completed_at AT TIME ZONE 'UTC')::date
), days AS (
 SELECT generate_series(0,sqlc.arg(day_count)::integer-1)::integer AS n
)
SELECT to_char((sqlc.arg(period_from)::timestamptz AT TIME ZONE 'UTC')::date+days.n,'YYYY-MM-DD')::text AS day,
 COALESCE(c.payment_count,0)::bigint AS payment_count,COALESCE(c.amount_kopecks,0)::bigint AS amount_kopecks
FROM days LEFT JOIN confirmed c ON c.day=(sqlc.arg(period_from)::timestamptz AT TIME ZONE 'UTC')::date+days.n
ORDER BY days.n;

-- name: ActiveSubscriptionsByTier :many
-- Agreements retain the price of their current paid grant. A scheduled tier change
-- stores its price separately until payment completes.
WITH active AS (
 SELECT sub.tier_id,count(*)::bigint AS subscriber_count,sum(a.price_kopecks)::bigint AS monthly_revenue_kopecks
 FROM subscriptions sub
 JOIN users u ON u.id=sub.subscriber_id
 LEFT JOIN billing_agreements a ON a.subscriber_id=sub.subscriber_id AND a.author_id=sub.author_id AND a.tier_id=sub.tier_id
 WHERE sub.author_id=$1 AND sub.revoked_at IS NULL AND sub.starts_at<=now() AND sub.expires_at>now()
 AND account_visible(u.blocked_at,u.email_verified)
 GROUP BY sub.tier_id
)
SELECT sqlc.embed(t),COALESCE(active.subscriber_count,0)::bigint AS subscriber_count,
 COALESCE(active.monthly_revenue_kopecks,0)::bigint AS monthly_revenue_kopecks
FROM subscription_tiers t
LEFT JOIN active ON active.tier_id=t.id
WHERE t.author_id=$1
ORDER BY t.price_kopecks DESC,t.id DESC;
