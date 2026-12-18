// "This" and "here": what the user points at. A request like "click this", "delete this" or "what does this mean"
// names nothing; what it means is the thing under the mouse, or the text that's selected. The hands helper reads both
// (`under`: UI Automation's element at the mouse, and the focused element's selection), and they ride along with the
// request as two lines: with the operator's look (operator.mjs opContent) and in the assistant's live state.
// Only when the words point: a read on every request would put a button's name in front of a model that wasn't asked
// about it. Nothing is read from Engine's own windows or from the apps the helper never works in (the helper leaves
// those out), and a password field is named, never read.

const MAX_SELECTED = 600;
// "this" and "these" on their own or before a thing ("this button", "these files"); not the front window's own
// things ("this tab", "this video": the instant commands and the models already know those) and not a time.
const NOT_POINTED = '(?:window|tab|page|app|site|website|video|song|track|morning|afternoon|evening|week|weekend|month|year|time)\\b';
const POINTS = new RegExp(`\\b(?:this|these)\\b(?!\\s+${NOT_POINTED})|\\bhere\\b|\\b(?:selected|selection|highlighted)\\b|\\b(?:under|at|where)\\s+(?:my|the)\\s+(?:mouse|cursor|pointer)\\b|\\bi(?:'m| am)\\s+(?:pointing|hovering)\\b`, 'i');

// A request that points is a short one; in a long message (dictated notes, pasted text) "this" is just a word.
const MAX_POINTING_CHARS = 160;
/** Do the words point at something instead of naming it? */
export const pointsAt = (words) => { const t = String(words ?? ''); return t.length <= MAX_POINTING_CHARS && POINTS.test(t); };

const oneLine = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

/**
 * The helper's `under` answer ({ ok, control: { role, label }, app, selected }) as lines for a model, '' when there
 * is nothing to say (nothing nameable under the mouse and nothing selected, or the read failed). user: their name.
 * bullet: '- ' in the assistant's live state.
 */
export function pointedText(r, { user = 'the user', bullet = '' } = {}) {
  if (!r?.ok) return '';
  const lines = [];
  const label = oneLine(r.control?.label).slice(0, 120);
  if (label) {
    const role = oneLine(r.control.role) || 'element', app = oneLine(r.app).slice(0, 40);
    lines.push(`${bullet}Under ${user}'s mouse${bullet ? ' right now (what "this" or "here" means when they name nothing else)' : ''}: ${role} "${label.replace(/"/g, "'")}"${app ? ` in ${app}` : ''}`);
  }
  const sel = String(r.selected ?? '').replace(/[ \t]+/g, ' ').trim();
  if (sel) lines.push(`${bullet}${bullet ? `Text ${user} has selected` : 'Selected text'}: "${(sel.length > MAX_SELECTED ? `${sel.slice(0, MAX_SELECTED).trimEnd()}…` : sel).replace(/"/g, "'")}"`);
  return lines.join('\n');
}
