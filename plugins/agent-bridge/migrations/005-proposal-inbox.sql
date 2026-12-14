-- Agent Bridge owns the proposal lifecycle on the existing host envelope.
-- Deadlines are derived, so old proposals require no rewrite or worker.
alter table host.proposals
  add column proposal_title text,
  add column replaces uuid[] not null default '{}',
  add column predecessors uuid[] not null default '{}',
  add column superseded_by uuid references host.proposals(id),
  add column decided_at timestamptz,
  add constraint proposal_revision_check check (
    cardinality(replaces) <= 20 and cardinality(predecessors) <= 100
    and (cardinality(replaces) = 0) = (cardinality(predecessors) = 0)
    and array_position(replaces, null) is null and array_position(predecessors, null) is null
    and replaces <@ predecessors and not (id = any(predecessors))
    and (status = 'superseded') = (superseded_by is not null)
    and superseded_by is distinct from id
  );
create index proposals_by_state_and_time on host.proposals(status, created_at desc, id desc);
