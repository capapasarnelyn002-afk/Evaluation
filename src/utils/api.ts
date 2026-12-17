const ACCESS_TOKEN_KEY = 'slsu_ext_access_token_v1';
const REFRESH_TOKEN_KEY = 'slsu_ext_refresh_token_v1';

export const storeRefreshToken = (token: string) => { try { localStorage.setItem(REFRESH_TOKEN_KEY, token); } catch { /* storage unavailable */ } };
const REPLACED_NOTICE_KEY = 'slsu_ext_session_replaced_v1';
/** The message left when another laptop (or cellphone) took this device's place; shown once on the sign-in page. */
export const takeSessionReplacedNotice = (): string => {
  try { const message = localStorage.getItem(REPLACED_NOTICE_KEY) || ''; localStorage.removeItem(REPLACED_NOTICE_KEY); return message; } catch { return ''; }
};
export const clearRefreshToken = () => { try { localStorage.removeItem(REFRESH_TOKEN_KEY); } catch { /* storage unavailable */ } };

let refreshing: Promise<boolean> | null = null;

/**
 * Gets a new access token with the stored refresh token, so a signed-in administrator is not sent back to the
 * sign-in page when the one-hour access token runs out. Only one refresh runs at a time.
 */
export function refreshAccessToken(): Promise<boolean> {
  const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
  if (!refreshToken) return Promise.resolve(false);
  refreshing ||= (async () => {
    try {
      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000)
      });
      if (response.status === 401 || response.status === 400) {
        const body = await response.json().catch(() => ({})) as { code?: string; error?: string };
        if (body.code === 'SESSION_REPLACED' && body.error) { try { localStorage.setItem(REPLACED_NOTICE_KEY, body.error); } catch { /* storage unavailable */ } }
        clearRefreshToken(); return false;
      }
      if (!response.ok) return false;
      const data = await response.json() as { token?: string; refreshToken?: string };
      if (!data.token) return false;
      localStorage.setItem(ACCESS_TOKEN_KEY, data.token);
      if (data.refreshToken) storeRefreshToken(data.refreshToken);
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => { refreshing = null; }, 0);
    }
  })();
  return refreshing;
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const requestUrl = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
  const isApiRequest = requestUrl.startsWith('/api/');
  const send = () => {
    const headers = new Headers(init.headers);
    const token = localStorage.getItem(ACCESS_TOKEN_KEY);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return fetch(input, {
      ...init,
      ...(isApiRequest ? { cache: 'no-store' as RequestCache } : {}),
      headers
    });
  };
  const response = await send();
  // An expired access token is renewed once and the request is repeated, so the user stays where they are.
  const isLogin = requestUrl.startsWith('/api/auth/login') || requestUrl.startsWith('/api/auth/refresh');
  if (response.status === 401 && isApiRequest && !isLogin && localStorage.getItem(ACCESS_TOKEN_KEY) && (await refreshAccessToken())) {
    return send();
  }
  return response;
}
