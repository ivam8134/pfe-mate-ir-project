// LLM + academic providers. All calls are server-side; keys never reach the browser.
const E = process.env, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = `PFE-MATE/1.0 (mailto:${E.OPENALEX_EMAIL || 'unknown@example.org'})`;
async function req(url, opt = {}, tries = 3) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(+E.HTTP_TIMEOUT_MS || 15000) });
      if (r.ok) return await r.json();
      err = new Error(`HTTP ${r.status} from ${new URL(url).host}`);
      if (r.status !== 429 && r.status < 500) throw Object.assign(err, { fatal: true });
      await sleep(Math.max((+r.headers.get('retry-after') || 0) * 1000, 600 * 2 ** i));
    } catch (e) { if (e.fatal) throw e; err = e; await sleep(600 * 2 ** i); }
  }
  throw err;
}
const abs = (ix) => { if (!ix) return ''; const a = []; for (const [w, ps] of Object.entries(ix)) ps.forEach((p) => (a[p] = w)); return a.join(' ').slice(0, 800); };
const doiOf = (d) => (d ? String(d).replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').toLowerCase() : null);
const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const P = {
  async openalex(q) {
    const k = E.OPENALEX_API_KEY ? `&api_key=${E.OPENALEX_API_KEY}` : '', m = E.OPENALEX_EMAIL ? `&mailto=${encodeURIComponent(E.OPENALEX_EMAIL)}` : '';
    const d = await req(`https://api.openalex.org/works?search=${encodeURIComponent(q)}&per-page=8${k}${m}`);
    return d.results.map((w) => ({ title: w.display_name, authors: (w.authorships || []).slice(0, 5).map((a) => a.author.display_name), year: w.publication_year, doi: doiOf(w.doi), abstract: abs(w.abstract_inverted_index), venue: w.primary_location?.source?.display_name, url: w.open_access?.oa_url || w.doi || w.id, citations: w.cited_by_count, via: ['OpenAlex'] }));
  },
  async crossref(q) {
    const d = await req(`https://api.crossref.org/works?query=${encodeURIComponent(q)}&rows=8`, { headers: { 'User-Agent': UA } });
    return d.message.items.map((w) => ({ title: (w.title || [])[0], authors: (w.author || []).slice(0, 5).map((a) => `${a.given || ''} ${a.family || ''}`.trim()), year: w.issued?.['date-parts']?.[0]?.[0], doi: doiOf(w.DOI), abstract: (w.abstract || '').replace(/<[^>]+>/g, '').slice(0, 800), venue: (w['container-title'] || [])[0] || w.publisher, url: w.URL, via: ['Crossref'] }));
  },
  async semanticscholar(q) {
    const h = E.SEMANTIC_SCHOLAR_API_KEY ? { 'x-api-key': E.SEMANTIC_SCHOLAR_API_KEY } : {};
    const d = await req(`https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(q)}&limit=8&fields=title,abstract,year,authors,externalIds,citationCount,url,venue`, { headers: h });
    return (d.data || []).map((w) => ({ title: w.title, authors: (w.authors || []).slice(0, 5).map((a) => a.name), year: w.year, doi: doiOf(w.externalIds?.DOI), abstract: (w.abstract || '').slice(0, 800), venue: w.venue, url: w.url, citations: w.citationCount, via: ['Semantic Scholar'] }));
  },
};
const cache = new Map();
// Query all providers in parallel; merge + dedupe by DOI / normalised title; tolerate partial failure.
async function searchPapers(q) {
  if (cache.has(q) && Date.now() - cache.get(q).t < 600000) return cache.get(q).v;
  const names = Object.keys(P), res = await Promise.allSettled(names.map((n) => P[n](q))), errors = {}, map = new Map();
  res.forEach((r, i) => { if (r.status === 'rejected') errors[names[i]] = r.reason.message; else for (const p of r.value) {
    if (!p.title) continue; const k = p.doi || norm(p.title), o = map.get(k) || map.get(norm(p.title));
    if (o) { o.via = [...new Set([...o.via, ...p.via])]; o.abstract ||= p.abstract; o.citations ??= p.citations; o.doi ||= p.doi; } else map.set(k, p); } });
  if (Object.keys(errors).length === names.length) throw new Error('All academic providers failed: ' + Object.entries(errors).map(([k, v]) => `${k}: ${v}`).join('; '));
  const v = { papers: [...map.values()].map((p) => ({ ...p, doiUrl: p.doi ? 'https://doi.org/' + p.doi : null, verifiedDoi: !!p.doi && p.via.includes('Crossref') })), errors };
  cache.set(q, { t: Date.now(), v }); return v;
}
const provider = () => (E.LLM_PROVIDER || 'gemini').toLowerCase();
const configured = () => ({ gemini: !!(E.GEMINI_API_KEY && E.GEMINI_MODEL), ollama: !!E.OLLAMA_MODEL, openai: !!E.OPENAI_API_KEY }[provider()] || false);
const parse = (t) => JSON.parse(String(t).replace(/^```(?:json)?\s*|\s*```$/g, '').trim());
async function llm(system, user) {
  const p = provider();
  if (!configured()) throw new Error(`LLM provider "${p}" is not configured (check .env: ${p === 'gemini' ? 'GEMINI_API_KEY and GEMINI_MODEL' : p === 'ollama' ? 'OLLAMA_MODEL' : 'OPENAI_API_KEY'})`);
  if (p === 'gemini') { const d = await req('https://generativelanguage.googleapis.com/v1beta/interactions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20', 'x-goog-api-key': E.GEMINI_API_KEY }, body: JSON.stringify({ model: E.GEMINI_MODEL, system_instruction: system + '\nRespond with a single valid JSON object only.', input: user }) }); const o = (d.steps || []).filter((x) => x.type === 'model_output').pop(), t = (o?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(''); try { return parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch (e) { if ((arguments[2] || 0) < 2) return llm(system, user, (arguments[2] || 0) + 1); throw e; } }
  if (p === 'ollama') { const d = await req((E.OLLAMA_BASE_URL || 'http://localhost:11434') + '/api/chat', { method: 'POST', body: JSON.stringify({ model: E.OLLAMA_MODEL, stream: false, format: 'json', messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) }, 1); return parse(d.message.content); }
  const d = await req((E.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + E.OPENAI_API_KEY }, body: JSON.stringify({ model: E.OPENAI_MODEL || 'gpt-4o-mini', response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
  return parse(d.choices[0].message.content);
}
async function health() {
  const t = async (name, f) => { const s = Date.now(); try { const d = await f(); return { name, ok: true, ms: Date.now() - s, detail: d }; } catch (e) { return { name, ok: false, ms: Date.now() - s, detail: e.message }; } };
  return Promise.all([t(`LLM (${provider()})`, async () => { await llm('Reply with JSON {"ok":true}', 'ping'); return 'responded'; }), ...Object.keys(P).map((n) => t(n, async () => `${(await P[n]('machine learning')).length} results`))]);
}
module.exports = { searchPapers, llm, health, configured, provider };
