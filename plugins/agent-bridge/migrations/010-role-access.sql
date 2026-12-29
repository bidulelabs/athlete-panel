-- Keep the owner's decision independently of the short-lived pairing.
create table agent_bridge.role_approvals (
  id uuid primary key,
  grant_id uuid not null,
  approved_at timestamptz not null default clock_timestamp(),
  receipt jsonb not null check (jsonb_typeof(receipt) = 'object')
);
create index role_approvals_by_grant on agent_bridge.role_approvals (grant_id, approved_at);

-- Ephemeral binding for pending proposals, including specialized race proposals.
-- Like workout_reviews, a missing binding invalidates the review and never grants access.
create table agent_bridge.proposal_access (
  proposal_id uuid primary key,
  revision text not null,
  expires_at timestamptz not null
);
create index proposal_access_by_expiry on agent_bridge.proposal_access (expires_at);
