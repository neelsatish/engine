// Names that were heard wrong. The recogniser writes what a name sounds like in ordinary words ("Discard" for
// Discord, "Cloud" for Claude, "you tube", "chat GBT", "Arav" for Aarav), and until now only "Engine" itself was
// put right (voicecmd.mjs fixName). Here a name that matches nothing is compared by sound with the names that are
// really there: the open windows and tabs, the installed apps, the words on the screen.
//
// It is only ever asked after the words as written matched nothing, only about names (never a whole sentence:
// "discard the draft" must stay as it is), and it answers only when one name is clearly the one: the same
// consonants in the same order with close vowels, or one consonant off in a long name. Anything less sure is null,
// and what was asked goes on as it would have before.

const STOP = new Set(['the', 'my', 'a', 'an', 'window', 'app', 'tab', 'one', 'button', 'link']);
const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);

/** A word as it sounds, roughly: { norm } with its vowels (spelling habits evened out), { key } its consonants only. */
export function soundForm(word) {
  let s = String(word ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
  if (!s) return { norm: '', key: '' };
  s = s.replace(/^kn/, 'n').replace(/^wr/, 'r').replace(/^gh/, 'g').replace(/^ps/, 's')
    .replace(/tch/g, 'C').replace(/sch/g, 'sk').replace(/chr/g, 'kr').replace(/ch/g, 'C').replace(/sh/g, 'S').replace(/th/g, 'T')
    .replace(/ph/g, 'f').replace(/gh/g, '').replace(/ck/g, 'k').replace(/wh/g, 'w').replace(/qu/g, 'kw').replace(/q/g, 'k')
    .replace(/x/g, 'ks').replace(/dg(?=[eiy])/g, 'j').replace(/g(?=[eiy])/g, 'j').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/z/g, 's')
    .replace(/(?!^)y/g, 'i').replace(/(?!^)h/g, '')
    .replace(/ee|ea|ei|ie/g, 'i').replace(/oo/g, 'u');
  if (s.length > 3 && s.endsWith('e') && !VOWELS.has(s.at(-2))) s = s.slice(0, -1); // a silent e at the end
  s = s.replace(/(.)\1+/g, '$1');
  // The consonants alone. Pairs the recogniser swaps freely (b/p, d/t, g/k, v/f) count as the same sound, and a w
  // between vowels is part of the vowel ("clawed").
  const pair = { b: 'p', d: 't', g: 'k', v: 'f' };
  let key = VOWELS.has(s[0]) ? 'a' : (pair[s[0]] ?? s[0]);
  for (const ch of s.slice(1)) if (!VOWELS.has(ch) && ch !== 'w') key += pair[ch] ?? ch;
  return { norm: s, key: key.replace(/(.)\1+/g, '$1') };
}

function distance(a, b) {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row.push(Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = row;
  }
  return prev[b.length];
}

/** How alike two words sound: 0 (not alike) or 0.6 to 1. */
export function soundsLike(a, b) {
  const A = typeof a === 'string' ? soundForm(a) : a, B = typeof b === 'string' ? soundForm(b) : b;
  if (A.norm.length < 3 || B.norm.length < 3) return 0;
  if (A.norm === B.norm) return 1;
  if (A.norm.length < 4 || B.norm.length < 4 || A.key[0] !== B.key[0]) return 0;
  const sim = 1 - distance(A.norm, B.norm) / Math.max(A.norm.length, B.norm.length);
  const off = distance(A.key, B.key);
  if (off === 0) return sim >= 0.6 ? sim : 0;
  // One consonant off: only in a long name, and only when the rest is close.
  if (off === 1 && Math.max(A.key.length, B.key.length) >= 5 && sim >= 0.75) return sim - 0.05;
  return 0;
}

const tokens = (text) => [...String(text ?? '').matchAll(/[\p{L}\p{N}]+/gu)].slice(0, 24).map((m) => ({ text: m[0], at: m.index, end: m.index + m[0].length }));

/** What's said, without the little words around a name ("the Discard window" is "Discard"). */
export const nameWords = (said) => tokens(said).map((t) => t.text.toLowerCase()).filter((w) => !STOP.has(w));

/**
 * How well one name on offer matches what was said by sound: { score, as } (as: the part of the name that matched,
 * as it's written there), or null. Said as one word against each word and each pair of neighbouring words of the
 * name ("you tube" is YouTube, "VS code" is "vscode"), and word by word (every word said must be in the name, by
 * spelling or by sound).
 */
export function soundMatch(said, name) {
  return matchWords(nameWords(said), name, soundForm);
}

function matchWords(want, name, form) {
  if (!want.length || want.length > 4) return null;
  const text = String(name ?? ''), toks = tokens(text);
  if (!toks.length) return null;
  const forms = toks.map((t) => form(t.text));
  let best = null;
  const take = (score, from, to) => { if (score > 0 && (!best || score > best.score)) best = { score, as: text.slice(toks[from].at, toks[to].end) }; };
  const joined = form(want.join(''));
  for (let i = 0; i < toks.length; i++) {
    take(soundsLike(joined, forms[i]), i, i);
    if (i + 1 < toks.length) take(soundsLike(joined, form(toks[i].text + toks[i + 1].text)), i, i + 1);
  }
  if (want.length >= 2) {
    let sum = 0, first = Infinity, last = -1, all = true;
    for (const w of want) {
      const f = form(w);
      let top = 0, at = -1;
      for (let i = 0; i < toks.length; i++) {
        const s = toks[i].text.toLowerCase() === w ? 1 : soundsLike(f, forms[i]);
        if (s > top) { top = s; at = i; }
      }
      if (!top) { all = false; break; }
      sum += top; first = Math.min(first, at); last = Math.max(last, at);
    }
    if (all) take(sum / want.length, first, last);
  }
  return best;
}

/**
 * The one item whose name sounds like what was said: { item, as, score }, or null when none does or two different
 * names do equally (never a guess between them). Items earlier in the list win between the same name twice (two
 * Discord windows: the one nearer the front). name: how an item's name is read.
 */
export function soundPick(said, items, name = (x) => x) {
  const want = nameWords(said), found = [];
  // Browser names and title fragments repeat across tabs. Keep forms only for this lookup.
  const forms = new Map();
  const form = (word) => {
    if (!forms.has(word)) forms.set(word, soundForm(word));
    return forms.get(word);
  };
  for (const item of items ?? []) {
    const m = matchWords(want, name(item), form);
    if (m) found.push({ item, ...m });
  }
  if (!found.length) return null;
  const best = found.reduce((a, b) => (b.score > a.score + 1e-9 ? b : a));
  const rival = found.some((m) => m !== best && m.score >= best.score - 0.05 && m.as.toLowerCase() !== best.as.toLowerCase());
  return rival ? null : best;
}

// App names people say that may not have a shortcut to read (Store apps), for "open <name>".
export const COMMON_APPS = ['Discord', 'Spotify', 'Steam', 'Roblox', 'Roblox Studio', 'Blender', 'Notepad', 'Chrome', 'Firefox', 'Opera', 'Edge', 'Brave', 'Word', 'Excel',
  'PowerPoint', 'Outlook', 'OneNote', 'Teams', 'Slack', 'Zoom', 'OBS', 'VLC', 'Photoshop', 'Premiere', 'Figma', 'Notion', 'Obsidian', 'Telegram', 'WhatsApp', 'Minecraft',
  'Fortnite', 'Valorant', 'Calculator', 'Paint', 'File Explorer', 'Settings', 'Task Manager', 'Visual Studio Code', 'Cursor', 'Claude', 'ChatGPT', 'Canva', 'CapCut',
  'YouTube', 'Gmail', 'Google', 'Reddit', 'Twitter', 'Twitch', 'GitHub', 'Wikipedia', 'Amazon', 'Netflix', 'Gemini', 'TikTok', 'LinkedIn', 'Facebook', 'Pinterest'];
