/**
 * An administrator account may be signed in on one laptop and one cellphone at the same time, and nowhere else.
 * The two slots are kept in the account's Supabase `app_metadata.device_sessions`, keyed by device kind, each holding the
 * id of the sign-in session (the `session_id` claim of the access token). Signing in on a second laptop replaces the
 * laptop slot, so the first laptop is refused on its next request; the cellphone is untouched, and the other way round.
 * The kind comes from the browser's User-Agent, so this is a convenience limit, not a defence against a determined person.
 */
export type DeviceKind = 'laptop' | 'phone';
export interface DeviceSlot { sid: string; at: string }
export type DeviceSessions = Partial<Record<DeviceKind, DeviceSlot>>;

export const DEVICE_LABEL: Record<DeviceKind, string> = { laptop: 'laptop', phone: 'cellphone' };

/** Phones and tablets count as the cellphone; everything else is the laptop. */
export const deviceKind = (userAgent: string | undefined | null): DeviceKind =>
  /Android|iPhone|iPad|iPod|Mobile|Windows Phone|Opera Mini|CriOS|FxiOS/i.test(userAgent || '') ? 'phone' : 'laptop';

/** The `session_id` claim of a Supabase access token, or '' when it has none. The token itself is checked by Supabase. */
export function sessionIdFromToken(token: string): string {
  try {
    const payload = token.split('.')[1] || '';
    const json = Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const sid = (JSON.parse(json) as { session_id?: unknown }).session_id;
    return typeof sid === 'string' ? sid : '';
  } catch { return ''; }
}

export function readDeviceSessions(appMetadata: unknown): DeviceSessions | null {
  const raw = appMetadata && typeof appMetadata === 'object' ? (appMetadata as { device_sessions?: unknown }).device_sessions : undefined;
  if (!raw || typeof raw !== 'object') return null;
  const out: DeviceSessions = {};
  for (const kind of ['laptop', 'phone'] as const) {
    const slot = (raw as Record<string, unknown>)[kind] as { sid?: unknown; at?: unknown } | undefined;
    if (slot && typeof slot.sid === 'string' && slot.sid) out[kind] = { sid: slot.sid, at: typeof slot.at === 'string' ? slot.at : '' };
  }
  return out;
}

/** A session is allowed when it holds one of the two slots. Accounts that never registered a device keep working (and are registered at their next sign-in). */
export function isSessionAllowed(sessions: DeviceSessions | null, sid: string): boolean {
  if (!sessions || (!sessions.laptop && !sessions.phone)) return true;
  return !!sid && (sessions.laptop?.sid === sid || sessions.phone?.sid === sid);
}

/** The slots after `sid` signs in on a device of this kind: it takes that slot, the other kind keeps its own. */
export function registerSession(sessions: DeviceSessions | null, kind: DeviceKind, sid: string, now: string): DeviceSessions {
  return { ...(sessions || {}), [kind]: { sid, at: now } };
}

/** The slots after `sid` signs out. */
export function releaseSession(sessions: DeviceSessions | null, sid: string): DeviceSessions {
  const next: DeviceSessions = { ...(sessions || {}) };
  for (const kind of ['laptop', 'phone'] as const) if (next[kind]?.sid === sid) delete next[kind];
  return next;
}

export const replacedMessage = (kind: DeviceKind) =>
  `This account was signed in on another ${DEVICE_LABEL[kind]}. Only one laptop and one cellphone can be signed in at the same time. Sign in again to continue here.`;
