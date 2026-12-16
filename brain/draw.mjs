// The draw tool's pieces: the beats-and-marks schema (checked before anything draws), where each mark goes on the
// real screen, the parts already drawn (p1, p2 …) so follow-ups can edit them, photos and favicons for cards, and
// the layering of flow diagrams. No model-written code ever runs: the overlay only draws these structures.
import { z } from 'zod';
import { checkUrl } from './safety.mjs';

export const LIMITS = { beats: 12, marks: 40, points: 200, photoBytes: 800_000, iconBytes: 64_000,
  nodes: 16, links: 24, columns: 6, rows: 12, bars: 12, labels: 8, vertices: 16, questions: 6, cardsShown: 4 };
export const TONES = ['accent', 'teal', 'amber', 'coral', 'lilac', 'sky', 'lime', 'red', 'white'];
// Marks on the real screen (they need a place on it), actions in apps, and cards drawn on calm space.
export const SCREEN = ['point', 'target', 'hover', 'ring', 'frame', 'underline', 'strike', 'check', 'cross', 'connect', 'trace', 'num', 'label', 'write', 'scroll', 'spotlight', 'highlight', 'line', 'curve', 'arrow', 'circle', 'rect'];
export const ACTIONS = ['emote', 'sfx', 'type', 'copy', 'open', 'handoff', 'button'];
export const CARDS = ['card', 'note', 'list', 'mindmap', 'clip', 'sources', 'photo', 'graph', 'legend', 'timeline', 'flow', 'table', 'bars', 'geometry', 'quiz', 'ticket', 'medal'];
export const KINDS = [...SCREEN, ...ACTIONS, ...CARDS];
// Drawn from a list of points (screenshot pixels) instead of one place.
const PATHS = new Set(['trace', 'line', 'curve', 'arrow']);
const EMOTES = ['hype', 'wave', 'upset', 'remind', 'motivate'];
const SOUNDS = ['pop', 'tick', 'blip', 'whoosh', 'scan', 'done', 'page', 'hype', 'focus', 'expand'];
const NODE_SHAPES = ['box', 'round', 'diamond'];

const num = z.number();
const pair = z.array(num).length(2);
const triple = z.array(num).length(3);
const Target = z.object({
  text: z.string().min(1).max(80).optional(), every: z.boolean().optional(), within: z.object({ x: num, y: num, w: num, h: num }).optional(),
  id: z.number().int().optional(),
  x: num.optional(), y: num.optional(), w: num.optional(), h: num.optional(),
});
const Mark = z.object({
  kind: z.enum(KINDS),
  at: Target.optional(), to: Target.optional(), tie: Target.optional(),
  label: z.string().min(1).max(40).optional(), text: z.string().min(1).max(600).optional(),
  r: num.optional(), n: z.number().int().optional(), dir: z.enum(['up', 'down', 'right']).optional(), tone: z.enum(TONES).optional(),
  size: num.optional(), points: z.array(pair).max(LIMITS.points).optional(),
  card_size: z.enum(['small', 'normal', 'large', 'full']).optional(),
  name: z.string().max(20).optional(), url: z.string().max(2000).optional(), query: z.string().min(1).max(100).optional(),
  title: z.string().min(1).max(60).optional(), heading: z.string().min(1).max(80).optional(),
  items: z.array(z.string().min(1).max(120)).max(12).optional(),
  branches: z.array(z.object({ text: z.string().min(1).max(60), items: z.array(z.string().min(1).max(60)).max(6).optional(), tone: z.enum(TONES).optional() })).max(8).optional(),
  sources: z.array(z.object({ name: z.string().min(1).max(40), url: z.string().max(2000) })).max(8).optional(),
  x_range: pair.optional(), y_range: pair.optional(),
  plots: z.array(z.object({ points: z.array(pair).min(2).max(LIMITS.points), tone: z.enum(TONES).optional(), label: z.string().max(30).optional() })).max(4).optional(),
  dots: z.array(z.object({ x: num, y: num, label: z.string().max(30).optional() })).max(12).optional(),
  keys: z.array(z.object({ tone: z.enum(TONES), text: z.string().min(1).max(40) })).max(8).optional(),
  events: z.array(z.object({ when: z.string().min(1).max(16), text: z.string().min(1).max(60) })).max(10).optional(),
  nodes: z.array(z.object({ id: z.string().min(1).max(16), text: z.string().min(1).max(60), shape: z.enum(NODE_SHAPES).optional(), tone: z.enum(TONES).optional() })).max(LIMITS.nodes).optional(),
  links: z.array(z.object({ from: z.string().min(1).max(16), to: z.string().min(1).max(16), label: z.string().max(30).optional(), flow: z.boolean().optional() })).max(LIMITS.links).optional(),
  flow: z.boolean().optional(), animate: z.boolean().optional(),
  columns: z.array(z.string().max(30)).max(LIMITS.columns).optional(),
  rows: z.array(z.array(z.string().max(80)).max(LIMITS.columns)).max(LIMITS.rows).optional(),
  bars: z.array(z.object({ label: z.string().min(1).max(30), value: num, tone: z.enum(TONES).optional() })).max(LIMITS.bars).optional(),
  unit: z.string().max(12).optional(),
  labels: z.array(z.object({ text: z.string().min(1).max(30), x: num, y: num })).max(LIMITS.labels).optional(),
  vertices: z.array(z.object({ id: z.string().min(1).max(8), x: num, y: num })).max(LIMITS.vertices).optional(),
  lines: z.array(z.object({ from: z.string().min(1).max(8), to: z.string().min(1).max(8), label: z.string().max(20).optional(), dash: z.boolean().optional(), tone: z.enum(TONES).optional() })).max(24).optional(),
  angles: z.array(z.object({ at: z.string().min(1).max(8), from: z.string().min(1).max(8), to: z.string().min(1).max(8), label: z.string().max(12).optional() })).max(8).optional(),
  circles: z.array(z.object({ at: z.string().min(1).max(8), r: num, label: z.string().max(20).optional(), tone: z.enum(TONES).optional() })).max(4).optional(),
  questions: z.array(z.object({ text: z.string().min(1).max(160), options: z.array(z.string().min(1).max(80)).min(2).max(4), answer: z.string().min(1).max(80), explain: z.string().max(200).optional() })).max(LIMITS.questions).optional(),
  action: z.object({ do: z.enum(['ask', 'open', 'copy']), value: z.string().min(1).max(600) }).optional(),
  task: z.string().max(120).optional(),
});
// Some models (Gemini Flash-Lite, #81) put a lone mark's fields on its beat or on the call itself instead of in marks,
// a button's text as label, a card's heading as title: moved where they go before the schema sees them.
const BEAT_KEYS = new Set(['say', 'marks', 'wait']), CALL_KEYS = new Set(['target', 'beats', 'edit', 'deep', 'keep']);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const loose = (o, keep) => Object.fromEntries(Object.entries(o).filter(([k]) => !keep.has(k)));
function tidyMark(m) {
  if (!isObj(m)) return m;
  if (m.kind === 'button' && !m.text && typeof m.label === 'string') return { ...m, text: m.label };
  if (m.kind === 'card' && !m.text && !m.heading && typeof m.title === 'string') return { ...m, heading: m.title };
  return m;
}
function tidyBeat(b) {
  if (!isObj(b)) return b;
  const extra = loose(b, BEAT_KEYS);
  let marks = b.marks ?? [];
  if (Object.keys(extra).length && Array.isArray(marks)) {
    if (!marks.length && extra.kind) marks = [extra];
    else if (marks.length === 1 && isObj(marks[0]) && (!extra.kind || extra.kind === marks[0].kind)) marks = [{ ...extra, ...marks[0] }];
  }
  // No line to say (#117): it draws without a caption instead of the whole drawing failing.
  return { ...b, say: typeof b.say === 'string' ? b.say : '', marks: Array.isArray(marks) ? marks.map(tidyMark) : marks };
}
export function tidyDraw(a) {
  if (!isObj(a) || !Array.isArray(a.beats)) return a;
  const extra = loose(a, CALL_KEYS);
  let beats = Object.keys(extra).length && a.beats.length === 1 && isObj(a.beats[0]) ? [{ ...extra, ...a.beats[0] }] : a.beats;
  // The line on the call instead of its first beat.
  if (typeof a.say === 'string' && isObj(beats[0]) && typeof beats[0].say !== 'string') beats = [{ ...beats[0], say: a.say }, ...beats.slice(1)];
  return { ...a, beats: beats.map(tidyBeat) };
}
const Beat = z.object({ say: z.string().max(240), marks: z.array(Mark).max(LIMITS.marks), wait: z.enum(['click', 'hover']).optional() });
const Edit = z.object({ do: z.enum(['recolor', 'move', 'erase', 'clear']), part: z.string().max(8).optional(), tone: z.enum(TONES).optional(), dx: num.optional(), dy: num.optional() });
export const DrawArgs = z.preprocess(tidyDraw, z.object({
  target: z.string().optional(),
  beats: z.array(Beat).max(LIMITS.beats).optional(),
  edit: z.array(Edit).max(20).optional(),
  deep: z.boolean().optional(),
  keep: z.boolean().optional(),
}));

const hasAt = (t) => !!t && (t.text != null || t.id != null || (t.x != null && t.y != null));
/** Everything wrong with a draw call that the schema can't say, as lines for the model; [] when it's fine. */
export function checkDraw(args) {
  const out = [], beats = args.beats ?? [], edits = args.edit ?? [];
  if (!beats.length && !edits.length) out.push('Give beats to draw, or edit to change what is drawn.');
  beats.forEach((b, i) => {
    if (!b.say.trim() && !b.marks.length) out.push(`beat ${i + 1}: needs say or marks.`);
    b.marks.forEach((m, j) => {
      const where = `beat ${i + 1} mark ${j + 1} (${m.kind})`, need = (ok, what) => { if (!ok) out.push(`${where}: needs ${what}.`); };
      if (PATHS.has(m.kind)) need(m.points?.length >= 2 || hasAt(m.at), 'points ([x, y] screenshot pixels, at least 2) or at');
      else if (m.kind === 'connect') { need(hasAt(m.at), 'at'); need(hasAt(m.to), 'to'); }
      else if (SCREEN.includes(m.kind)) need(hasAt(m.at), 'at (text, id, or x and y)');
      if (m.kind === 'label' || m.kind === 'write') need(m.text || m.label, 'text');
      if (m.kind === 'emote') need(EMOTES.includes(m.name), `name, one of ${EMOTES.join(', ')}`);
      if (m.kind === 'sfx') need(SOUNDS.includes(m.name), `name, one of ${SOUNDS.join(', ')}`);
      if (m.kind === 'type') { need(hasAt(m.at), 'at (the field)'); need(m.text, 'text'); }
      if (m.kind === 'copy') need(m.text, 'text');
      if (m.kind === 'open') need(m.url, 'url');
      if (m.kind === 'button') { need(m.text && m.text.length <= 40, 'text (under 40 characters)'); need(m.action, 'action ({do: ask|open|copy, value})'); }
      if (m.kind === 'card') need(m.text || m.heading, 'text or heading');
      if (m.kind === 'note') need(m.text, 'text');
      if (m.kind === 'list') need(m.items?.length, 'items');
      if (m.kind === 'clip') need(m.title && m.text, 'title and text');
      if (m.kind === 'sources') need(m.sources?.length, 'sources');
      if (m.kind === 'photo') need(m.query || m.url, 'query (a thing with a Wikipedia page) or url');
      if (m.kind === 'scroll' && m.dir === 'right') out.push(`${where}: dir for scroll is up or down.`);
      // The kinds with a structure of their own: each says what is wrong in words the model can fix.
      const more = CHECKS[m.kind] ?? (m.kind === 'photo' && m.labels ? CHECKS.labels : null);
      if (more) out.push(...more(m).map((s) => `${where}: ${s}`));
      if (m.kind === 'graph') need(m.plots?.length || m.dots?.length, 'plots or dots');
      if (m.kind === 'mindmap') need(m.branches?.length >= 2, 'branches (at least 2, each {text, items})');
      if (m.kind === 'legend') need(m.keys?.length, 'keys');
      if (m.kind === 'timeline') need(m.events?.length >= 2, 'events (at least 2)');
      if (m.kind === 'ticket') need(m.title, 'title');
      if (m.kind === 'medal') need(m.text, 'text');
    });
    if (b.wait && !b.marks.some((m) => SCREEN.includes(m.kind) && hasAt(m.at))) out.push(`beat ${i + 1}: wait needs a mark on the thing to ${b.wait} (a target or hover with at).`);
  });
  edits.forEach((e, i) => {
    if (e.do !== 'clear' && !e.part) out.push(`edit ${i + 1} (${e.do}): needs part (an id like p3).`);
    if (e.do === 'recolor' && !e.tone) out.push(`edit ${i + 1}: recolor needs tone.`);
    if (e.do === 'move' && e.dx == null && e.dy == null) out.push(`edit ${i + 1}: move needs dx or dy (screen points).`);
  });
  return out;
}

const quoted = (list) => list.map((s) => `"${s}"`).join(', ');
// Ids that must be there and be different: nodes of a flow, vertices of a figure.
function idProblems(list, what) {
  const seen = new Set(), out = [];
  for (const n of list) { if (seen.has(n.id)) out.push(`two ${what} share the id "${n.id}"; give each its own.`); seen.add(n.id); }
  return out;
}
const CHECKS = {
  flow: (m) => checkFlow(m),
  table(m) {
    const cols = m.columns?.length ?? 0, out = [];
    if (cols < 2) out.push('needs columns (2 to 6 headings).');
    if (!m.rows?.length) out.push('needs rows (each a list of cells, one per column).');
    if (cols >= 2) (m.rows ?? []).forEach((r, k) => { if (r.length !== cols) out.push(`row ${k + 1} has ${r.length} cell${r.length === 1 ? '' : 's'} but there are ${cols} columns; give every row one cell per column ("" for an empty one).`); });
    return out;
  },
  bars(m) {
    if (!(m.bars?.length >= 2)) return ['needs bars (at least 2, each {label, value}).'];
    const out = [];
    m.bars.forEach((b, k) => { if (!Number.isFinite(b.value) || b.value < 0) out.push(`bar ${k + 1} ("${b.label}"): value must be 0 or more (for values below zero use graph).`); });
    if (!out.length && !m.bars.some((b) => b.value > 0)) out.push('every value is 0; at least one bar needs a value above 0.');
    return out;
  },
  labels(m) {
    const out = [];
    m.labels.forEach((l, k) => { if (!(l.x >= 0 && l.x <= 1 && l.y >= 0 && l.y <= 1)) out.push(`label ${k + 1} ("${l.text}"): x and y are fractions of the picture from its top left (0 to 1), not pixels.`); });
    return out;
  },
  geometry(m) {
    const vs = m.vertices ?? [], ids = new Set(vs.map((v) => v.id));
    if (vs.length < 2) return ['needs vertices (at least 2, each {id, x, y} in your own units, y up).'];
    const out = idProblems(vs, 'vertices'), known = (id, who) => { if (!ids.has(id)) out.push(`${who}: no vertex has the id "${id}" (vertices: ${quoted([...ids])}).`); };
    if (!m.lines?.length && !m.circles?.length) out.push('needs lines ({from, to}) or circles ({at, r}) between its vertices.');
    (m.lines ?? []).forEach((l, k) => { known(l.from, `line ${k + 1}`); known(l.to, `line ${k + 1}`); if (l.from === l.to) out.push(`line ${k + 1} goes from "${l.from}" to itself.`); });
    (m.angles ?? []).forEach((a, k) => { for (const id of [a.at, a.from, a.to]) known(id, `angle ${k + 1}`); if (a.at === a.from || a.at === a.to || a.from === a.to) out.push(`angle ${k + 1}: at (its corner), from and to (a point on each arm) must be three different vertices.`); });
    (m.circles ?? []).forEach((c, k) => { known(c.at, `circle ${k + 1}`); if (!(c.r > 0)) out.push(`circle ${k + 1}: r must be above 0 (in the same units as the vertices).`); });
    if (vs.every((v) => v.x === vs[0].x && v.y === vs[0].y)) out.push('every vertex is at the same place.');
    return out;
  },
  quiz(m) {
    if (!m.questions?.length) return ['needs questions (each {text, options, answer, explain}).'];
    const out = [];
    m.questions.forEach((q, k) => {
      const opts = q.options.map(sameText);
      if (new Set(opts).size !== opts.length) out.push(`question ${k + 1}: two options are the same.`);
      if (!opts.includes(sameText(q.answer))) out.push(`question ${k + 1}: answer must be one of its options, word for word (options: ${quoted(q.options)}).`);
    });
    return out;
  },
};
const sameText = (s) => String(s).trim().replace(/\s+/g, ' ').toLowerCase();

// ---------------------------------------------------------------- where marks go
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** A thing's corner radius from its box and accessibility role: round for small square things and checkboxes, a pill
 *  for thin things and words, a gently rounded box for fields, lists and anything bigger. r: given by the model. */
export function shapeRadius(w, h, role = '', r) {
  if (r != null && Number.isFinite(r)) return Math.max(0, r);
  const short = Math.min(w, h), long = Math.max(w, h), ro = String(role).toLowerCase();
  if (/check|radio|switch|toggle/.test(ro) && long <= 40) return short / 2;
  if (/field|text ?area|combo|search|table|list|group|image|web|scroll|window|area|cell|row|outline/.test(ro)) return clamp(short * 0.12, 4, 12);
  if (short <= 56) return short / 2;
  if (long <= 120 && long < short * 1.4) return short / 2;
  return clamp(short * 0.12, 8, 18);
}

/** The same words on screen: case, spaces at the ends, and "…" (one character) against "..." don't count. */
export const sameWords = (a, b) => String(a ?? '').trim().toLowerCase().replace(/\u2026/g, '...') === String(b ?? '').trim().toLowerCase().replace(/\u2026/g, '...');
/** Lines read off the screen that are one of `qs` whole (bar a list number like "1." or "-"), not words inside one. */
export const wholeLines = (hits, qs) => (hits ?? []).filter((h) => qs.some((q) => sameWords(String(h.text ?? '').trim().replace(/^(\d+[.)]|[-•*])\s+/, ''), q)));
/** The text match to mark: a whole label or heading (exact or word), not words buried in a paragraph. */
export function pickTextMatch(matches, find) {
  const q = String(find).trim();
  return (matches ?? []).find((m) => m.match !== 'partial' && m.text.trim().length <= Math.max(40, q.length * 3)) ?? null;
}

/** Big enough to be a window or a pane of one. The fit to drawn content is for icons, words and buttons: on a box
 *  this size it joined the neighbouring windows in, so frames came out several windows wide. */
export const windowSized = ([, , w, h]) => w >= 200 && h >= 150;
/** The open window a box was drawn round: every edge within 6% of that window's side (16 to 48 points). The closest
 *  when several fit, the frontmost on a tie; null when none does. windows: [x, y, w, h] each, front to back. */
export function fitWindow(rect, windows) {
  const [x, y, w, h] = rect;
  let best = null, bestOff = Infinity;
  for (const b of windows ?? []) {
    if (!Array.isArray(b) || !(b[2] > 0 && b[3] > 0)) continue;
    const tx = clamp(b[2] * 0.06, 16, 48), ty = clamp(b[3] * 0.06, 16, 48);
    const l = Math.abs(x - b[0]), r = Math.abs(x + w - b[0] - b[2]), t = Math.abs(y - b[1]), u = Math.abs(y + h - b[1] - b[3]);
    if (l > tx || r > tx || t > ty || u > ty) continue;
    if (l + r + t + u < bestOff) { bestOff = l + r + t + u; best = b; }
  }
  return best ? [...best] : null;
}

/** One place → { rect: [x, y, w, h] in global screen points, r, role, name }. look: { text(find), id(n), pixel(x, y), refine?(rect), snap?(rect), windows?() }. */
export async function resolveTarget(t, look, r) {
  let rect, role = '', name = '', live;
  if (t.text != null) {
    const m = await look.text(t.text);
    rect = m.bounds; role = m.role ?? 'text'; name = m.text;
  } else if (t.id != null) {
    const c = await look.id(t.id);
    rect = c.bounds; role = c.role ?? ''; name = c.label || c.role || '';
    live = c.id;
  } else if (t.x != null && t.y != null) {
    // x, y is the thing's centre, with or without w, h: models give centres either way, and read as a top-left
    // corner every loop sat half its size too low and to the right.
    if (t.w != null && t.h != null && t.w > 0 && t.h > 0) {
      const a = await look.pixel(t.x - t.w / 2, t.y - t.h / 2), b = await look.pixel(t.x + t.w / 2, t.y + t.h / 2);
      rect = [a[0], a[1], b[0] - a[0], b[1] - a[1]];
      // Round a window: that window's own edges, or the box as given when no window is there.
      if (windowSized(rect)) rect = fitWindow(rect, await look.windows?.()) ?? rect;
      // Fitted to what's really drawn there (an icon, a shape, a word, a letter); else the button or field it's a few
      // pixels off. Models' pixel guesses are often a letter or a few points out.
      else rect = (await look.refine?.(rect)) ?? (await look.snap?.(rect)) ?? rect;
    } else { const a = await look.pixel(t.x, t.y), g = [a[0] - 14, a[1] - 14, 28, 28]; rect = (await look.refine?.(g)) ?? g; }
  } else throw new Error('Give a place: text shown on screen, an id from read_window, or x and y from a screenshot.');
  rect = rect.map((v) => Math.round(v));
  return { rect, r: shapeRadius(rect[2], rect[3], role, r), role, name, ...(live != null ? { live } : {}) };
}

/** The beats with every place resolved to the screen. Paths (trace, line…) map each screenshot pixel. Cards and actions
 *  keep their content; ties and fields are resolved too. Throws the first problem, naming the mark. */
export async function resolveTargets(beats, look) {
  const out = [];
  for (const [i, b] of beats.entries()) {
    // A beat's marks are found together, so the helper fits their boxes in one go; their order stays.
    const found = await Promise.all(b.marks.map(async (m, j) => {
      const where = `beat ${i + 1} mark ${j + 1} (${m.kind})`;
      try {
        // Every place some text appears (each letter s, each mention of a word): one mark per place, in reading order.
        // within alone picks the one in that area (the text appears more than once).
        if ((m.at?.every || m.at?.within) && m.at.text != null && look.textAll) {
          let hits = await look.textAll(m.at.text);
          // within: only the ones in that part of the screenshot (x, y its centre, w, h its size).
          if (m.at.within) {
            const { x, y, w, h } = m.at.within, a = await look.pixel(x - w / 2, y - h / 2), z2 = await look.pixel(x + w / 2, y + h / 2);
            hits = hits.filter(({ bounds: [bx, by, bw, bh] }) => bx + bw / 2 >= a[0] && bx + bw / 2 <= z2[0] && by + bh / 2 >= a[1] && by + bh / 2 <= z2[1]);
          }
          if (!hits.length) throw new Error(`"${m.at.text}" isn't on screen${m.at.within ? ' in that area' : ''}.`);
          return hits.slice(0, m.at.every ? LIMITS.marks : 1).map((h) => ({ ...m, from: j, at: { rect: h.bounds.map((v) => Math.round(v)), r: shapeRadius(h.bounds[2], h.bounds[3], 'text', m.r), role: 'text', name: String(m.at.text) } }));
        }
        // from: which of the beat's marks it was made from (every can turn one into several).
        const o = { ...m, from: j };
        if (m.at && hasAt(m.at)) o.at = await resolveTarget(m.at, look, m.r);
        if (m.to && hasAt(m.to)) o.to = await resolveTarget(m.to, look);
        if (m.tie && hasAt(m.tie)) o.tie = await resolveTarget(m.tie, look);
        if (PATHS.has(m.kind) && m.points?.length >= 2) o.points = await Promise.all(m.points.map(([x, y]) => look.pixel(x, y)));
        // Some arrive already worked out: the overlay only lays them out.
        if (m.kind === 'flow') o.lay = flowLayers(m.nodes, m.links);
        if (m.kind === 'quiz') o.questions = m.questions.map((q) => ({ ...q, right: q.options.map(sameText).indexOf(sameText(q.answer)) }));
        return [o];
      } catch (e) { throw new Error(`${where}: ${e?.message ?? e}`); }
    }));
    out.push({ say: b.say, wait: b.wait ?? null, marks: found.flat().slice(0, LIMITS.marks) });
  }
  return out;
}

// ---------------------------------------------------------------- parts drawn so far
const quote = (s) => `“${String(s).replace(/\s+/g, ' ').slice(0, 40)}”`;
/** What a mark is, in a few words, for the tool result: ring “Export”, card “Compound interest”. */
export function partDesc(m) {
  const words = m.label ?? m.title ?? m.heading ?? m.at?.name ?? m.text ?? m.query ?? m.nodes?.[0]?.text ?? m.columns?.join(', ')
    ?? m.bars?.[0]?.label ?? m.questions?.[0]?.text ?? m.vertices?.map((v) => v.id).join('') ?? '';
  return `${m.kind}${words ? ` ${quote(words)}` : ''}`;
}
/** How a quiz answered on screen went, for the model: the score and what was missed. m: the quiz mark as it was
 *  sent to the overlay (each question with `right`); picks: the option chosen for each question, by its place. */
export function quizNote(m, picks) {
  const qs = m?.questions ?? [], cut = (t) => `“${String(t).replace(/\s+/g, ' ').slice(0, 100)}”`;
  if (!qs.length) return null;
  const pick = (i) => (Number.isInteger(picks?.[i]) && picks[i] >= 0 && picks[i] < qs[i].options.length ? picks[i] : -1);
  const missed = qs.map((q, i) => (pick(i) === q.right ? null : `${cut(q.text)} (they ${pick(i) < 0 ? 'skipped it' : `picked ${cut(q.options[pick(i)])}`}; the answer is ${cut(q.options[q.right])})`)).filter(Boolean);
  return `They answered the quiz${m.title ? ` ${cut(m.title)}` : ''} on screen by clicking: ${qs.length - missed.length} of ${qs.length} right.${missed.length ? ` Missed: ${missed.join('; ')}.` : ''}`;
}
/** Drawn lists the user changes on the card (#115): ticks, added items and edits. They reach the model as one note with
 *  the next message (note), and the part's description keeps the current items. */
export const LIST_MAX = 30;
export function createLists() {
  const all = new Map(); // part → { title, items, done, base: done when last told, log: [added / changed], closed }
  const cut = (t) => `“${String(t).replace(/\s+/g, ' ').slice(0, 120)}”`;
  const pending = (l) => l.log.length > 0 || l.done.some((d, i) => d !== !!l.base[i]);
  const live = (part) => { const l = all.get(part); return l && !l.closed ? l : null; };
  const drop = (part) => { const l = all.get(part); if (!l) return; if (pending(l)) l.closed = true; else all.delete(part); };
  return {
    set(part, m) { const items = (m.items ?? []).map(String); all.set(part, { title: String(m.title || 'list'), items, done: items.map(() => false), base: [], log: [] }); },
    get: (part) => { const l = live(part); return l ? { title: l.title, items: [...l.items], done: [...l.done] } : null; },
    /** Closed or cleared: what they changed before that is still told once. */
    drop,
    clear(keep = () => false) { for (const id of [...all.keys()]) if (!keep(id)) drop(id); },
    /** A change from the card: { op: 'tick', i, done }, { op: 'add', text } or { op: 'edit', i, text }. Returns the
     *  items after it, or null when nothing changed (no such list or item, empty or unchanged words, list full). */
    change(part, { op, i, done, text } = {}) {
      const l = live(part);
      if (!l) return null;
      const t = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120), has = Number.isInteger(i) && i >= 0 && i < l.items.length;
      if (op === 'tick' && has) l.done[i] = !!done;
      else if (op === 'add' && t && l.items.length < LIST_MAX) { l.items.push(t); l.done.push(false); l.log.push(`added ${cut(t)}`); }
      else if (op === 'edit' && has && t && t !== l.items[i]) { l.log.push(`changed ${cut(l.items[i])} to ${cut(t)}`); l.items[i] = t; }
      else return null;
      return [...l.items];
    },
    /** The part's description with what's on it now: list “Groceries” (milk, done; eggs). */
    desc(part) { const l = live(part); return l ? `list ${cut(l.title.slice(0, 40))} (${l.items.map((it, k) => `${String(it).slice(0, 40)}${l.done[k] ? ', done' : ''}`).join('; ')})` : null; },
    /** What they changed on screen since this was last read, in words for the model; null when nothing did. */
    note() {
      const out = [];
      for (const [part, l] of all) {
        if (!pending(l)) continue;
        const off = l.items.filter((_, k) => l.done[k] && !l.base[k]).map(cut), back = l.items.filter((_, k) => !l.done[k] && l.base[k]).map(cut);
        const what = [off.length ? `ticked off ${off.join(', ')}` : '', back.length ? `unticked ${back.join(', ')}` : '', ...l.log].filter(Boolean);
        if (what.length) out.push(`They changed the list ${cut(l.title)} on screen: ${what.join('; ')}.`);
        l.base = [...l.done]; l.log = [];
        if (l.closed) all.delete(part);
      }
      return out.length ? out.join(' ') : null;
    },
  };
}
const SILENT = new Set(['emote', 'sfx', 'copy', 'open', 'handoff']);
/** The parts on screen: ids never reused in a conversation, screen marks cleared on their own, cards until closed. */
export function createParts() {
  const all = new Map();
  let n = 0;
  return {
    /** Gives every drawn mark in these beats an id (part) and returns the new ids. */
    assign(beats) {
      const ids = [];
      for (const b of beats) for (const m of b.marks) {
        if (SILENT.has(m.kind)) continue;
        m.part = `p${++n}`;
        all.set(m.part, { kind: m.kind, desc: partDesc(m), screen: SCREEN.includes(m.kind) || m.kind === 'type' || (m.kind === 'button' && !!m.at) });
        ids.push(m.part);
      }
      return ids;
    },
    has: (id) => all.has(id),
    get: (id) => all.get(id),
    remove(id) { all.delete(id); },
    /** keep(id): parts that stay (a card the user pinned). */
    clear(keep = () => false) { for (const id of [...all.keys()]) if (!keep(id)) all.delete(id); },
    clearScreen() { for (const [id, p] of all) if (p.screen) all.delete(id); },
    /** Only `max` cards stay up at once (the overlay closes the oldest as each new one is drawn): forgets the older
     *  ones and returns their ids. skip(id): cards that don't count (a drawing that goes by itself). */
    trimCards(max, skip = () => false) {
      const cards = [...all].filter(([id, p]) => CARDS.includes(p.kind) && !skip(id)).map(([id]) => id), gone = cards.slice(0, Math.max(0, cards.length - max));
      for (const id of gone) all.delete(id);
      return gone;
    },
    get screenCount() { return [...all.values()].filter((p) => p.screen).length; },
    get ids() { return [...all.keys()]; },
    describe: (ids = [...all.keys()]) => describeParts(ids.map((id) => [id, all.get(id)]).filter(([, p]) => p)),
  };
}
/** "p1 ring “Export”, p2 card “Interest”" — the ids the model edits with. */
export const describeParts = (entries) => entries.map(([id, p]) => `${id} ${p.desc}`).join(', ');

// ---------------------------------------------------------------- photos and favicons
// Fetched through the same rules as web_fetch (public http(s) only, every redirect checked), size-capped, and handed
// to the overlay as data URLs so it can dither them on its canvas without loading anything itself.
async function getChecked(url, { fetchImpl = fetch, max, accept }) {
  let at = String(url), res;
  for (let hop = 0; ; hop++) {
    const v = checkUrl(at);
    if (v.level === 'block') throw new Error(`Blocked for safety: ${v.reason}`);
    res = await fetchImpl(at, { headers: { 'user-agent': 'Engine-Sidekick', accept }, redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (!next) break;
    if (hop >= 4) throw new Error('Too many redirects.');
    at = new URL(next, at).href;
  }
  if (!res.ok) throw new Error(`${res.status} from ${new URL(at).hostname}`);
  const len = +(res.headers.get('content-length') ?? 0);
  if (max && len > max) throw new Error('That picture is too big.');
  const buf = Buffer.from(await res.arrayBuffer());
  if (max && buf.length > max) throw new Error('That picture is too big.');
  return { buf, type: String(res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase(), url: at };
}
const IMAGE = /^image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon|svg\+xml)$/;
async function imageData(url, opts) {
  const { buf, type } = await getChecked(url, { ...opts, accept: 'image/*' });
  if (!IMAGE.test(type)) throw new Error("That link isn't a picture.");
  return `data:${type};base64,${buf.toString('base64')}`;
}
/** A named thing's picture: its Wikipedia summary thumbnail (query), or a picture URL the model already found. */
export async function photoFor({ query, url }, { fetchImpl = fetch } = {}) {
  if (url) return { src: await imageData(url, { fetchImpl, max: LIMITS.photoBytes }), credit: new URL(url).hostname.replace(/^www\./, '') };
  // Titles are case-sensitive after the first letter, which Wikipedia always capitalises.
  const title = String(query).trim().replace(/\s+/g, '_'), page = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.charAt(0).toUpperCase() + title.slice(1))}`;
  const { buf } = await getChecked(page, { fetchImpl, max: 200_000, accept: 'application/json' });
  let j; try { j = JSON.parse(buf.toString('utf8')); } catch { throw new Error(`No Wikipedia page for "${query}".`); }
  const pic = j?.thumbnail?.source ?? j?.originalimage?.source;
  if (!pic) throw new Error(`Wikipedia has no picture for "${query}".`);
  return { src: await imageData(pic, { fetchImpl, max: LIMITS.photoBytes }), title: j.title ?? query, credit: 'Wikipedia' };
}
// What a model can be shown: not a drawing file (svg) or an icon.
const LOOKABLE = /^image\/(png|jpe?g|gif|webp)$/;
/** The pictures the model has looked at (the see_photo tool). Labels go on a picture by where its parts are, which
 *  the model can't know for a picture it hasn't seen: a labelled photo is refused until its picture has been looked
 *  at, and the card then shows that very picture. */
export function createPhotos({ fetchImpl = fetch, max = 12 } = {}) {
  const seen = new Map();
  const key = (m) => (m.url ? `url ${String(m.url).trim()}` : `query ${String(m.query ?? '').trim().toLowerCase().replace(/[\s_]+/g, ' ')}`);
  return {
    /** Fetches the picture a photo mark would show and returns it for the model to look at: { title, mediaType, data }. */
    async see({ query, url }) {
      if (!query && !url) throw new Error('Give query (a thing with a Wikipedia page) or url (a link to a picture).');
      const got = await photoFor({ query, url }, { fetchImpl }), m = /^data:([^;]+);base64,(.*)$/s.exec(got.src);
      if (!m || !LOOKABLE.test(m[1])) throw new Error("That picture is a kind that can't be looked at here (a drawing file or an icon). Try another picture, or show this one without labels.");
      const k = key({ query, url });
      seen.delete(k); seen.set(k, got);
      while (seen.size > max) seen.delete(seen.keys().next().value);
      return { title: got.title ?? '', mediaType: m[1] === 'image/jpg' ? 'image/jpeg' : m[1], data: m[2] };
    },
    /** What to tell the model when beats label a picture it hasn't looked at; null when they don't. */
    unseen(beats) {
      for (const [i, b] of (beats ?? []).entries()) for (const [j, m] of b.marks.entries()) {
        if (m.kind !== 'photo' || !m.labels?.length || seen.has(key(m))) continue;
        const how = JSON.stringify(m.url ? { url: m.url } : { query: m.query });
        return `beat ${i + 1} mark ${j + 1} (photo): labels go on a picture you have looked at, or they land in the wrong places. First call see_photo with ${how}, then draw again with each label's x and y read off that picture. (A photo without labels needs no look.)`;
      }
      return null;
    },
    /** The picture for a photo mark: the one looked at, else fetched now. */
    get: async (m) => seen.get(key(m)) ?? photoFor({ query: m.query, url: m.url }, { fetchImpl }),
  };
}
const icons = new Map();
/** A site's favicon as a data URL (cached), or null: the overlay draws a dot instead. */
export async function faviconFor(link, { fetchImpl = fetch } = {}) {
  let host;
  try { const u = new URL(String(link)); if (!/^https?:$/.test(u.protocol)) return null; host = u.hostname; } catch { return null; }
  if (icons.has(host)) return icons.get(host);
  const got = await imageData(`https://${host}/favicon.ico`, { fetchImpl, max: LIMITS.iconBytes }).catch(() => null);
  icons.set(host, got);
  return got;
}

// ---------------------------------------------------------------- flow diagrams: which layer each node sits in
/** What's wrong with a flow's nodes and links, as lines; [] when it's fine. */
export function checkFlow(m) {
  const nodes = m.nodes ?? [], links = m.links ?? [], ids = new Set(nodes.map((n) => n.id));
  if (nodes.length < 2) return ['needs nodes (at least 2, each {id, text}).'];
  const out = idProblems(nodes, 'nodes');
  if (!links.length) out.push('needs links (each {from, to}: the ids of two nodes).');
  if (m.dir === 'up') out.push('dir for a flow is down or right.');
  links.forEach((l, k) => {
    for (const end of [l.from, l.to]) if (!ids.has(end)) out.push(`link ${k + 1}: no node has the id "${end}" (nodes: ${quoted([...ids])}).`);
    if (l.from === l.to) out.push(`link ${k + 1} goes from "${l.from}" to itself.`);
  });
  return out;
}
/** Layers for a checked flow, top to bottom (or left to right): { layers: [[id …] …], via: { link index: [id …] },
 *  back: [link index …] }. A link that closes a loop (back) is turned round for layering, so the rest still reads one
 *  way; a link that skips layers passes through a placeholder ("~3.1") in each one, listed in via, so it gets its own
 *  lane instead of running under the nodes between. Nodes in a layer are ordered to keep links from crossing. */
export function flowLayers(nodes, links) {
  const ids = nodes.map((n) => n.id), out = new Map(ids.map((id) => [id, []]));
  const edges = links.map((l, k) => ({ k, a: l.from, b: l.to })).filter((e) => e.a !== e.b && out.has(e.a) && out.has(e.b));
  for (const e of edges) out.get(e.a).push(e);
  const state = new Map(), back = new Set();
  const visit = (id) => {
    state.set(id, 1);
    for (const e of out.get(id)) { const st = state.get(e.b); if (st === 1) back.add(e.k); else if (!st) visit(e.b); }
    state.set(id, 2);
  };
  const fed = new Set(edges.map((e) => e.b));
  for (const id of [...ids.filter((x) => !fed.has(x)), ...ids]) if (!state.get(id)) visit(id);
  const dag = edges.map((e) => (back.has(e.k) ? { k: e.k, a: e.b, b: e.a } : e));
  // Each node as far down as its longest chain of links puts it; then a start with nothing above moves next to what it feeds.
  const rank = new Map(ids.map((id) => [id, 0]));
  for (let pass = 0; pass < ids.length; pass++) {
    let moved = false;
    for (const e of dag) if (rank.get(e.b) < rank.get(e.a) + 1) { rank.set(e.b, rank.get(e.a) + 1); moved = true; }
    if (!moved) break;
  }
  const into = new Set(dag.map((e) => e.b));
  for (const id of ids) { if (into.has(id)) continue; const kids = dag.filter((e) => e.a === id).map((e) => rank.get(e.b)); if (kids.length) rank.set(id, Math.min(...kids) - 1); }
  const depth = Math.max(...rank.values()) + 1, layers = Array.from({ length: depth }, () => []), via = {}, segs = [];
  for (const id of ids) layers[rank.get(id)].push(id);
  for (const e of dag) {
    const chain = [e.a];
    for (let r = rank.get(e.a) + 1; r < rank.get(e.b); r++) { const d = `~${e.k}.${r}`; layers[r].push(d); chain.push(d); }
    chain.push(e.b);
    if (chain.length > 2) via[e.k] = chain.slice(1, -1);
    for (let j = 1; j < chain.length; j++) segs.push([chain[j - 1], chain[j]]);
  }
  // Fewer crossings: each layer sorted by where its neighbours sit in the layer before, down then up, a few times.
  const pos = new Map();
  const index = () => layers.forEach((l) => l.forEach((id, j) => pos.set(id, j)));
  index();
  for (let sweep = 0; sweep < 4; sweep++) {
    const down = sweep % 2 === 0;
    for (let r = down ? 1 : depth - 2; down ? r < depth : r >= 0; r += down ? 1 : -1) {
      const near = new Set(layers[r + (down ? -1 : 1)]);
      const mid = (id) => { const ns = segs.filter(([a, b]) => (down ? b === id && near.has(a) : a === id && near.has(b))).map(([a, b]) => pos.get(down ? a : b)); return ns.length ? ns.reduce((x, y) => x + y, 0) / ns.length : pos.get(id); };
      const want = new Map(layers[r].map((id) => [id, mid(id)]));
      layers[r].sort((a, b) => want.get(a) - want.get(b) || pos.get(a) - pos.get(b));
      index();
    }
  }
  return { layers, via, back: [...back] };
}
