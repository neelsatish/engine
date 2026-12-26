// The words around a command that aren't part of it, taken off before anything decides what was asked. Neel's own
// transcripts (Dec 2026) are full of them: "Uh can you open Discord", "I want you to close the tab", "Alright, uh back
// to Opera, please", "Try opening YouTube now". Each missed the instant commands (or every fast path) because of them.

const GREET = String.raw`(?:hi|hey|hello|yo)(?:\s+(?:engine|there))?`;
const LEAD = new RegExp(String.raw`^(?:` + [
  String.raw`(?:uh+|um+|er+|erm|hmm+|mm+|oh|ah|please|engine|okay|ok|so|now|and|also|then|just|alright|yeah|yep|yes|well|actually|sorry)(?:[,.!\s]+)`,
  // "right" and "no" only with a comma: "right click that" and "no numbers" are commands.
  String.raw`(?:right|next|no+|nope|nah|like|listen|cool|nice|great|thanks|thank you)[,.!]+\s*`,
  String.raw`${GREET}[,.!\s]+`,
  String.raw`(?:can|could|would|will)\s+(?:you|we)\s+(?!see\b|hear\b|tell\b|explain\b)`,
  String.raw`(?:i\s+(?:want|need)\s+you\s+to|i(?:'d|\s+would)\s+like\s+you\s+to|i\s+(?:want|need)\s+to|you\s+(?:can|could|should|have\s+to|need\s+to)|let's|let\s+us|go\s+ahead\s+and|while\s+you(?:'re|\s+are)\s+(?:at\s+it|doing\s+(?:that|it)),?|try\s+(?:to|and))\s+`,
].join('|') + ')', 'i');
const TAIL = /(?:[,\s]+(?:please|right now|now|real quick|really quick|quickly|for me|thanks|thank you)|,\s*(?:bro|dude|man|engine|okay|ok))$/i;
const GERUND = { opening: 'open', clicking: 'click', pressing: 'press', playing: 'play', pausing: 'pause', switching: 'switch', closing: 'close', searching: 'search', scrolling: 'scroll', typing: 'type', going: 'go' };

/** The words from the first that says what to do: fillers, greetings, the name and "I want you to" taken off. */
export function stripLead(text) {
  let t = String(text ?? '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 12; i++) {
    const next = t.replace(LEAD, '').trimStart();
    if (next === t || !next) break;
    t = next;
  }
  return t.replace(/^try\s+([a-z]+ing)\b/i, (all, g) => GERUND[g.toLowerCase()] ?? all);
}

/** Without the politeness and hurry at the end ("…please", "…for me real quick"). */
export function stripTail(text) {
  let t = String(text ?? '').trim();
  for (let i = 0; i < 6; i++) {
    const next = t.replace(/[.!?…]+$/, '').replace(TAIL, '').trim();
    if (next === t || !next) break;
    t = next;
  }
  return t;
}
