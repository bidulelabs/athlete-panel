-- Index only identifiers and action names. No projection table or new decision history.
-- The same expression in race-proposal-rows.ts handles drafts predating this index.
create index proposals_race_targets on host.proposals using gin ((
  jsonb_path_query_array(changes, '$[*].after.eventId') ||
  jsonb_path_query_array(changes, '$[*].before.eventId') ||
  jsonb_path_query_array(changes, '$[*].after.pastRace.draftRef') ||
  jsonb_path_query_array(changes, '$[*].after.id ? (@ != null)') ||
  jsonb_path_query_array(changes, '$[*].entity') ||
  jsonb_path_query_array(commands, '$[*].action')
));
create index proposals_connection_page on host.proposals (grant_id, created_at desc, id desc);
