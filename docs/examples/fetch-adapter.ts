// A worked adapter over fetch, for a seating service that speaks the
// documents and routes of docs/adapter.md. Not part of the package: copy it,
// and put your service's origin and your tenant in place of the two
// placeholders. The session (the token of the hold routes and the event key)
// is your host application's, got from its own backend before the picker is
// opened; `renew` asks that backend for a new one.

import type { Chart, ChartIndex } from 'open-seatmap/format';
import type { AdapterResult, AvailabilityDocument, CallOptions, ChangeHoldRequest, CreateHoldRequest, Hold, MapDocument, SeatingAdapter, SectionTakenDocument } from 'open-seatmap/picker';

/** The service's origin: scheme, host and port. A placeholder. */
const ORIGIN = 'https://seats.example';
/** The name the service knows your application by. A placeholder. */
const TENANT = 'your-tenant';

export interface Session {
  token: string;
  eventKey: string;
}

/** The fields of a refusal the picker reads beside its code. */
const BESIDE = ['seats', 'area', 'holdId', 'expiresAt', 'now', 'max', 'version', 'retryAfterSec'] as const;

/**
 * One request, and its answer as the picker takes it: the body of a success;
 * a refusal with the code the service gave as `detail`, and the fields beside
 * it; `NETWORK` where no answer came, or the request was given up; and
 * `UNREADABLE` for an answer that is neither.
 */
async function call<T>(address: string, init: RequestInit = {}, chartFile = false): Promise<AdapterResult<T>> {
  let status: number;
  let body: unknown;
  try {
    const response = await fetch(address, { ...init, credentials: 'omit' });
    status = response.status;
    body = await response.json().catch(() => undefined);
  } catch {
    return { ok: false, code: 'NETWORK' };
  }
  const success = status >= 200 && status < 300;
  const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
  if (success && fields !== undefined) return { ok: true, value: body as T };
  if (!success && fields !== undefined && typeof fields.detail === 'string') {
    const beside = Object.fromEntries(BESIDE.filter((name) => name in fields).map((name) => [name, fields[name]]));
    return { ok: false, code: fields.detail, ...beside };
  }
  if (status >= 500 || status === 429) return { ok: false, code: 'NETWORK' };
  if (!success && chartFile) return { ok: false, code: 'NOT_FOUND' };
  return { ok: false, code: 'UNREADABLE' };
}

export function createFetchAdapter(first: Session, renew?: () => Promise<Session | null>): SeatingAdapter {
  let session = first;
  const event = (): string => `${ORIGIN}/v1/${encodeURIComponent(TENANT)}/events/${encodeURIComponent(session.eventKey)}`;
  const hold = (holdId = ''): string => `${ORIGIN}/v1/holds${holdId === '' ? '' : `/${encodeURIComponent(holdId)}`}`;
  const write = (method: string, body: unknown, options: CallOptions): RequestInit => ({
    method,
    headers: {
      Authorization: `Bearer ${session.token}`,
      'Idempotency-Key': options.idempotencyKey,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const read = (): RequestInit => ({ headers: { Authorization: `Bearer ${session.token}` } });

  const adapter: SeatingAdapter = {
    // The three documents and the chart are public: no token.
    readMap: () => call<MapDocument>(`${event()}/map`),
    readChart: (map) => call<Chart | ChartIndex>(new URL(map.chartPath, `${event()}/map`).href, {}, true),
    readAvailability: () => call<AvailabilityDocument>(`${event()}/availability`),
    readSectionTaken: (sectionId) => call<SectionTakenDocument>(`${event()}/sections/${encodeURIComponent(sectionId)}/taken`),
    // The four hold routes carry the token, and no tenant.
    createHold: (request: CreateHoldRequest, options) => call<Hold>(hold(), write('POST', request, options)),
    changeHold: (holdId, request: ChangeHoldRequest, options) => call<Hold>(hold(holdId), write('PATCH', request, options)),
    releaseHold: (holdId, options) => call<{ released: boolean; state?: string }>(hold(holdId), write('DELETE', undefined, options)),
    readHold: (holdId) => call<Hold>(hold(holdId), read()),
  };
  // Where the host can renew a session: one try, which resolves whether or not a new session came, and never throws.
  if (renew !== undefined) {
    adapter.refreshSession = async () => {
      try {
        session = (await renew()) ?? session;
      } catch {
        // No new session: the call that is repeated is refused again, and the picker stops there.
      }
    };
  }
  // `readCurrentHold` and `readChartSection` are left out: no route is set for them, and the picker does without.
  return adapter;
}
