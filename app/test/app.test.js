const test = require('node:test'), assert = require('node:assert');
const L = require('../lib');
const mk = (t, mode = 'demo') => { const s = L.newSession(Math.random().toString(16).slice(2, 14), { title: t, description: 'x'.repeat(30), field: 'AI' }, mode); return s; };
test('orchestrator demo workflow: revision cycle + report', async () => {
  const s = mk('Plant disease detection'); const orig = setTimeout; await L.orchestrate(s);
  assert.equal(s.status, 'done'); assert.ok(s.revised); assert.ok(s.report);
  assert.ok(s.msgs.some((m) => m.from === 'reviewer' && /Request further/.test(m.text)));
  assert.ok(s.report.sections.length === 12); assert.ok(s.report.references.every((p) => /DEMO/.test(p.title)));
}, { timeout: 60000 });
test('agent task execution writes memory and messages', async () => {
  const s = mk('A'); await L.runAgent(s, 'technical', 'task');
  assert.equal(s.agents.technical.status, 'Completed'); assert.ok(s.memory.length > 0 && s.msgs.length === 2);
});
test('shared memory and sessions are isolated', async () => {
  const a = mk('A'), b = mk('B'); await L.runAgent(a, 'scout', 't');
  assert.ok(a.memory.length > 0); assert.equal(b.memory.length, 0); assert.equal(b.msgs.length, 0);
});
test('research API failure is surfaced, not faked', async () => {
  const f = global.fetch; global.fetch = async () => { throw new Error('network down'); };
  await assert.rejects(L.searchPapers('x'), /network down/); global.fetch = f;
});
test('real mode without key errors clearly', async () => {
  const s = mk('R', 'real'); delete process.env.GEMINI_API_KEY; const f = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ results: [], message: { items: [] } }) });
  await assert.rejects(L.orchestrate(s), /not configured|All academic providers failed/); global.fetch = f;
});
test('report with no papers states it instead of inventing refs', () => {
  const s = mk('N', 'real'); const r = L.buildReport(s); assert.equal(r.references.length, 0); assert.match(r.note, /No relevant/);
});

test('structured messages and real events', async () => {
  const s = mk('Events'); await L.orchestrate(s);
  const m = s.msgs.find((x) => x.messageType === 'task');
  for (const k of ['id', 'sessionId', 'sender', 'recipient', 'messageType', 'content', 'payload', 'timestamp', 'status']) assert.ok(k in m, k);
  assert.ok(m.sessionId === s.id && s.msgs.some((x) => x.status === 'processed'));
  const types = new Set(s.events.map((e) => e.type));
  for (const t of ['workflow.started', 'task.assigned', 'agent.message.sent', 'agent.message.received', 'memory.updated', 'agent.finding.created', 'reviewer.feedback', 'revision.requested', 'revision.completed', 'agent.completed', 'workflow.completed']) assert.ok(types.has(t), t);
  assert.ok(s.msgs.some((x) => x.messageType === 'revision') && s.msgs.some((x) => x.messageType === 'approval'));
}, { timeout: 60000 });
test('provider dedupe + partial failure', async () => {
  const P = require('../providers'); const f = global.fetch;
  global.fetch = async (u) => { u = String(u);
    if (u.includes('openalex')) return { ok: true, json: async () => ({ results: [{ display_name: 'Deep Learning for X', doi: 'https://doi.org/10.1/abc', publication_year: 2020, authorships: [] }] }) };
    if (u.includes('crossref')) return { ok: true, json: async () => ({ message: { items: [{ title: ['Deep learning for X'], DOI: '10.1/ABC', issued: { 'date-parts': [[2020]] } }] } }) };
    return { ok: false, status: 400, headers: new Headers() }; };
  const r = await P.searchPapers('dedupe-test'); global.fetch = f;
  assert.equal(r.papers.length, 1); assert.deepEqual(r.papers[0].via.sort(), ['Crossref', 'OpenAlex']); assert.ok(r.papers[0].verifiedDoi); assert.ok(r.errors.semanticscholar);
});
test('pause gate halts the workflow until resumed', async () => {
  const s = mk('Pause'); s.paused = true; const p = L.orchestrate(s); await new Promise((r) => setTimeout(r, 1200));
  assert.equal(s.agents.scout.status, 'Idle'); s.paused = false; await p; assert.equal(s.status, 'done');
}, { timeout: 60000 });
