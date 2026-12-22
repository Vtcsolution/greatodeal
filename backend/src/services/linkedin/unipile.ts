/**
 * The LinkedIn messaging service (v1 API: https://{dsn}/api/v1, header X-API-KEY). Only what the DM desk
 * uses: the connected accounts, chats, messages, a profile, sending a message, and the link that connects
 * an account (the admin signs in to LinkedIn on the service's own page; we never see the password).
 */

export interface Access { dsn: string; key: string }

export interface LiChat { id: string; account_id: string; attendee_provider_id: string; name: string | null; type: number; timestamp: string | null; unread_count: number }
export interface LiMessage { id: string; text: string | null; timestamp: string; is_sender: number | boolean; is_event?: number | boolean; hidden?: number | boolean; deleted?: number | boolean }
export interface LiAccount { id: string; name: string; type: string }
export interface LiProfile {
  first_name?: string; last_name?: string; headline?: string; summary?: string; location?: string; public_identifier?: string; websites?: string[];
  contact_info?: { emails?: string[]; phones?: string[] }; work_experience?: Array<{ company?: string; position?: string; location?: string; start?: string; end?: string }>;
}

export const baseUrl = (dsn: string) => {
  const d = dsn.trim().replace(/\/+$/, '').replace(/\/api\/v1$/, '');
  return `${/^https?:\/\//i.test(d) ? d : `https://${d}`}/api/v1`;
};

async function call(access: Access, method: string, path: string, body?: unknown, form?: FormData): Promise<any> {
  if (!access.dsn || !access.key) throw new Error('The LinkedIn connection is not set up: add the address and the key on this page.');
  let res: Response;
  try {
    res = await fetch(baseUrl(access.dsn) + path, {
      method,
      headers: { 'X-API-KEY': access.key, accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new Error('The LinkedIn connection did not answer.');
  }
  const text = await res.text();
  let data: any = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (res.status === 401 || res.status === 403) throw new Error('The LinkedIn connection refused the key. Check the key on this page.');
  if (res.status >= 400) throw new Error(`The LinkedIn connection said: ${String(data?.detail || data?.title || data?.message || res.status).slice(0, 180)}`);
  return data;
}

export const unipile = {
  accounts: async (a: Access): Promise<LiAccount[]> => {
    const d = await call(a, 'GET', '/accounts?limit=100');
    return (d.items || []).map((x: any) => ({ id: String(x.id), name: String(x.name || ''), type: String(x.type || '') }));
  },
  chats: async (a: Access, accountId: string, after: Date | null): Promise<LiChat[]> => {
    const out: LiChat[] = [];
    let cursor = '';
    for (let page = 0; page < 4; page++) {
      const q = new URLSearchParams({ account_id: accountId, account_type: 'LINKEDIN', limit: '50' });
      if (after) q.set('after', after.toISOString());
      if (cursor) q.set('cursor', cursor);
      const d = await call(a, 'GET', `/chats?${q}`);
      out.push(...(d.items || []));
      cursor = d.cursor || '';
      if (!cursor) break;
    }
    return out;
  },
  messages: async (a: Access, chatId: string, limit = 30): Promise<LiMessage[]> => {
    const d = await call(a, 'GET', `/chats/${encodeURIComponent(chatId)}/messages?limit=${limit}`);
    return d.items || [];
  },
  profile: async (a: Access, accountId: string, personId: string): Promise<LiProfile> =>
    call(a, 'GET', `/users/${encodeURIComponent(personId)}?account_id=${encodeURIComponent(accountId)}&linkedin_sections=${encodeURIComponent('*_preview')}`),
  send: async (a: Access, accountId: string, chatId: string, text: string): Promise<string> => {
    const form = new FormData();
    form.set('text', text);
    form.set('account_id', accountId);
    const d = await call(a, 'POST', `/chats/${encodeURIComponent(chatId)}/messages`, undefined, form);
    return String(d.message_id || '');
  },
  connectLink: async (a: Access, name: string): Promise<string> => {
    const d = await call(a, 'POST', '/hosted/accounts/link', {
      type: 'create', providers: ['LINKEDIN'], api_url: baseUrl(a.dsn).replace(/\/api\/v1$/, ''), name,
      expiresOn: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    if (!d.url) throw new Error('The LinkedIn connection gave no sign-in link.');
    return String(d.url);
  },
};
