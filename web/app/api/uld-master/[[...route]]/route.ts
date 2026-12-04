import { resolveCloudflareBindings } from '@/lib/cloudflare-bindings';
import { createUldMasterApp } from '../../../../server/uld-master/app';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const app = createUldMasterApp();

async function handle(request: Request): Promise<Response> {
  const env = await resolveCloudflareBindings<{ ULD_DB?: unknown }>({}, { label: 'uld-master' });
  return app.fetch(request, env);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
