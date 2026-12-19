-- Private staging. The immutable proposal holds metadata and a digest, never bytes.
create table agent_bridge.proposal_files (
  id uuid primary key,
  proposal_id uuid not null references host.proposals(id) on delete cascade,
  original bytea not null check (octet_length(original) between 1 and 20971520),
  thumbnail bytea,
  media_type text not null
);
create index proposal_files_by_proposal on agent_bridge.proposal_files(proposal_id);
