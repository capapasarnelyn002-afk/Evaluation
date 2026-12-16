// Limits repeated wrong-password attempts for the administrator sign-in.
// Kept in memory, so it protects each running server instance; Supabase Auth keeps its own limits as well.
export const MAX_FAILED_LOGINS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

type Entry = { count: number; first: number };

export function createLoginThrottle(now: () => number = Date.now) {
  const entries = new Map<string, Entry>();
  const keyOf = (ip: string, email: string) => `${ip}|${email.trim().toLowerCase()}`;
  const fresh = (key: string): Entry | undefined => {
    const entry = entries.get(key);
    if (!entry) return undefined;
    if (now() - entry.first >= LOGIN_WINDOW_MS) { entries.delete(key); return undefined; }
    return entry;
  };
  return {
    /** Seconds the caller must wait, or 0 when another attempt is allowed. */
    retryAfterSeconds(ip: string, email: string): number {
      const entry = fresh(keyOf(ip, email));
      if (!entry || entry.count < MAX_FAILED_LOGINS) return 0;
      return Math.max(1, Math.ceil((entry.first + LOGIN_WINDOW_MS - now()) / 1000));
    },
    recordFailure(ip: string, email: string): void {
      const key = keyOf(ip, email);
      const entry = fresh(key);
      if (entry) entry.count += 1; else entries.set(key, { count: 1, first: now() });
      if (entries.size > 5000) for (const [k] of entries) { if (!fresh(k)) entries.delete(k); }
    },
    recordSuccess(ip: string, email: string): void { entries.delete(keyOf(ip, email)); }
  };
}
