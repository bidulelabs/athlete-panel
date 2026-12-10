import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import Workspace from '../workspace';
import { registry } from '../../../../instance/registry.metadata';
import { requireSession, SESSION_COOKIE } from '../../../../packages/host/src/auth';
import { AppError } from '../../../../packages/host/src/errors';
import { isPublicDemo } from '../../../../packages/host/src/public-demo';
export async function generateMetadata({
  params,
}: {
  params: Promise<{ path: string[] }>;
}): Promise<Metadata> {
  const path = '/' + (await params).path.join('/');
  const title =
    path === '/plugins'
      ? 'Plugins'
      : registry
          .flatMap(({ enabled, manifest }) =>
            enabled ? Array.from<{ path: string; title: string }>(manifest.routes) : [],
          )
          .find((route) => route.path === path)?.title;
  return title ? { title } : {};
}
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ path: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { path } = await params;
  const query = await searchParams;
  const next =
    path.join('/') === 'agent' &&
    typeof query.connect === 'string' &&
    /^[a-f0-9-]{36}$/i.test(query.connect)
      ? `/agent?connect=${query.connect}`
      : null;
  try {
    await requireSession((await cookies()).get(SESSION_COOKIE)?.value);
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'unauthorized') throw error;
    redirect(next ? `/login?next=${encodeURIComponent(next)}` : '/login');
  }
  return <Workspace initialPath={'/' + path.join('/')} publicDemo={isPublicDemo()} />;
}
