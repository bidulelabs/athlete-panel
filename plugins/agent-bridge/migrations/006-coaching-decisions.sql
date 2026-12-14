-- The proposal owns status and application time. Only visibility is mutable here.
create table agent_bridge.coaching_decisions (
  proposal_id uuid primary key references host.proposals(id) on delete cascade,
  decision jsonb not null check (jsonb_typeof(decision) = 'object'),
  hidden boolean not null default false
);
