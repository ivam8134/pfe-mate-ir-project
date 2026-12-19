// Core: shared memory, agents, research providers, orchestrator, report.
const E = process.env;
const AG = {
  scout: ['Research Scout', 'Searches academic literature'],
  technical: ['Technical Expert', 'Algorithms, tools, datasets, metrics'],
  innovation: ['Innovation Analyst', 'Research gaps and novelty'],
  feasibility: ['Feasibility Analyst', 'Scope, compute, timeline'],
  reviewer: ['Critical Reviewer', 'Challenges unsupported claims'],
  report: ['Report Generator', 'Assembles the final report'],
};
const SECS = { overview: 'Project Overview', problem: 'Problem Definition', literature: 'Literature Review', approaches: 'Existing Approaches', technical: 'Technical Recommendations', gaps: 'Research Gaps', innovation: 'Proposed Innovation', feasibility: 'Feasibility Analysis', datasets: 'Potential Datasets', method: 'Suggested Methodology', risks: 'Risks and Limitations', recs: 'Final Recommendations' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function newSession(id, input, mode) {
  return { id, input, mode, status: 'queued', error: null, created: Date.now(), memory: [], msgs: [], log: [], papers: [], revised: false, report: null, v: 0, events: [], paused: false,
    agents: Object.fromEntries(Object.keys(AG).map((k) => [k, { status: 'Idle', task: '—', progress: 0, name: AG[k][0], role: AG[k][1], prompt: SYS[k], hist: [] }])),
    stages: ['Planning', 'Literature search', 'Analysis', 'Critical review', 'Revision', 'Report'].map((l) => ({ l, s: 'pending' })) };
}
const crypto = require('crypto');
const SYS = {
  scout: 'You are the RESEARCH SCOUT. Find and summarise existing academic approaches strictly from the retrieved papers; extract findings with sources.',
  technical: 'You are the TECHNICAL EXPERT. Recommend architectures, algorithms, frameworks, datasets, evaluation metrics and dependencies, building on the Scout papers in shared memory.',
  innovation: 'You are the INNOVATION ANALYST. Identify research gaps and novel directions from existing findings. Label unsupported ideas as hypotheses.',
  feasibility: 'You are the FEASIBILITY ANALYST. Assess difficulty, data availability, hardware, time constraints and obstacles; propose a realistic scope.',
  reviewer: 'You are the CRITICAL REVIEWER. Find unsupported claims, contradictions and unrealistic recommendations; request revisions.',
  report: 'You are the REPORT GENERATOR. Turn validated findings into final recommendations and research questions.',
};
const evt = (s, type, agent, data = {}) => { const e = { id: crypto.randomUUID(), sessionId: s.id, type, agent, timestamp: new Date().toISOString(), ...data }; s.events.push(e); if (s.events.length > 500) s.events.shift(); s.emit && s.emit(); return e; };
const ev = (s, t) => { s.log.push({ t: Date.now(), text: t }); s.emit && s.emit(); };
// Structured inter-agent message (shared schema). Events are emitted only from here, i.e. from real sends.
const msg = (s, from, to, text, task, type = 'finding', payload = {}) => {
  const m = { id: crypto.randomUUID(), sessionId: s.id, sender: from, recipient: to, messageType: type, content: text, payload, timestamp: new Date().toISOString(), status: 'sent', task, t: Date.now(), from, to, text };
  s.msgs.push(m); evt(s, 'agent.message.sent', from, { recipient: to, messageId: m.id, task });
  if (s.agents[to]) { m.status = 'delivered'; evt(s, 'agent.message.received', to, { sender: from, messageId: m.id, task }); }
  return m;
};
const stage = (s, i, st) => { s.stages[i].s = st; s.emit && s.emit(); };
const gate = async (s) => { while (s.paused) await sleep(300); };
const setA = (s, id, o) => { const a = s.agents[id]; Object.assign(a, o); if (o.status || o.task) { a.hist.push({ t: Date.now(), status: a.status, task: a.task }); a.hist = a.hist.slice(-40); }
  if (o.status === 'Working' && o.progress <= 15) evt(s, 'agent.activated', id, { task: a.task }); if (o.status === 'Completed') evt(s, 'agent.completed', id, { task: a.task }); s.emit && s.emit(); };
const remember = (s, agent, fs) => { for (const f of fs) { s.memory.push({ ...f, agent, n: s.memory.length + 1 }); evt(s, 'agent.finding.created', agent, { sec: f.sec, n: s.memory.length }); } evt(s, 'memory.updated', agent, { total: s.memory.length }); };

const { searchPapers, llm } = require('./providers');
const llmText = async (system, user) => (await llm(system + ' Respond as JSON {"answer": string}.', user)).answer;

// ---- Demo content (deterministic, labelled as simulated) ----
const F = (sec, finding, evidence, confidence, limitations, kind = 'ai', source = null) => ({ sec, finding, evidence, confidence, limitations, kind, source });
const DEMO_PAPERS = [1, 2, 3].map((i) => ({ title: `[DEMO EXAMPLE ${i}] Sample reference, not a real publication`, authors: ['Demo Author'], year: 2024, doi: null, abstract: 'Placeholder entry shown only in DEMO MODE.', source: 'Demo data', url: null, via: 'demo' }));
function demoOut(id, t, s) {
  const o = {
    scout: { fs: [F('literature', `Prior work on "${t}" is dominated by supervised deep-learning baselines (simulated).`, 'Simulated survey of 3 example papers.', 'medium', 'Demo data, not real literature.', 'ai'), F('approaches', 'Classical ML baselines are cheap but plateau on complex inputs; transformer models score higher but need GPUs (simulated).', 'Simulated comparison.', 'medium', 'Demo data.', 'ai')], m: ['technical', 'Found 3 example papers using transformer models. Please evaluate their technical feasibility.'] },
    technical: { fs: [F('technical', 'Fine-tune a small pretrained model rather than training from scratch; compare against a classical baseline.', 'Common practice; see Research Scout findings.', 'high', 'Needs GPU for practical fine-tuning.'), F('method', 'Evaluate with F1, precision/recall and a held-out test split; report variance over 3 seeds.', 'Standard evaluation protocol.', 'high', 'Metric choice depends on class balance.')], m: ['feasibility', 'Proposed architecture requires a GPU for practical training. Please assess a lighter alternative.'] },
    feasibility: { fs: [F('feasibility', 'Scope is feasible in 4-5 months if limited to one public dataset and one fine-tuned model.', 'Timeline estimate from the stated duration.', 'medium', 'Depends on dataset access.'), F('risks', 'Free Colab/Kaggle GPUs are enough for a small model; larger models are out of scope.', 'Compute estimate.', 'medium', 'Quotas vary.')], m: ['innovation', 'Dataset availability is limited. Consider a gap that uses publicly available data.'] },
    innovation: { fs: s.revised ? [F('gaps', 'Hypothesis: a lightweight model + data augmentation may match larger models on small public datasets.', 'Reviewer asked for support; grounded in Technical Expert and Feasibility findings, and flagged as untested.', 'low', 'Unverified; requires experiments.', 'hypothesis')] : [F('gaps', 'Existing work is clearly lacking in this area and a novel model would outperform all baselines.', 'None cited.', 'high', 'Strong claim.', 'hypothesis')], m: ['reviewer', 'Draft gap and hypotheses ready for review.'] },
    report: { fs: [F('recs', 'Recommended direction: compare a lightweight fine-tuned model with a classical baseline on one public dataset, and test augmentation as the contribution.', 'Synthesised from validated memory items.', 'medium', 'Simulated demo output.'), F('recs', 'Possible research question: How much accuracy does a lightweight model lose versus a larger one, and can augmentation close the gap?', 'Derived from gap + feasibility.', 'medium', 'Needs literature validation.', 'hypothesis')], m: ['orchestrator', 'Report assembled from validated findings.'] },
  }[id];
  return { findings: o.fs, message: { to: o.m[0], text: o.m[1] } };
}

// ---- Agents ----
async function runAgent(s, id, task, extra = '') {
  const t = s.input.title;
  await gate(s);
  msg(s, 'orchestrator', id, task, task, 'task', { extra });
  evt(s, 'task.assigned', id, { task });
  setA(s, id, { status: 'Working', task, progress: 15 });
  let out;
  if (s.mode === 'demo') { await sleep(1500 + Math.random() * 1500); out = demoOut(id, t, s); }
  else {
    const mem = s.memory.map((m) => `#${m.n} [${m.agent}/${m.sec}] ${m.finding}`).join('\n');
    const papers = s.papers.map((p, i) => `P${i + 1}: ${p.title} (${p.year}) ${p.doi || p.url || ''} :: ${p.abstract}`).join('\n');
    out = await llm(`${SYS[id]} You are one agent in a multi-agent team. Never invent papers, DOIs or authors; cite only the numbered papers provided (put its DOI/URL in "source") or leave source null. Mark kind as "verified" only if backed by a provided paper, else "ai" or "hypothesis". Return JSON {"findings":[{"sec":one of ${Object.keys(SECS).join('|')},"finding":str,"evidence":str,"source":str|null,"confidence":"low|medium|high","limitations":str,"kind":"verified|ai|hypothesis"}],"message":{"to":"scout|technical|innovation|feasibility|reviewer|orchestrator","type":"finding|feedback","text":str}}. 3-5 findings.`,
      `Project: ${JSON.stringify(s.input)}\nTask: ${task} ${extra}\nPapers:\n${papers || 'none found'}\nShared memory:\n${mem || 'empty'}`);
  }
  const urls = new Set(s.papers.flatMap((p) => [p.doi, p.url]).filter(Boolean));
  const fs = (out.findings || []).map((f) => (s.mode === 'real' && f.source && !urls.has(f.source) ? { ...f, source: null, kind: f.kind === 'verified' ? 'ai' : f.kind } : f));
  remember(s, id, fs);
  ev(s, `${AG[id][0]} shared ${fs.length} findings to memory`);
  const to = AG[out.message?.to] || out.message?.to === 'orchestrator' ? out.message.to : 'orchestrator';
  msg(s, id, to, out.message?.text || 'Done.', task, out.message?.type === 'feedback' ? 'feedback' : 'finding', id === 'scout' ? { papers: s.papers.slice(0, 6).map((p) => ({ title: p.title, doi: p.doi, via: p.via })) } : { findings: fs.map((f) => f.finding.slice(0, 120)) });
  s.msgs.filter((m) => m.recipient === id && m.status === 'delivered').forEach((m) => (m.status = 'processed'));
  setA(s, id, { status: 'Completed', progress: 100 });
}

async function review(s) {
  setA(s, 'reviewer', { status: 'Working', task: 'Reviewing findings', progress: 20 });
  await gate(s);
  msg(s, 'orchestrator', 'reviewer', 'Review all findings in shared memory.', 'Review', 'task');
  let weak;
  if (s.mode === 'demo') { await sleep(2000); weak = s.revised ? [] : [{ agent: 'innovation', issue: 'The research gap is not supported by any evidence.' }]; }
  else {
    const o = await llm('You are the Critical Reviewer. Check claims for evidence, contradictions and realism. Return JSON {"weak":[{"agent":"scout|technical|innovation|feasibility","issue":str}],"notes":[{"sec":"risks","finding":str,"evidence":str,"confidence":"low|medium|high","limitations":str,"kind":"ai"}]}. Empty weak if acceptable.', s.memory.map((m) => `#${m.n} [${m.agent}] ${m.finding} | evidence: ${m.evidence} | conf ${m.confidence}`).join('\n'));
    weak = (o.weak || []).filter((w) => AG[w.agent] && w.agent !== 'reviewer'); remember(s, 'reviewer', o.notes || []);
  }
  if (s.revised) weak = [];
  if (weak.length) {
    setA(s, 'reviewer', { status: 'Needs Revision', progress: 100 });
    ev(s, `Reviewer identified a weakness: ${weak[0].issue}`);
    evt(s, 'reviewer.feedback', 'reviewer', { approved: false, target: weak[0].agent });
    msg(s, 'reviewer', weak[0].agent, `${weak[0].issue} Request further investigation.`, 'Review', 'feedback', { issues: weak });
  } else { setA(s, 'reviewer', { status: 'Completed', progress: 100 }); evt(s, 'reviewer.feedback', 'reviewer', { approved: true }); msg(s, 'reviewer', 'orchestrator', 'Findings are adequately supported; remaining limitations are documented.', 'Review', 'approval'); }
  return weak;
}

// ---- Orchestrator ----
async function orchestrate(s) {
  try { await run(s); } catch (e) { evt(s, 'workflow.failed', null, { error: e.message }); throw e; }
}
async function run(s) {
  s.status = 'running'; evt(s, 'workflow.started', null); ev(s, `Research started (${s.mode === 'demo' ? 'DEMO MODE' : 'REAL AI MODE'})`);
  const I = s.input;
    stage(s, 0, 'done'); stage(s, 1, 'active');
  if (s.mode === 'demo') s.papers = DEMO_PAPERS;
  else {
    setA(s, 'scout', { status: 'Working', task: 'Querying OpenAlex / Crossref', progress: 10 });
    const r = await searchPapers(`${I.title} ${I.description}`.slice(0, 200)); s.papers = r.papers;
    for (const [k, v] of Object.entries(r.errors)) ev(s, `Provider ${k} unavailable: ${v}`);
    s.papers.forEach((p) => evt(s, 'research.paper.discovered', 'scout', { title: p.title, doi: p.doi, via: p.via }));
    ev(s, s.papers.length ? `${s.papers.length} academic sources discovered` : 'No relevant academic sources found');
  }
  await runAgent(s, 'scout', 'Summarise existing approaches from sources');
  stage(s, 1, 'done'); stage(s, 2, 'active');
  await Promise.all([runAgent(s, 'technical', 'Recommend approaches, tools, datasets, metrics'), runAgent(s, 'feasibility', 'Assess difficulty, compute and scope')]);
  await runAgent(s, 'innovation', 'Identify research gaps using shared memory');
  stage(s, 2, 'done'); stage(s, 3, 'active'); await gate(s);
  let weak = await review(s);
  stage(s, 3, 'done');
  if (weak.length) {
    stage(s, 4, 'active'); s.revised = true;
    ev(s, 'Revision requested'); evt(s, 'revision.requested', 'orchestrator', { target: weak[0].agent });
    msg(s, 'orchestrator', weak[0].agent, `Revise: ${weak[0].issue}`, 'Revision', 'revision', { issues: weak });
    await runAgent(s, weak[0].agent, 'Revise findings', `Reviewer issue: ${weak[0].issue}`);
    evt(s, 'revision.completed', weak[0].agent); stage(s, 4, 'done'); await review(s);
  } else stage(s, 4, 'skipped');
  stage(s, 5, 'active');
  await runAgent(s, 'report', 'Generate the final report');
  s.report = buildReport(s); stage(s, 5, 'done');
  s.status = 'done'; evt(s, 'workflow.completed', null); ev(s, 'Report generated');
}

function buildReport(s) {
  const sections = Object.entries(SECS).map(([k, title]) => ({ key: k, title, items: k === 'overview' ? [{ finding: s.input.description, kind: 'user', confidence: '-', evidence: `Field: ${s.input.field}`, limitations: '' }] : s.memory.filter((m) => m.sec === k) }));
  return { title: s.input.title, mode: s.mode, sections, references: s.papers, note: s.papers.length ? '' : 'No relevant academic papers were found. No references were invented.' };
}

async function ask(s, key, q) {
  const sec = s.report.sections.find((x) => x.key === key); const ctx = sec ? sec.items.map((i) => i.finding).join('\n') : '';
  if (s.mode === 'demo') return `[DEMO] Simulated answer: regarding "${sec?.title}", the main point is: ${ctx.split('\n')[0] || 'no content'}. Switch to Real AI Mode for genuine follow-up reasoning.`;
  return llmText('You answer follow-up questions about one section of a research report. Be concise and flag uncertainty.', `Section: ${ctx}\nQuestion: ${q}`);
}
module.exports = { SYS, evt, newSession, orchestrate, runAgent, searchPapers, buildReport, ask, AG, SECS, llm };
