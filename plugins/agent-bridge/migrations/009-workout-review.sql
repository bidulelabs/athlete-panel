-- One short-lived, opaque owner preview per proposal. Keep choices, training
-- records and the immutable proposal out of this cache. Expired entries are
-- pruned at review, independently of the proposal's retention or removal.
create table agent_bridge.workout_reviews (
  proposal_id uuid primary key,
  review_digest text not null,
  expires_at timestamptz not null
);
create index workout_reviews_by_expiry on agent_bridge.workout_reviews (expires_at);
