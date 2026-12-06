function createStore(env = process.env, request = fetch) {
  const base = env.SUPABASE_URL?.replace(/\/$/, '');
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) return null;
  async function query(resource, method = 'GET', body) {
    const headers = { apikey: key, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
    if (!key.startsWith('sb_secret_')) headers.Authorization = `Bearer ${key}`;
    const response = await request(`${base}/rest/v1/${resource}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw Error('Database request failed: ' + response.status);
    const text = await response.text(); return text ? JSON.parse(text) : null;
  }
  const first = async resource => (await query(resource))?.[0];
  return {
    health: () => query('rr_messages?select=id&limit=1'),
    limited: async (key, max, duration) => (await query('rpc/rr_rate_limit', 'POST', { p_key: key, p_max: max, p_duration: duration })),
    session: (hash, now) => first(`rr_sessions?token_hash=eq.${hash}&expires=gt.${now}`),
    pruneSessions: now => query(`rr_sessions?expires=lt.${now}`, 'DELETE'),
    saveSession: row => query('rr_sessions', 'POST', row),
    deleteSession: hash => query(`rr_sessions?token_hash=eq.${hash}`, 'DELETE'),
    saveMessage: row => query('rr_messages', 'POST', row),
    byToken: hash => first(`rr_messages?token_hash=eq.${hash}`),
    byId: id => first(`rr_messages?id=eq.${id}&select=id`),
    list: async () => {
      const rows = []; let offset = 0;
      while (true) { const page = await query(`rr_messages?order=created_at.desc,id.desc&limit=500&offset=${offset}`); rows.push(...page); if (page.length < 500) break; offset += 500; }
      return rows;
    },
    replies: id => query(`rr_replies?message_id=eq.${id}&select=id,body,created_at&order=created_at.asc,id.asc`),
    saveReply: row => query('rr_replies', 'POST', row)
  };
}
module.exports = { createStore };
