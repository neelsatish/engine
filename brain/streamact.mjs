// Acting while the model is still writing (Skydive starts the first step before the plan is done). For a clear
// command about what's on screen, a quick tool-less turn gets the front window's picture and answers with steps, one
// JSON object per line, in act_in_app's own step format. Each line runs the moment it's complete, while the next is
// still being written, through act_in_app itself (so every safety check and Allow prompt still applies). A line is
// run once, in order, never twice even if the stream repeats itself; a step that fails stops the rest.
// The model can decline with {"do":"handoff"} (not something to do from this screen): then nothing ran and the
// request goes to the full agent as usual. So does any step failing: with what was done so far.
// (The same idea as Freefall's run-as-it-streams with its StreamGuard, github.com/walidboulanouar/freefall, MIT.)

export const FAST_DOS = new Set(['click_text', 'fill', 'choose', 'scroll', 'click_at', 'click_on', 'key', 'type', 'wait', 'click']);
const MAX_STEPS = 12;

/** One line → { step } | { handoff } | { done } | null (not a step: ignored). */
export function parseStepLine(line) {
  const t = String(line ?? '').trim().replace(/^```(?:json)?$/i, '').replace(/,\s*$/, '');
  if (!t.startsWith('{') || !t.endsWith('}')) return null;
  let o;
  try { o = JSON.parse(t); } catch { return null; }
  if (!o || typeof o !== 'object') return null;
  if (o.do === 'handoff') return { handoff: true };
  if (o.do === 'done') return { done: true };
  if (!FAST_DOS.has(o.do)) return null;
  const step = { do: o.do };
  for (const k of ['text', 'field', 'option', 'near', 'key', 'direction']) if (typeof o[k] === 'string' && o[k].length <= 2000) step[k] = o[k];
  for (const k of ['x', 'y', 'seconds', 'amount', 'id']) if (Number.isFinite(o[k])) step[k] = o[k];
  if (typeof o.to_end === 'boolean') step.to_end = o.to_end;
  if (Number.isFinite(o.hold)) step.hold = Math.min(10, Math.max(0, o.hold));
  if (o.button === 'right') step.button = 'right';
  if (step.do === 'wait') step.seconds = Math.min(3, Math.max(0, step.seconds ?? 0.5));
  return { step };
}

/**
 * Runs steps as lines arrive. run(step) → Promise<string> (act_in_app's result) and throws when the step failed.
 * push(delta) with each piece of text; end() once the text is complete → { ran: [labels], handoff, error, results }.
 * Stop (signal aborted) or cancel() (the model timed out or its stream broke): steps not yet started never run, and
 * end({ complete: false }) leaves a last line that came without its newline alone (it may be cut off).
 */
export function createLineRunner({ run, label = (s) => s.do, signal = null, parse = parseStepLine, maxSteps = MAX_STEPS }) {
  let buf = '', chain = Promise.resolve(), stopped = false;
  const st = { ran: [], handoff: false, done: false, error: null, results: [], lines: 0, skipped: 0, dropped: false };
  const take = (line) => {
    if (stopped) return;
    const p = parse(line);
    if (!p) return;
    if (p.done) { stopped = true; st.done = true; return; }
    // Only before anything ran: a handoff after steps is the model changing its mind, so stop there instead.
    if (p.handoff) { stopped = true; if (!st.lines) st.handoff = true; return; }
    if (++st.lines > maxSteps) { stopped = true; return; }
    const step = p.step;
    chain = chain.then(async () => {
      if (st.error || st.dropped || signal?.aborted) { st.skipped++; return; }
      try { st.results.push(await run(step)); st.ran.push(label(step)); } catch (e) { st.error = { step, message: String(e?.message ?? e) }; stopped = true; }
    });
  };
  return {
    push(delta) {
      buf += delta;
      for (let k; (k = buf.indexOf('\n')) >= 0; buf = buf.slice(k + 1)) take(buf.slice(0, k));
    },
    async end({ complete = true } = {}) { if (complete && buf.trim() && !signal?.aborted) take(buf); buf = ''; await chain; return st; },
    /** Nothing more runs: queued steps are dropped (the one running finishes or is stopped by its own signal). */
    cancel() { stopped = true; st.dropped = true; },
    get started() { return st.lines > 0; },
  };
}

export const fastActSystem = (user, { pointer = false } = {}) => `You operate ${user}'s computer. You get what ${user} just asked and a picture of the window in front.
Reply with nothing but the steps that do it, one JSON object per line, no other text, no code fences. Steps (the same as act_in_app's):
{"do":"click_text","text":"<visible words>"} clicks a link, button or tab by its words; add "near":"<words of the item>" when several look alike
{"do":"click_at","x":<px>,"y":<px>} clicks at pixels in the picture (icons, thumbnails, anything without words); add "button":"right" for a right-click
${pointer ? `{"do":"click_on","what":"<the thing, described: 'the like button under the video', 'the gear icon at the top right'>"} clicks it, found by a fast pointer model on this computer: use it instead of click_at for anything without words
` : ''}{"do":"fill","field":"<label or placeholder>","text":"<text>"} fills a text field
{"do":"choose","field":"<label>","option":"<option>"} picks from a dropdown or picker
{"do":"key","key":"<return|tab|escape|ctrl+t|w+d|…>"} several keys at once are one combo; add "hold":<seconds, up to 10> to hold them down
{"do":"type","text":"<text>"} only when the cursor is already in a field
{"do":"scroll","direction":"down|up"}
{"do":"wait","seconds":<0.2-3>}
Write the first step first and right away: it runs while you write the rest. At most ${MAX_STEPS} steps; end with {"do":"done"}.
If this can't be done from this screen with those steps (it needs another app or a web address, a question to answer, a file, a command, something you can't see), reply with exactly {"do":"handoff"} and nothing else.
Never pay, send, post or delete unless that's exactly what was asked.`;
