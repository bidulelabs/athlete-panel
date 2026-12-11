update host.grants
set scope = jsonb_set(scope #- '{planning,raceId}', '{planning,raceIds}', jsonb_build_array(scope->'planning'->'raceId'))
where scope->'planning'->'raceId' is not null and scope->'planning'->'raceIds' is null;

update host.proposals
set context = jsonb_set(context #- '{scope,raceId}', '{scope,raceIds}', jsonb_build_array(context->'scope'->'raceId'))
where context->'scope'->'raceId' is not null and context->'scope'->'raceIds' is null;

update agent_bridge.connections
set approval = jsonb_set(approval #- '{planning,raceId}', '{planning,raceIds}', jsonb_build_array(approval->'planning'->'raceId'))
where approval->'planning'->'raceId' is not null and approval->'planning'->'raceIds' is null;
