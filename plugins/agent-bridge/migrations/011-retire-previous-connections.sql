-- The coordinated upgrade drains old issuers before this journaled migration.
-- Retain IDs, decisions, original scopes and receipts as historical evidence.
update host.grants set revoked = true where not revoked;
update agent_bridge.connections set status = 'cancelled'
  where status in ('pending', 'approved');
alter table agent_bridge.connections drop column requested_log;

-- All outstanding work belongs to pre-upgrade connections. Also cover stale
-- rows for already revoked grants and temporary records without foreign keys.
delete from agent_bridge.planning_reads;
delete from agent_bridge.workout_reviews;
delete from agent_bridge.proposal_access;
delete from agent_bridge.proposal_files;
