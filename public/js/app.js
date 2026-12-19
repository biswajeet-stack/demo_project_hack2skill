/**
 * UI controller: holds client state, wires events, renders results.
 * Raw files are parsed locally (parsers.js); only normalised records are sent.
 */
import { parseFile, RECORD_TYPES } from './parsers.js';
import { postJson, getJson, deleteJson } from './api.js';
import { el, replaceChildren, downloadText, formatMonth } from './dom.js';
import { buildDashboard } from './charts.js';
import { reportContent, reportMarkdown, reportHtml, deckHtml } from './reports.js';
import { buildRewindSlides, W as REWIND_W, H as REWIND_H } from './rewind.js';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const DEMO_FILES = [
  { name: 'journal-2026.md' },
  { name: 'family-notes.md', private: true },
  { name: 'calendar-2026.ics' },
  { name: 'expenses-2026.csv' },
  { name: 'gym-activity.csv' },
  { name: 'project-log.md' },
  { name: 'q2-retro.md' },
];
const SUGGESTED_QUESTIONS = [
  'Which months drained me most, and why?',
  'What was the biggest turning point of my year?',
  'What did I say mattered but never made time for?',
  'Draft a short LinkedIn post about my year',
];
const KIND_LABEL = { pattern: 'Pattern', turning_point: 'Turning point', blind_spot: 'Blind spot' };

const state = {
  /** @type {{key: string, name: string, type: string, private: boolean, records: any[]}[]} */
  sources: [],
  nextId: 1,
  analysis: null,
  chat: [],
  filter: 'all',
  lastStory: '',
  story: null,
  plan: null,
  challengeTarget: null,
  chatPending: false,
  savedReviewId: null,
  firebaseConfigured: false,
};

const $ = (id) => document.getElementById(id);

/* ---------- state helpers ---------- */

function allRecords() {
  return state.sources.flatMap((s) => s.records.map((r) => ({ ...r, private: s.private })));
}

function recordIndex() {
  return new Map(allRecords().map((r) => [r.id, r]));
}

function insightsForApi() {
  return (state.analysis?.insights ?? []).map(({ id, kind, title, detail, period, confidence, evidence, private: p }) => ({
    id, kind, title, detail, period, confidence, evidence, private: Boolean(p),
  }));
}

/** Parse a file into a source. Returns the number of entries added (0 if none). */
function addSource(name, text, { type, isPrivate = false, quiet = false } = {}) {
  const records = parseFile(name, text, type);
  if (records.length === 0) {
    if (!quiet) announce(`No entries found in ${name}. Check the format and try again.`, true);
    return 0;
  }
  const withIds = records.map((r) => ({ ...r, id: `E${state.nextId++}` }));
  state.sources.push({ key: crypto.randomUUID(), name, type: type ?? withIds[0].type, private: isPrivate, records: withIds });
  invalidateResults();
  renderSources();
  if (!quiet) announce(`Added ${name}: ${withIds.length} entries.`, 'success');
  return withIds.length;
}

function invalidateResults() {
  // Data changed, so previous AI results no longer describe it.
  if (state.analysis) announce('Your data changed. Run the analysis again to refresh insights.');
  state.analysis = null;
  state.chat = [];
  state.plan = null;
  state.story = null;
  setTabsEnabled(false);
}

/* ---------- status & busy ---------- */

/**
 * Show a status banner. kind: 'info' (default), 'success', 'busy', or
 * 'error' (true is accepted for backwards compatibility).
 */
let statusTimer = null;
function announce(message, kind = 'info') {
  const status = $('status');
  const type = kind === true ? 'error' : (kind || 'info');
  status.textContent = message;
  status.classList.remove('error', 'success', 'busy', 'info');
  status.classList.add(type);
  // Success/info messages clear themselves so they never cover the page;
  // "working…" and errors stay until replaced.
  clearTimeout(statusTimer);
  if (type === 'success' || type === 'info') {
    statusTimer = setTimeout(() => { if (status.textContent === message) status.textContent = ''; }, 8000);
  }
}

/** What the app is doing at each stage, so long waits never look frozen. */
const BUSY_STAGES = {
  analyse: ['Reading your records…', 'Finding patterns and turning points…', 'Checking every citation against your data…', 'Scoring each month…', 'Almost there…'],
  plan: ['Reviewing your insights…', 'Sizing the plan to what this year showed…', 'Linking each commitment to evidence…', 'Almost there…'],
  story: ['Removing private items…', 'Writing your story…', 'Redacting private words…', 'Almost there…'],
  challenge: ['Re-reading the evidence…', 'Weighing your point…', 'Almost there…'],
};

/**
 * Run a slow task with visible progress: spinner on the button, and a
 * sticky banner with the current stage and elapsed seconds, updated every second.
 */
const STAGES_FOR_LABEL = {
  'Analysing your year…': BUSY_STAGES.analyse,
  'Building your plan…': BUSY_STAGES.plan,
  'Writing your story…': BUSY_STAGES.story,
  'Re-examining evidence…': BUSY_STAGES.challenge,
};

async function withBusy(button, label, task, stages = STAGES_FOR_LABEL[label] ?? []) {
  const original = button.textContent;
  const started = Date.now();
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = label;
  const tick = () => {
    const secs = Math.floor((Date.now() - started) / 1000);
    const stage = stages.length ? stages[Math.min(Math.floor(secs / 6), stages.length - 1)] : '';
    announce(`${label} ${stage} ${secs}s${secs >= 20 ? ' · still working, this can take up to a minute' : ''}`.replace(/\s+/g, ' '), 'busy');
  };
  tick();
  const timer = setInterval(tick, 1000);
  try {
    await task();
  } catch (err) {
    clearInterval(timer);
    announce(err.message, true);
  } finally {
    clearInterval(timer);
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.textContent = original;
  }
}

/* ---------- tabs (WAI-ARIA tabs pattern) ---------- */

const tabs = () => [...document.querySelectorAll('[role="tab"]')];

function selectTab(tab, focus = true) {
  if (tab.getAttribute('aria-disabled') === 'true') return;
  for (const t of tabs()) {
    const selected = t === tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !selected;
  }
  if (focus) tab.focus();
}

function setTabsEnabled(enabled) {
  for (const t of tabs().slice(1)) {
    t.setAttribute('aria-disabled', String(!enabled));
    if (enabled) t.removeAttribute('title');
    else t.title = 'Add your data and run "Analyse my year" first';
  }
}

function initTabs() {
  const list = tabs();
  list.forEach((tab, i) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (e) => {
      const enabled = list.filter((t) => t.getAttribute('aria-disabled') !== 'true');
      const pos = enabled.indexOf(tab);
      let next = null;
      if (e.key === 'ArrowRight') next = enabled[(pos + 1) % enabled.length];
      if (e.key === 'ArrowLeft') next = enabled[(pos - 1 + enabled.length) % enabled.length];
      if (e.key === 'Home') next = enabled[0];
      if (e.key === 'End') next = enabled.at(-1);
      if (next) { e.preventDefault(); selectTab(next); }
    });
    tab.dataset.index = String(i);
  });
}

/* ---------- evidence dialog ---------- */

function showEvidence(ids, title = 'Evidence') {
  const index = recordIndex();
  const items = ids.map((id) => index.get(id)).filter(Boolean);
  $('evidence-title').textContent = title;
  replaceChildren($('evidence-list'), items.length
    ? items.map((r) => el('li', {},
      el('p', { class: 'evidence-meta' }, `${r.id} · ${r.date ?? 'undated'} · ${r.type} · ${r.source}${r.private ? ' · private' : ''}`),
      el('p', {}, r.text)))
    : el('li', {}, 'No verifiable evidence was cited.'));
  $('evidence-dialog').showModal();
}

function evidenceChips(ids) {
  if (!ids?.length) return el('span', { class: 'muted' }, 'No cited evidence');
  return el('span', { class: 'chips' }, ids.slice(0, 8).map((id) => el('button', {
    type: 'button', class: 'chip', 'aria-label': `View evidence ${id}`, onclick: () => showEvidence([id], `Evidence ${id}`),
  }, id)), ids.length > 8 ? el('button', {
    type: 'button', class: 'chip', onclick: () => showEvidence(ids, 'All evidence'),
  }, `+${ids.length - 8} more`) : null);
}

/* ---------- step 1: sources ---------- */

function dateRange(records) {
  const dates = records.map((r) => r.date).filter(Boolean).sort();
  return dates.length ? `${dates[0]} → ${dates.at(-1)}` : 'undated';
}

function renderSources() {
  const has = state.sources.length > 0;
  $('sources-table').hidden = !has;
  $('sources-card').hidden = !has;
  $('sources-empty').hidden = has;
  $('analyze-btn').disabled = !has;
  updateLauncher();

  replaceChildren($('sources-body'), state.sources.map((s) => {
    const typeId = `type-${s.key}`;
    const privId = `priv-${s.key}`;
    return el('tr', {},
      el('th', { scope: 'row' }, s.name),
      el('td', {},
        el('label', { for: typeId, class: 'visually-hidden' }, `Type for ${s.name}`),
        el('select', {
          id: typeId,
          onchange: (e) => { s.type = e.target.value; s.records = s.records.map((r) => ({ ...r, type: s.type })); invalidateResults(); },
        }, RECORD_TYPES.map((t) => el('option', { value: t, selected: t === s.type }, t)))),
      el('td', {}, s.records.length),
      el('td', {}, dateRange(s.records)),
      el('td', {},
        el('input', {
          type: 'checkbox', id: privId, checked: s.private,
          onchange: (e) => { s.private = e.target.checked; announce(`${s.name} is now ${s.private ? 'private: it will be left out of your shared story' : 'shareable'}.`); },
        }),
        el('label', { for: privId, class: 'visually-hidden' }, `Keep ${s.name} private`)),
      el('td', {}, el('button', {
        type: 'button', class: 'link-button', 'aria-label': `Remove ${s.name}`,
        onclick: () => { state.sources = state.sources.filter((x) => x !== s); invalidateResults(); renderSources(); announce(`Removed ${s.name}.`); },
      }, 'Remove')));
  }));
}

/**
 * Add several files at once with a visible per-file progress list.
 * The FileList is copied first: it is live, and resetting the input (done
 * right after selection) used to empty it after the first file.
 */
async function handleFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  const rows = files.map((file) => ({
    file,
    item: el('li', { class: 'upload-item pending' }, el('span', { class: 'upload-name' }, file.name), el('span', { class: 'upload-state' }, 'Waiting…')),
  }));
  $('upload-progress').hidden = false;
  replaceChildren($('upload-list'), rows.map((r) => r.item));
  let done = 0;
  let added = 0;
  const setRow = (r, cls, text) => {
    r.item.className = `upload-item ${cls}`;
    r.item.querySelector('.upload-state').textContent = text;
  };
  const progress = () => {
    const pct = Math.round((done / files.length) * 100);
    $('upload-bar-fill').style.width = `${pct}%`;
    $('upload-bar-fill').parentElement.setAttribute('aria-valuenow', String(pct));
    $('upload-summary').textContent = `Processing ${Math.min(done + 1, files.length)} of ${files.length} files…`;
  };
  announce(`Adding ${files.length} file${files.length === 1 ? '' : 's'}…`, 'busy');
  progress();
  for (const r of rows) {
    if (r.file.size > MAX_FILE_BYTES) {
      setRow(r, 'failed', 'Skipped: larger than 2 MB');
    } else {
      setRow(r, 'active', 'Reading…');
      try {
        const text = await r.file.text();
        setRow(r, 'active', 'Finding entries…');
        await new Promise((resolve) => setTimeout(resolve, 0)); // let the list repaint
        const count = addSource(r.file.name, text, { quiet: true });
        if (count) { setRow(r, 'done', `✓ ${count} entries`); added += 1; } else setRow(r, 'failed', 'No dated entries found');
      } catch {
        setRow(r, 'failed', 'Could not read this file');
      }
    }
    done += 1;
    progress();
  }
  const skipped = files.length - added;
  $('upload-summary').textContent = `Done: ${added} of ${files.length} file${files.length === 1 ? '' : 's'} added${skipped ? `, ${skipped} skipped` : ''}.`;
  announce(added
    ? `Added ${added} file${added === 1 ? '' : 's'}${skipped ? ` (${skipped} skipped, see the list)` : ''}. Next: press "Analyse my year".`
    : 'None of those files could be added. See the list under "Upload your files".', added ? 'success' : true);
}

async function loadDemo() {
  state.sources = [];
  state.nextId = 1;
  invalidateResults();
  const texts = await Promise.all(DEMO_FILES.map((f) => fetch(`demo/${f.name}`).then((r) => r.text())));
  DEMO_FILES.forEach((f, i) => addSource(f.name, texts[i], { isPrivate: Boolean(f.private) }));
  $('focus').value = 'Which months drained the team most, and what drove our biggest SaaS and agency wins?';
  announce(`Sample year loaded (PulseStack Media): ${allRecords().length} entries from ${DEMO_FILES.length} sources. "family-notes.md" is already marked private. Next: press "Analyse my year".`, 'success');
}

/* ---------- step 2: insights ---------- */

function renderAnalysis() {
  const a = state.analysis;
  $('summary').textContent = a.summary;
  const c = a.coverage;
  $('coverage-note').textContent = [
    `Based on ${c.totalRecords} entries from ${c.sources.length} sources.`,
    c.emptyMonths.length ? `No data for ${c.emptyMonths.map(formatMonth).join(', ')}.` : '',
    c.undated ? `${c.undated} entries had no date.` : '',
    c.sampling,
  ].filter(Boolean).join(' ');

  replaceChildren($('dashboard'), buildDashboard(a, formatMonth));

  replaceChildren($('months'), a.months.map((m) => el('li', {},
    el('button', {
      type: 'button', class: `month energy-${m.energy}`,
      'aria-label': `${formatMonth(m.month)}: energy ${m.energy} of 5, ${m.label}. Show evidence.`,
      onclick: () => showEvidence(m.evidence, `${formatMonth(m.month)} evidence`),
    },
    el('span', { class: 'month-bar', style: undefined, dataset: { energy: String(m.energy) } }),
    el('span', { class: 'month-name' }, formatMonth(m.month)),
    el('span', { class: 'month-score' }, `${m.energy}/5`),
    el('span', { class: 'month-label' }, m.label)))));

  renderInsights();
  replaceChildren($('gaps'), (a.gaps.length ? a.gaps : ['No major gaps reported.']).map((g) => el('li', {}, g)));
}

function renderInsights() {
  const list = state.analysis.insights.filter((i) => state.filter === 'all' || i.kind === state.filter);
  replaceChildren($('insights'), list.length ? list.map(insightCard) : el('p', { class: 'muted' }, 'No insights of this kind.'));
}

function insightCard(insight) {
  const privId = `ins-priv-${insight.id}`;
  const thin = insight.unsupported || insight.confidence === 'low';
  return el('article', { class: `insight kind-${insight.kind}${insight.withdrawn ? ' withdrawn' : ''}`, 'aria-labelledby': `h-${insight.id}` },
    el('div', { class: 'insight-top' },
      el('span', { class: 'badge' }, KIND_LABEL[insight.kind] ?? insight.kind),
      el('span', { class: `badge conf-${insight.confidence}` }, `${insight.confidence} confidence`),
      insight.period ? el('span', { class: 'muted' }, insight.period) : null),
    el('h4', { id: `h-${insight.id}` }, insight.withdrawn ? `Withdrawn: ${insight.title}` : insight.title),
    el('p', {}, insight.detail),
    insight.evidenceNote ? el('p', { class: thin ? 'note warn' : 'note' }, thin ? `Thin evidence: ${insight.evidenceNote}` : insight.evidenceNote) : null,
    el('div', { class: 'insight-evidence' }, el('span', { class: 'muted' }, 'Evidence: '), evidenceChips(insight.evidence)),
    insight.challenge ? el('div', { class: 'challenge-result' },
      el('p', {}, el('strong', {}, 'You said: '), insight.challenge.objection),
      el('p', {}, el('strong', {}, `Analyst (${insight.challenge.verdict}): `), insight.challenge.response)) : null,
    el('div', { class: 'insight-actions' },
      el('button', { type: 'button', class: 'secondary', onclick: () => openChallenge(insight) }, 'Challenge'),
      el('span', { class: 'inline-check' },
        el('input', {
          type: 'checkbox', id: privId, checked: Boolean(insight.private),
          onchange: (e) => { insight.private = e.target.checked; announce(`Insight "${insight.title}" ${insight.private ? 'will be left out of' : 'may appear in'} your story.`); },
        }),
        el('label', { for: privId }, 'Keep out of shared story'))));
}

function openChallenge(insight) {
  state.challengeTarget = insight;
  $('challenge-insight').textContent = insight.title;
  $('objection').value = '';
  $('challenge-dialog').showModal();
  $('objection').focus();
}

async function submitChallenge(e) {
  e.preventDefault();
  const insight = state.challengeTarget;
  const objection = $('objection').value.trim();
  if (!insight || !objection) return;
  await withBusy(e.submitter ?? $('challenge-form').querySelector('[type=submit]'), 'Re-examining evidence…', async () => {
    const result = await postJson('/api/challenge', { records: allRecords(), insight, objection });
    Object.assign(insight, result.insight, { challenge: { objection, verdict: result.verdict, response: result.response } });
    $('challenge-dialog').close();
    renderInsights();
    announce(`Challenge result: insight ${result.verdict}.`, 'success');
  });
}

/* ---------- step 3: Rearview AI (chat) ---------- */

// The same conversation is shown in two places: the full-page "Rearview AI"
// step and the floating side panel available on every step.
const CHAT_VIEWS = [
  { log: 'chat-log', suggestions: 'suggestions', form: 'ask-form', input: 'question' },
  { log: 'drawer-log', suggestions: 'drawer-suggestions', form: 'drawer-form', input: 'drawer-question' },
];
const WELCOME = "Hi, I'm Rearview AI. Ask me anything about your year: what drained you, what changed, what you might have missed. I answer from your records, cite them, and tell you plainly when the evidence is thin.";

const avatar = () => el('span', { class: 'ai-avatar', 'aria-hidden': 'true' }, 'R');

function chatBubble(m) {
  if (m.role === 'user') {
    return el('div', { class: 'msg-row user' }, el('div', { class: 'msg user' }, el('p', { class: 'msg-who' }, 'You'), el('p', {}, m.text)));
  }
  const isData = m.mode !== 'chat' && !m.welcome && !m.error;
  return el('div', { class: 'msg-row assistant' }, avatar(),
    el('div', { class: `msg assistant${m.error ? ' error' : ''}` },
      el('p', { class: 'msg-who' }, isData && m.confidence ? `Rearview AI · ${m.confidence} confidence` : 'Rearview AI'),
      (String(m.text ?? '').trim() || "I couldn't put an answer together for that. Try rephrasing, or ask about a specific month or topic.")
        .split(/\n{2,}/).map((para) => el('p', {}, para)),
      isData && m.evidenceNote ? el('p', { class: 'note warn' }, m.evidenceNote) : null,
      isData && m.evidence?.length ? el('div', { class: 'insight-evidence' }, el('span', { class: 'muted' }, 'Sources: '), evidenceChips(m.evidence)) : null));
}

function renderChat() {
  const messages = state.chat.length ? state.chat : [{ role: 'assistant', welcome: true, text: WELCOME }];
  const last = state.chat.filter((m) => m.role === 'assistant' && !m.error).at(-1);
  const questions = last?.followUps?.length ? last.followUps : SUGGESTED_QUESTIONS;
  for (const view of CHAT_VIEWS) {
    const log = $(view.log);
    replaceChildren(log, messages.map(chatBubble),
      state.chatPending ? el('div', { class: 'msg-row assistant' }, avatar(), el('div', { class: 'msg assistant typing', 'aria-label': 'Rearview AI is typing' }, el('span'), el('span'), el('span'))) : null);
    replaceChildren($(view.suggestions), questions.map((q) => el('button', {
      type: 'button', class: 'chip-toggle', disabled: state.chatPending, onclick: () => sendMessage(q),
    }, q)));
    log.scrollTop = log.scrollHeight;
  }
}

async function sendMessage(text) {
  const question = String(text ?? '').trim();
  if (!question || state.chatPending) return;
  if (!state.sources.length) { announce('Add some data first (step 1), then chat with Rearview AI about it.', true); return; }
  const history = state.chat.filter((m) => !m.error).map(({ role, text: t }) => ({ role, text: t }));
  state.chat.push({ role: 'user', text: question });
  state.chatPending = true;
  for (const view of CHAT_VIEWS) { $(view.input).value = ''; }
  setChatBusy(true);
  renderChat();
  try {
    const res = await postJson('/api/ask', { records: allRecords(), insights: insightsForApi(), history, question });
    state.chat.push({ role: 'assistant', text: res.answer, ...res });
  } catch (err) {
    state.chat.push({ role: 'assistant', error: true, text: `Sorry, I couldn't answer that: ${err.message}` });
  } finally {
    state.chatPending = false;
    setChatBusy(false);
    renderChat();
  }
}

function setChatBusy(busy) {
  for (const view of CHAT_VIEWS) {
    const btn = $(view.form).querySelector('button[type=submit]');
    btn.disabled = busy;
    btn.setAttribute('aria-busy', String(busy));
  }
}

function newChat() {
  state.chat = [];
  renderChat();
}

function setDrawerOpen(open) {
  $('ai-drawer').hidden = !open;
  $('ai-launcher').setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('drawer-open', open);
  if (open) { renderChat(); $('drawer-question').focus(); } else { $('ai-launcher').focus(); }
}

function updateLauncher() {
  $('ai-launcher').hidden = state.sources.length === 0;
  if (state.sources.length === 0 && !$('ai-drawer').hidden) setDrawerOpen(false);
}

function initChat() {
  for (const view of CHAT_VIEWS) {
    $(view.form).addEventListener('submit', (e) => { e.preventDefault(); sendMessage($(view.input).value); });
    $(view.input).addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $(view.form).requestSubmit(); }
    });
  }
  $('chat-new').addEventListener('click', newChat);
  $('drawer-new').addEventListener('click', newChat);
  $('ai-launcher').addEventListener('click', () => setDrawerOpen($('ai-drawer').hidden));
  $('ai-close').addEventListener('click', () => setDrawerOpen(false));
  $('ai-drawer').addEventListener('keydown', (e) => { if (e.key === 'Escape') setDrawerOpen(false); });
  renderChat();
}

/* ---------- step 4: plan ---------- */

function planToMarkdown(plan) {
  const lines = [`# Plan for next year`, '', `**${plan.headline}**`, '', `_${plan.capacityNote}_`, ''];
  for (const q of plan.quarters) {
    lines.push(`## ${q.quarter}: ${q.focus}`);
    for (const c of q.commitments) lines.push(`- **${c.action}** — ${c.why} _(Measure: ${c.measure})_`);
    lines.push('');
  }
  lines.push('## Stop doing', ...plan.stopDoing.map((s) => `- **${s.action}** — ${s.why}`), '', '## Risks', ...plan.risks.map((r) => `- ${r}`));
  return lines.join('\n');
}

function renderPlan(plan) {
  const insightTitle = new Map((state.analysis?.insights ?? []).map((i) => [i.id, i.title]));
  replaceChildren($('plan-output'),
    el('h3', {}, plan.headline),
    el('p', { class: 'note' }, plan.capacityNote),
    el('div', { class: 'cards quarters' }, plan.quarters.map((q) => el('article', { class: 'quarter' },
      el('h4', {}, `${q.quarter}: ${q.focus}`),
      el('ul', {}, q.commitments.map((c) => el('li', {},
        el('p', {}, el('strong', {}, c.action)),
        el('p', {}, c.why),
        el('p', { class: 'muted' }, `Measure: ${c.measure}`),
        c.basedOn.length ? el('p', { class: 'muted' }, `Responds to: ${c.basedOn.map((id) => insightTitle.get(id) ?? id).join('; ')}`) : null,
        evidenceChips(c.evidence))))))),
    el('h4', {}, 'Stop doing'),
    el('ul', {}, plan.stopDoing.map((s) => el('li', {}, el('strong', {}, s.action), ` — ${s.why} `, evidenceChips(s.evidence)))),
    el('h4', {}, 'Risks to watch'),
    el('ul', {}, plan.risks.map((r) => el('li', {}, r))),
    el('button', { type: 'button', class: 'secondary', onclick: () => downloadText('plan-next-year.md', planToMarkdown(plan)) }, 'Download plan (.md)'));
}

async function submitPlan(e) {
  e.preventDefault();
  await withBusy(e.submitter, 'Building your plan…', async () => {
    const plan = await postJson('/api/plan', { records: allRecords(), insights: insightsForApi(), goals: $('goals').value });
    state.plan = plan;
    renderPlan(plan);
    announce('Plan ready.', 'success');
  });
}

/* ---------- step 5: story ---------- */

function storyToMarkdown(story) {
  return [`# ${story.title}`, `_${story.subtitle}_`, '', ...story.sections.flatMap((s) => [`## ${s.heading}`, s.body, '']), story.closing].join('\n');
}

async function submitStory(e) {
  e.preventDefault();
  const privateTerms = $('private-terms').value.split(',').map((t) => t.trim()).filter(Boolean);
  await withBusy(e.submitter, 'Writing your story…', async () => {
    const { story, excluded } = await postJson('/api/story', {
      records: allRecords(), insights: insightsForApi(), tone: $('tone').value, privateTerms,
    });
    state.lastStory = storyToMarkdown(story);
    state.story = story;
    $('story-excluded').hidden = false;
    $('story-excluded').textContent = `Left out for privacy: ${excluded.records} private entries and ${excluded.insights} insights (marked private or based on private entries)${privateTerms.length ? `; redacted ${privateTerms.length} term(s)` : ''}.`;
    replaceChildren($('story-output'),
      el('h3', {}, story.title),
      el('p', { class: 'muted' }, story.subtitle),
      story.sections.map((s) => [el('h4', {}, s.heading), el('p', {}, s.body)]),
      el('p', { class: 'closing' }, story.closing));
    $('story-actions').hidden = false;
    announce('Story ready.', 'success');
  });
}

/* ---------- step 6: report & deck builders ---------- */

const fileSlug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'year-in-review';

function buildExport(kind) {
  if (!state.analysis) return;
  const title = $('report-title').value.trim() || 'My Year in Review';
  const shareable = $('report-shareable').checked;
  const content = reportContent({ analysis: state.analysis, plan: state.plan, story: state.story, records: allRecords(), shareable });
  // Charts are built by our own code with textContent labels, so their markup is safe to serialise.
  // Export each chart with its title, description and key takeaway, not just the bare SVG.
  const charts = buildDashboard(state.analysis, formatMonth).map((fig) => ({
    title: fig.querySelector('figcaption')?.textContent ?? '',
    subtitle: fig.querySelector('.chart-sub')?.textContent ?? '',
    takeaway: (fig.querySelector('.chart-takeaway')?.textContent ?? '').replace(/^Key takeaway:\s*/, ''),
    svg: fig.querySelector('svg').outerHTML,
  }));
  const slug = fileSlug(title);

  if (kind === 'deck') downloadText(`${slug}-deck.html`, deckHtml(content, title, charts), 'text/html');
  else if (kind === 'html') downloadText(`${slug}-report.html`, reportHtml(content, title, charts), 'text/html');
  else downloadText(`${slug}-report.md`, reportMarkdown(content, title));

  const missing = [!state.plan && 'plan (step 4)', !state.story && 'story (step 5)'].filter(Boolean);
  const msg = `${kind === 'deck' ? 'Deck' : 'Report'} downloaded${shareable ? ` (shareable: ${content.excludedInsights} private or withdrawn insight(s) left out)` : ''}.${missing.length ? ` Tip: generate your ${missing.join(' and ')} to include them.` : ''}${kind !== 'md' ? ' Open it and use Print → Save as PDF for a PDF.' : ''}`;
  $('report-status').hidden = false;
  $('report-status').textContent = msg;
  announce(msg, 'success');
}

/* ---------- Rewind: story-style recap ---------- */

const rewind = { slides: [], index: 0 };

const privateTermsList = () => $('private-terms').value.split(',').map((t) => t.trim()).filter(Boolean);

/** Parse our own SVG string into a node (no innerHTML; slide text is XML-escaped). */
function svgNode(markup) {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  return document.importNode(doc.documentElement, true);
}

function setRewindPaused(paused) {
  $('rewind-dialog').classList.toggle('paused', paused);
  $('rewind-pause').textContent = paused ? 'Play' : 'Pause';
}

function showSlide(i) {
  rewind.index = Math.max(0, Math.min(i, rewind.slides.length - 1));
  const slide = rewind.slides[rewind.index];
  replaceChildren($('rewind-stage'), svgNode(slide.svg));
  // The active bar's fill animation drives auto-advance, so pausing the
  // animation (CSS) also pauses the slideshow: one clock, no timers.
  replaceChildren($('rewind-progress'), rewind.slides.map((_, n) => el('span', { class: `seg${n < rewind.index ? ' done' : ''}` },
    n === rewind.index ? el('span', { class: 'fill', onanimationend: () => { if (rewind.index < rewind.slides.length - 1) showSlide(rewind.index + 1); else setRewindPaused(true); } }) : null)));
  $('rewind-live').textContent = `Slide ${rewind.index + 1} of ${rewind.slides.length}: ${slide.label}`;
}

function openRewind() {
  if (!state.analysis) return;
  rewind.slides = buildRewindSlides({ analysis: state.analysis, plan: state.plan, records: allRecords(), privateTerms: privateTermsList() });
  if (!rewind.slides.length) return;
  setRewindPaused(false);
  $('rewind-dialog').showModal();
  showSlide(0);
  $('rewind-next').focus();
}

function svgToPngDownload(svg, fileName) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = REWIND_W;
      canvas.height = REWIND_H;
      canvas.getContext('2d').drawImage(img, 0, 0, REWIND_W, REWIND_H);
      canvas.toBlob((blob) => {
        if (!blob) { reject(new Error('Could not create the image.')); return; }
        const url = URL.createObjectURL(blob);
        const a = el('a', { href: url, download: fileName });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        resolve();
      }, 'image/png');
    };
    img.onerror = () => reject(new Error('Could not render this slide as an image.'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

const slideFileName = (i) => `rearview-rewind-${String(i + 1).padStart(2, '0')}-${rewind.slides[i].id}.png`;

async function downloadCurrentSlide() {
  try { await svgToPngDownload(rewind.slides[rewind.index].svg, slideFileName(rewind.index)); }
  catch (err) { $('rewind-live').textContent = err.message; }
}

async function downloadAllSlides() {
  setRewindPaused(true);
  try {
    for (let i = 0; i < rewind.slides.length; i += 1) {
      await svgToPngDownload(rewind.slides[i].svg, slideFileName(i));
      await new Promise((r) => setTimeout(r, 350)); // browsers throttle rapid downloads
    }
    $('rewind-live').textContent = `Downloaded ${rewind.slides.length} images.`;
  } catch (err) {
    $('rewind-live').textContent = err.message;
  }
}

function initRewind() {
  $('rewind-btn').addEventListener('click', openRewind);
  $('rewind-btn-report').addEventListener('click', openRewind);
  $('rewind-next').addEventListener('click', () => (rewind.index < rewind.slides.length - 1 ? showSlide(rewind.index + 1) : setRewindPaused(true)));
  $('rewind-prev').addEventListener('click', () => showSlide(rewind.index - 1));
  $('rewind-pause').addEventListener('click', () => setRewindPaused(!$('rewind-dialog').classList.contains('paused')));
  $('rewind-download').addEventListener('click', downloadCurrentSlide);
  $('rewind-download-all').addEventListener('click', downloadAllSlides);
  $('rewind-close').addEventListener('click', () => $('rewind-dialog').close());
  $('rewind-dialog').addEventListener('close', () => replaceChildren($('rewind-stage')));
  $('rewind-dialog').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); $('rewind-next').click(); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); showSlide(rewind.index - 1); }
    if (e.key === ' ' && !(e.target instanceof HTMLButtonElement && e.target.classList.contains('rewind-ctl'))) {
      e.preventDefault();
      setRewindPaused(!$('rewind-dialog').classList.contains('paused'));
    }
  });
}

/* ---------- analyse ---------- */

async function submitAnalysis(e) {
  e.preventDefault();
  await withBusy($('analyze-btn'), 'Analysing your year…', async () => {
    state.analysis = await postJson('/api/analyze', { records: allRecords(), focus: $('focus').value });
    state.chat = [];
    renderAnalysis();
    renderChat();
    setTabsEnabled(true);
    selectTab($('tab-insights'));
    announce(`Analysis ready: ${state.analysis.insights.length} insights. Press "Play your Rewind" for your year in story slides, or explore the charts below.`, 'success');
  });
}

/* ---------- Firebase Firestore save / load ---------- */

async function checkStatusAndReviews() {
  try {
    const [status, auth] = await Promise.all([
      getJson('/api/status'),
      getJson('/api/auth/me').catch(() => ({ user: null })),
    ]);

    if (status.authConfigured && !auth?.user) {
      window.location.replace('/auth.html');
      return;
    }

    state.firebaseConfigured = Boolean(status.firebaseConfigured);
    $('saved-reviews-section').hidden = !state.firebaseConfigured;
    $('save-review-btn').hidden = !state.firebaseConfigured;

    if (auth?.user) {
      const label = auth.user.isAnonymous ? 'Guest' : (auth.user.displayName || auth.user.email);
      $('auth-user').textContent = label;
      $('auth-user').hidden = false;
      $('logout-btn').hidden = false;
      $('auth-link').hidden = true;
    } else {
      $('auth-user').hidden = true;
      $('logout-btn').hidden = true;
      $('auth-link').hidden = false;
    }

    if (!status.aiConfigured) {
      announce('Tip: Add your GEMINI_API_KEY in .env and restart the server to run live AI analysis.');
    }
    if (state.firebaseConfigured) await loadSavedReviews();
  } catch {
    // Status endpoint optional in degraded mode.
  }
}

async function loadSavedReviews() {
  if (!state.firebaseConfigured) return;
  try {
    const { reviews } = await getJson('/api/reviews');
    $('saved-reviews-empty').hidden = reviews.length > 0;
    $('saved-reviews-empty').textContent = 'No saved reviews yet.';
    replaceChildren($('saved-reviews-list'), reviews.map((r) => el('li', {},
      el('p', {}, el('strong', {}, r.title), ` · ${r.insightCount} insight(s) · ${r.sourceCount} source(s)`),
      el('p', { class: 'muted' }, [
        r.updatedAt ? `Updated ${r.updatedAt.slice(0, 10)}` : '',
        r.hasPlan ? 'Plan' : '',
        r.hasStory ? 'Story' : '',
      ].filter(Boolean).join(' · ')),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'secondary', onclick: () => openSavedReview(r.id) }, 'Load'),
        el('button', { type: 'button', class: 'link-button', 'aria-label': `Delete ${r.title}`, onclick: () => removeSavedReview(r.id, r.title) }, 'Delete')))));
  } catch (err) {
    // Show the problem inside the saved-reviews card, not as a page-level error:
    // analysis still works even when saving is unavailable.
    $('saved-reviews-empty').hidden = false;
    $('saved-reviews-empty').textContent = err.message;
  }
}

async function saveCurrentReview() {
  if (!state.analysis) return;
  const title = $('report-title').value.trim() || 'My 2026 Year in Review';
  await withBusy($('save-review-btn'), 'Saving…', async () => {
    const saved = await postJson('/api/reviews', {
      id: state.savedReviewId ?? undefined,
      title,
      sources: state.sources,
      analysis: state.analysis,
      plan: state.plan,
      story: state.story,
      chat: state.chat,
    });
    state.savedReviewId = saved.id;
    await loadSavedReviews();
    announce(`Saved "${saved.title}".`, 'success');
  });
}

async function openSavedReview(id) {
  try {
    const review = await getJson(`/api/reviews/${encodeURIComponent(id)}`);
    state.savedReviewId = review.id;
    state.sources = Array.isArray(review.sources) ? review.sources : [];
    state.nextId = allRecords().length + 1;
    state.analysis = review.analysis;
    state.plan = review.plan ?? null;
    state.story = review.story ?? null;
    state.chat = Array.isArray(review.chat) ? review.chat : [];
    $('report-title').value = review.title || 'My 2026 Year in Review';
    renderSources();
    renderAnalysis();
    renderChat();
    if (state.plan) renderPlan(state.plan);
    if (state.story) {
      state.lastStory = storyToMarkdown(state.story);
      replaceChildren($('story-output'),
        el('h3', {}, state.story.title),
        el('p', { class: 'muted' }, state.story.subtitle),
        state.story.sections.map((s) => [el('h4', {}, s.heading), el('p', {}, s.body)]),
        el('p', { class: 'closing' }, state.story.closing));
      $('story-actions').hidden = false;
    }
    setTabsEnabled(true);
    selectTab($('tab-insights'));
    announce(`Loaded "${review.title}".`, 'success');
  } catch (err) {
    announce(err.message, true);
  }
}

async function removeSavedReview(id, title) {
  try {
    await deleteJson(`/api/reviews/${encodeURIComponent(id)}`);
    if (state.savedReviewId === id) state.savedReviewId = null;
    await loadSavedReviews();
    announce(`Deleted "${title}".`, 'success');
  } catch (err) {
    announce(err.message, true);
  }
}

/* ---------- wiring ---------- */

function init() {
  initTabs();
  setTabsEnabled(false);
  initRewind();
  initChat();
  renderSources();
  checkStatusAndReviews();

  $('file-input').addEventListener('change', (e) => { handleFiles(e.target.files); e.target.value = ''; });
  const zone = document.querySelector('.dropzone');
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('dragging'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragging'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('dragging'); handleFiles(e.dataTransfer.files); });

  $('paste-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('paste-name').value.trim() || `pasted-notes-${state.sources.length + 1}.md`;
    addSource(name.endsWith('.md') || name.endsWith('.txt') ? name : `${name}.md`, $('paste-text').value);
    e.target.reset();
  });
  $('demo-btn').addEventListener('click', () => loadDemo().catch(() => announce('Could not load the demo files.', true)));
  $('analyze-form').addEventListener('submit', submitAnalysis);
  $('plan-form').addEventListener('submit', submitPlan);
  $('story-form').addEventListener('submit', submitStory);
  $('challenge-form').addEventListener('submit', submitChallenge);
  $('challenge-cancel').addEventListener('click', () => $('challenge-dialog').close());

  for (const btn of document.querySelectorAll('[data-filter]')) {
    btn.addEventListener('click', () => {
      state.filter = btn.dataset.filter;
      for (const b of document.querySelectorAll('[data-filter]')) b.setAttribute('aria-pressed', String(b === btn));
      renderInsights();
    });
  }

  $('copy-story').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(state.lastStory); announce('Story copied to clipboard.', 'success'); }
    catch { announce('Copy failed. Use Download instead.', true); }
  });
  $('download-story').addEventListener('click', () => downloadText('my-year-in-review.md', state.lastStory));
  $('build-report').addEventListener('click', () => buildExport('html'));
  $('build-deck').addEventListener('click', () => buildExport('deck'));
  $('build-md').addEventListener('click', () => buildExport('md'));
  $('save-review-btn').addEventListener('click', saveCurrentReview);
  $('logout-btn').addEventListener('click', async () => {
    try {
      await postJson('/api/auth/logout', {});
      window.location.replace('/auth.html');
    } catch (err) {
      announce(err.message, true);
    }
  });
}

init();
