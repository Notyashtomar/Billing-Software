import { Hono } from 'hono';
import { openUldDatabase, type SqlDatabase } from './db';
import { listBillDays, parseBillImport, replaceBillMonth } from './bills';
import {
  deleteAirlineServices,
  listAirlineServices,
  parseAirlineRecord,
  replaceAirlineServices,
} from './repository';

type Bindings = { ULD_DB?: unknown };

function stationCodeOf(value: string | undefined): string | null {
  const code = (value ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{2,8}$/.test(code)) return null;
  return code;
}

function hasSessionCookie(cookieHeader: string | undefined): boolean {
  const cookie = cookieHeader ?? '';
  const names = [process.env.AUTH_COOKIE_NAME?.trim() || 'fris_session', 'fris_admin_session'];
  return names.some((name) => new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).test(cookie));
}

export function createUldMasterApp() {
  const app = new Hono<{ Bindings: Bindings }>().basePath('/api/uld-master');

  app.onError((error, c) => {
    console.error('[uld-master]', error);
    const detail = error instanceof Error ? error.message : '';
    const message = /no such table/i.test(detail)
      ? 'ULD storage is missing a table. Restart the web server and try again.'
      : detail || 'Could not save the ULD data.';
    return c.json({ message }, 500);
  });

  app.use('*', async (c, next) => {
    if (!hasSessionCookie(c.req.header('cookie'))) {
      return c.json({ message: 'Sign in to save ULD master data.' }, 401);
    }
    await next();
  });

  async function database(c: { env: Bindings }): Promise<SqlDatabase> {
    return openUldDatabase(c.env.ULD_DB);
  }

  app.get('/airlines', async (c) => {
    const stationCode = stationCodeOf(c.req.query('stationCode'));
    if (!stationCode) return c.json({ message: 'Choose a station first.' }, 400);
    const data = await listAirlineServices(await database(c), stationCode);
    return c.json({ data });
  });

  app.put('/airlines', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { stationCode?: string } | null;
    const stationCode = stationCodeOf(body?.stationCode);
    if (!stationCode) return c.json({ message: 'Choose a station first.' }, 400);
    const parsed = parseAirlineRecord(body);
    if ('error' in parsed) return c.json({ message: parsed.error }, 400);
    await replaceAirlineServices(await database(c), stationCode, parsed.record);
    return c.json({ data: parsed.record });
  });

  app.get('/bills', async (c) => {
    const stationCode = stationCodeOf(c.req.query('stationCode'));
    const month = c.req.query('month') ?? '';
    const airlineCode = decodeURIComponent(c.req.query('airlineCode') ?? '').trim().toUpperCase();
    if (!stationCode) return c.json({ message: 'Choose a station first.' }, 400);
    if (!/^\d{4}-\d{2}$/.test(month)) return c.json({ message: 'Choose the month this bill is for.' }, 400);
    if (!airlineCode) return c.json({ message: 'Choose an airline.' }, 400);
    const days = await listBillDays(await database(c), stationCode, month, airlineCode);
    return c.json({ data: days });
  });

  app.put('/bills', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { stationCode?: string } | null;
    const stationCode = stationCodeOf(body?.stationCode);
    if (!stationCode) return c.json({ message: 'Choose a station first.' }, 400);
    const parsed = parseBillImport(body);
    if ('error' in parsed) return c.json({ message: parsed.error }, 400);
    await replaceBillMonth(await database(c), stationCode, parsed.month, parsed.airlines);
    return c.json({
      data: {
        month: parsed.month,
        airlines: parsed.airlines.map((airline) => ({ code: airline.code, days: airline.days.length })),
      },
    });
  });

  app.delete('/airlines/:code', async (c) => {
    const stationCode = stationCodeOf(c.req.query('stationCode'));
    const airlineCode = decodeURIComponent(c.req.param('code') ?? '').trim().toUpperCase();
    if (!stationCode) return c.json({ message: 'Choose a station first.' }, 400);
    if (!airlineCode) return c.json({ message: 'Choose an airline.' }, 400);
    const removed = await deleteAirlineServices(await database(c), stationCode, airlineCode);
    if (!removed) return c.json({ message: 'That airline has no ULD services saved.' }, 404);
    return c.json({ ok: true });
  });

  return app;
}
