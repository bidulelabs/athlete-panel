import { schemaSignature } from '../../../instance/registry.metadata';
import { validateComposition } from '../../plugin-sdk/src';
import { connection, type Transaction } from './db';
import { grantBackupAccess, grantSchemaAccess } from './database-access';
import { lockMigration, migratePlugin, verifyJournal } from './migrations';
import { manifests, pluginStatus } from './plugins';
import { checkSchema } from './schema';
import { isPublicDemo } from './public-demo';

type Request = {
  id: string;
  operation_id: string;
  target: boolean;
  phase: 'queued' | 'migrating' | 'permissions';
};
async function available(tx: Transaction) {
  await lockMigration(tx);
  const [maintenance] = await tx`select value from host.settings where key='maintenance'`;
  return maintenance?.value !== true;
}

export async function managerHeartbeat() {
  await connection().begin(async (tx) => {
    if (!(await available(tx))) return;
    await checkSchema(tx);
    await tx`insert into host.settings(key,value) values ('pluginManager',jsonb_build_object('release',${schemaSignature}::text,'at',now()))
      on conflict(key) do update set value=excluded.value`;
  });
}

/** One durable step. A second manager or a restart can safely pick up the next step. */
export async function advanceActivation(role: string, root = process.cwd(), only?: string) {
  if (isPublicDemo()) throw new Error('Plugin management is disabled in demo mode.');
  const requests = await connection()<
    Request[]
  >`select id, operation_id, target, phase from host.plugin_activation
    where release=${schemaSignature} and phase in ('queued','migrating','permissions')
    and (${only ?? null}::text is null or id=${only ?? null}) order by requested_at,id`;
  for (const request of requests) {
    const result = await advanceRequest(request, role, root);
    // A provider waiting for an in-flight call must not block unrelated work.
    if (result !== 'draining') return result;
  }
  return false;
}

async function advanceRequest(
  request: Request,
  role: string,
  root: string,
): Promise<boolean | 'draining'> {
  const { id, operation_id: operation, phase, target } = request;
  let failure = 'failed-validation';
  try {
    return await connection().begin(async (tx) => {
      if (!target) {
        const [lease] =
          await tx`select pg_try_advisory_xact_lock(736147004,hashtext(${id})) as acquired`;
        if (!lease?.acquired) return 'draining' as const;
      }
      if (!(await available(tx))) return false;
      const [current] =
        await tx`select 1 from host.plugin_activation where id=${id} and release=${schemaSignature}
        and operation_id=${operation} and target=${target} and phase=${phase} for update`;
      if (!current) return true;
      const plugin = manifests.find((m) => m.id === id && m.activation === 'managed');
      if (!plugin) throw new Error('Unavailable integration.');
      await checkSchema(tx);
      const statuses = await pluginStatus(tx);
      validateComposition(
        manifests,
        statuses.filter((p) => (p.id === id ? target : p.enabled)).map((p) => p.id),
      );
      if (!target) {
        // Fence a claim made before the request but not yet dispatched. Preserve pauses,
        // retries, cursors and deadlines. The next enabled claim requeues retained work.
        await tx`update host.jobs set status='disabled', lease_owner=null, lease_until=null
          where plugin_id=${id} and status in ('running','queued')`;
        await tx`update host.plugin_activation set enabled=false,phase='idle' where id=${id}`;
      } else if (phase === 'queued') {
        await tx`update host.plugin_activation set phase='migrating' where id=${id}`;
      } else {
        if (phase === 'permissions') failure = 'failed-permissions';
        const [runtime] =
          await tx`select 1 from pg_roles where rolname=${role} and rolname<>current_user and rolcanlogin
          and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)
          and not exists(select 1 from pg_auth_members where member=pg_roles.oid)
          and has_table_privilege(oid,'host.plugin_activation','SELECT')`;
        if (!runtime) throw new Error('Runtime role unavailable.');
        if (phase === 'migrating') failure = 'failed-sql';
        await verifyJournal(tx, root);
        if (phase === 'migrating') {
          await migratePlugin(tx, root, id);
          if (plugin.schema) await grantBackupAccess(tx, role, plugin.schema);
          await tx`update host.plugin_activation set phase='permissions' where id=${id}`;
          return true;
        }
        if (plugin.schema) await grantSchemaAccess(tx, role, plugin.schema);
        await checkSchema(tx, id);
        await tx`update host.plugin_activation set enabled=true,activated=true,phase='idle' where id=${id}`;
      }
      return true;
    });
  } catch {
    // Roll back SQL/grants before persisting a bounded, non-sensitive failure category.
    await connection().begin(async (tx) => {
      if (!(await available(tx))) return;
      await tx`update host.plugin_activation set phase=${failure} where id=${id} and release=${schemaSignature}
        and operation_id=${operation} and phase=${phase}`;
    });
    return false;
  }
}
