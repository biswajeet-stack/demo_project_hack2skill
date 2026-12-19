/**
 * Rearview AI: the conversational assistant.
 *
 * One conversation, shown in two places: the full-page step 3 and the
 * floating side panel available on every step. Replies are revealed word by
 * word like a person typing (instant with prefers-reduced-motion, and a click
 * on the reply shows it all), and sources/follow-ups appear once it is done.
 * Drafts the user asked for (a LinkedIn post, a message) arrive in their own
 * field, already free of citation markers, and render as a copyable card.
 */
import { el, replaceChildren } from './dom.js';

const VIEWS = [
  { log: 'chat-log', suggestions: 'suggestions', form: 'ask-form', input: 'question' },
  { log: 'drawer-log', suggestions: 'drawer-suggestions', form: 'drawer-form', input: 'drawer-question' },
];
const WELCOME = "Hi, I'm Rearview AI. Ask me anything about your year: what drained you, what changed, what you might have missed. I answer from your own files, cite the records, and tell you plainly when the evidence is thin.";
const EMPTY_ANSWER = "I couldn't put an answer together for that. Try rephrasing, or ask about a specific month or topic.";
const TICK_MS = 28;
const MAX_TYPING_MS = 3200;

const $ = (id) => document.getElementById(id);
const avatar = () => el('span', { class: 'ai-avatar', 'aria-hidden': 'true' }, 'R');
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Split into word+space tokens so partial text keeps its spacing and paragraph breaks. */
const tokenize = (text) => String(text ?? '').match(/\S+\s*/g) ?? [];

/** A ready-to-paste draft with a Copy button; its sources stay on the reply. */
function draftCard(draft, announce) {
  const copy = el('button', { type: 'button', class: 'secondary draft-copy' }, 'Copy');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(draft);
      copy.textContent = 'Copied';
      announce('Draft copied to the clipboard.', 'success');
    } catch {
      announce('Could not copy automatically. Select the text and copy it instead.', 'error');
    }
  });
  return el('div', { class: 'draft-card' },
    el('div', { class: 'draft-head' }, el('span', {}, 'Draft · ready to paste'), copy),
    el('div', { class: 'draft-body' }, paragraphs(draft)));
}

const paragraphs = (text) => String(text).split(/\n{2,}/).filter((p) => p.trim()).map((p) => el('p', {}, p.trim()));

/**
 * @param {{
 *   state: {chat: any[], chatPending: boolean, sources: any[]},
 *   ask: (body: object) => Promise<any>,
 *   insights: () => any[],
 *   questions: () => string[],
 *   announce: (msg: string, kind?: any) => void,
 *   evidenceChips: (ids: string[]) => Node,
 * }} deps
 */
export function createChat({ state, ask, insights, questions, announce, evidenceChips }) {
  let typing = null; // { message, tokens, shown, timer }

  function bubble(m) {
    if (m.role === 'user') {
      return el('div', { class: 'msg-row user' }, el('div', { class: 'msg user' }, el('p', { class: 'msg-who' }, 'You'), el('p', {}, m.text)));
    }
    const isData = m.mode !== 'chat' && !m.welcome && !m.error;
    const isTyping = typing?.message === m;
    const text = String(m.text ?? '').trim() || EMPTY_ANSWER;
    return el('div', { class: 'msg-row assistant' }, avatar(),
      el('div', {
        class: `msg assistant${m.error ? ' error' : ''}${isTyping ? ' is-typing' : ''}`,
        title: isTyping ? 'Click to show the full answer' : null,
        onclick: isTyping ? finishTyping : null,
      },
      el('p', { class: 'msg-who' }, isData && m.confidence && !isTyping ? `Rearview AI · ${m.confidence} confidence` : 'Rearview AI'),
      el('div', { class: 'msg-body', dataset: isTyping ? { live: '' } : {} }, isTyping ? typedBody() : paragraphs(text)),
      !isTyping && m.draft ? draftCard(m.draft, announce) : null,
      !isTyping && isData && m.evidenceNote ? el('p', { class: `note${m.confidence === 'low' ? ' warn' : ''}` }, m.evidenceNote) : null,
      !isTyping && isData && m.evidence?.length ? el('div', { class: 'insight-evidence' }, el('span', { class: 'muted' }, 'Sources: '), evidenceChips(m.evidence)) : null));
  }

  function typedBody() {
    const partial = typing.tokens.slice(0, typing.shown).join('');
    const nodes = paragraphs(partial);
    const caret = el('span', { class: 'caret', 'aria-hidden': 'true' });
    if (nodes.length) nodes.at(-1).append(caret); else nodes.push(el('p', {}, caret));
    return nodes;
  }

  function render() {
    const messages = state.chat.length ? state.chat : [{ role: 'assistant', welcome: true, text: WELCOME }];
    const last = state.chat.filter((m) => m.role === 'assistant' && !m.error).at(-1);
    const chips = last?.followUps?.length && !typing ? last.followUps : questions();
    const busy = state.chatPending || Boolean(typing);
    for (const view of VIEWS) {
      const log = $(view.log);
      replaceChildren(log, messages.map(bubble),
        state.chatPending ? el('div', { class: 'msg-row assistant' }, avatar(),
          el('div', { class: 'msg assistant typing', role: 'status', 'aria-label': 'Rearview AI is thinking' }, el('span'), el('span'), el('span'))) : null);
      replaceChildren($(view.suggestions), chips.map((q) => el('button', {
        type: 'button', class: 'chip-toggle', disabled: busy, onclick: () => send(q),
      }, q)));
      log.scrollTop = log.scrollHeight;
    }
  }

  /** Update only the live bubble on each tick (cheap: no full re-render). */
  function tick() {
    if (!typing) return;
    const step = Math.max(1, Math.ceil(typing.tokens.length / (MAX_TYPING_MS / TICK_MS)));
    typing.shown = Math.min(typing.tokens.length, typing.shown + step);
    for (const live of document.querySelectorAll('[data-live]')) {
      replaceChildren(live, typedBody());
      const log = live.closest('.chat');
      if (log) log.scrollTop = log.scrollHeight;
    }
    if (typing.shown >= typing.tokens.length) finishTyping();
  }

  function finishTyping() {
    if (!typing) return;
    clearInterval(typing.timer);
    typing = null;
    setBusy(false);
    render();
  }

  function typeOut(message) {
    const tokens = tokenize(message.text);
    if (reducedMotion() || tokens.length < 3) { render(); setBusy(false); return; }
    typing = { message, tokens, shown: 0, timer: setInterval(tick, TICK_MS) };
    render();
  }

  function setBusy(busy) {
    for (const view of VIEWS) {
      const btn = $(view.form).querySelector('button[type=submit]');
      btn.disabled = busy;
      btn.setAttribute('aria-busy', String(busy));
    }
  }

  async function send(text) {
    const question = String(text ?? '').trim();
    if (!question || state.chatPending || typing) return;
    if (!state.sources.length) { announce('Add your files first (step 1), then chat with Rearview AI about them.', true); return; }
    const history = state.chat.filter((m) => !m.error).map(({ role, text: t }) => ({ role, text: t }));
    state.chat.push({ role: 'user', text: question });
    state.chatPending = true;
    for (const view of VIEWS) $(view.input).value = '';
    setBusy(true);
    render();
    let reply;
    try {
      const res = await ask({ insights: insights(), history, question });
      reply = { role: 'assistant', ...res, text: res.answer };
    } catch (err) {
      reply = { role: 'assistant', error: true, text: `Sorry, I couldn't answer that: ${err.message}` };
    }
    state.chatPending = false;
    state.chat.push(reply);
    if (reply.error) { setBusy(false); render(); } else typeOut(reply);
  }

  function reset() {
    finishTyping();
    state.chat = [];
    render();
  }

  function setDrawerOpen(open) {
    $('ai-drawer').hidden = !open;
    $('ai-launcher').setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('drawer-open', open);
    if (open) { render(); $('drawer-question').focus(); } else { $('ai-launcher').focus(); }
  }

  function updateLauncher() {
    $('ai-launcher').hidden = state.sources.length === 0;
    if (state.sources.length === 0 && !$('ai-drawer').hidden) setDrawerOpen(false);
  }

  function init() {
    for (const view of VIEWS) {
      $(view.form).addEventListener('submit', (e) => { e.preventDefault(); send($(view.input).value); });
      $(view.input).addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $(view.form).requestSubmit(); }
      });
    }
    $('chat-new').addEventListener('click', reset);
    $('drawer-new').addEventListener('click', reset);
    $('ai-launcher').addEventListener('click', () => setDrawerOpen($('ai-drawer').hidden));
    $('ai-close').addEventListener('click', () => setDrawerOpen(false));
    $('ai-drawer').addEventListener('keydown', (e) => { if (e.key === 'Escape') setDrawerOpen(false); });
    render();
  }

  return { init, render, reset, send, updateLauncher };
}
