// Acting while they talk, and saying nothing unless asked (Neel, 2026-12-17: "it needs to do stuff while I talk, and
// do it silently unless I ask a question. I ask, do. I ask a question, answer.").
//
// The voice helper sends the words so far while the talk keys are held (voice_partial). Once a command is complete
// (a sentence that has ended, or a "then" / "after that" before the next one) and reads the same in two partials in
// a row, it starts as its own request while they keep talking. The last thing said also starts once the words stop
// changing for a moment (they paused) or when they let go of the keys after a pause, without waiting for the closing read. The final words then carry only what's left. Questions
// are never started early: they wait for the end, so a half-heard question is never answered.

import { stripLead, stripTail } from './phrase.mjs';

const QUESTION_START = /^(?:what|what's|whats|why|how|when|where|who|whose|which|is|are|am|was|were|do|does|did|should|shall|have|has|had|will|won't|isn't|aren't|doesn't|don't|didn't|tell me|explain|any idea)\b/i;
// "Can you open…", "could you click…": asks that are commands.
const ASKING_TO = /^(?:can|could|would|will)\s+(?:you|we)\s+(?:(?:please|just|now|also|go ahead and|maybe|uh|um)[,\s]+)*(?:kick|bring|snap|restore|maximi[sz]e|full ?screen|capitali[sz]e|jump|hold down|take me|get me|open|close|click|press|play|pause|stop|search|go|scroll|type|like|subscribe|mute|unmute|skip|find|show|start|launch|switch|turn|set|fill|select|pick|choose|watch|put|add|move|minimi[sz]e|maximi[sz]e|refresh|reload|copy|paste|write|send|make|create|save|download|upload|delete|remove|reply|post|share|follow|join|call|message|text|email|book|order|buy|check|look|read|draft|schedule|remind|zoom|enter|log)\b/i;
// Said before the real words and not part of them: please/okay/so, fillers (uh, um), and a greeting with a name
// ("Hi Anton." is how the recogniser often hears "Hi Engine.").
const POLITE = /^(?:(?:please|hey engine|engine|okay|ok|so|now|and|also|just|alright|right|uh+|um+|er+|erm|hmm+|mm+|yeah|yep|well|actually)(?:[,.!\s]+|$)|(?:hi|hey|hello|yo)(?:\s+(?!(?:can|could|let's|please|open|close|play|pause|click|switch|go|scroll|type|search)\b)[\p{L}']+)?(?:[,.!]+\s*|\s+|$))+/iu;
// How the recogniser mishears "Engine" (Neel, 2026-12-18: "I say Engine and it picks it up as Enjin or Anjin
// always"): spellings that are only ever the name, anywhere; "Anton" (a real name too) only where the name goes:
// first word, or after hi/hey/hello/ok/okay/yo.
const MISHEARD = String.raw`(?:en|an|in|un|ehn|ahn)-?(?:jin|jun|jen|jine|jyn|gin|gen|djin|dgin)e?s?|(?:en|an)\s(?:jin|jun|jen|gin)|engin|engen|ingine|enginee`;
const NAME_ANYWHERE = new RegExp(String.raw`\b(?:${MISHEARD})\b`, 'giu');
// "And Jin, play the video", "And Jen, can you…": how it most often hears the name (Dec 2026 transcripts). Only where a
// sentence starts, and for the real names Jim, Jane and Jan only when talking to them ("And Jim, …", "And Jim can you").
const NAME_AND = new RegExp(String.raw`(^|[.!?]\s+|\b(?:uh|um|hi|hey|hello|yeah|yes|ok|okay)[,\s]+)(?:and|an|en|in)\s+(?:(?:jin+|jen+|gin|jinn|jun)\b|(?:jim|jane|jan|j)\b(?=\s*,|\s+(?:can|could|would|please|what|how|do|open|play|close)\b))`, 'giu');
const NAME_LEAD = new RegExp(String.raw`(^|[.!?]\s+|\b(?:hi|hey|hello|ok|okay|yo)[,\s]+)(?:anton|antonio|anjan)\b(?=[,.!?]|\s|$)`, 'giu');
/** What the recogniser wrote, with its mishearings of "Engine" ("Enjin", "Anjin", "Hi Anton") put right. */
export function fixName(text, name = 'Engine') {
  const t = String(text ?? '');
  if (!t) return t;
  return t.replace(NAME_ANYWHERE, (w) => (/^engines?$/i.test(w) ? w : name)).replace(NAME_AND, (_, lead) => `${lead}${name}`).replace(NAME_LEAD, (_, lead) => `${lead}${name}`);
}
const COMMAND_VERBS = String.raw`open|close|delete|remove|snap|restore|click|double[- ]click|right[- ]click|press|hit|tap|play|pause|resume|stop|search|google|look up|go|scroll|type|write|like|dislike|subscribe|unsubscribe|mute|unmute|skip|find|show|start|launch|switch|turn|set|fill|select|pick|choose|watch|put|add|move|drag|minimi[sz]e|maximi[sz]e|refresh|reload|copy|paste|save|download|zoom|enter|log ?in|sign ?in|navigate|bring|pull up|take|send|reply|post|share|follow|join|make|create|draft|schedule|remind|check|read|translate|summari[sz]e|clear|empty|rename|undo|redo|hide|exit|quit|kick|jump|continue|hold down|pin|unpin|capitali[sz]e|alt[- ]?tab|full ?screen|back to|volume (?:up|down)|louder|quieter`;
const COMMAND_START = new RegExp(`^(?:${COMMAND_VERBS})\\b`, 'i');
// Where one thing said ends and the next begins: a sentence end, a spoken "then", or "and" / a comma right before
// another command ("open YouTube and play Beta Squad", "pause it, turn it up"): people chain commands without pausing.
// "Next tab", "previous song": commands with no verb.
const NEXT_ONE = /^(?:the\s+)?(?:next|previous|last)\s+(?:tab|video|song|track|page|window|one|episode|slide)$/i;
const NEXT_VERB = '(?:'+COMMAND_VERBS+')\\b';
const SPLIT = new RegExp(String.raw`(?<=[.!?])\s+|\s*[,;]?\s+\b(?:and then|then|after that|and after that|afterwards|and next)\b[,]?\s+|\s*,\s+next\b,?\s+|\s*,?\s+and\s+(?=${NEXT_VERB})|\s*,\s+(?=${NEXT_VERB})`, 'i');

const plain = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().replace(POLITE, '').trim();
// "Can you" stays for the question check (isQuestion reads ASKING_TO itself); the rest of the lead-in goes.
const bare = (t) => { const p = plain(t); return /^(?:can|could|would|will)\s+you\b/i.test(p) || !p ? p : stripLead(p); };
// What was said, split into the things said, minus parts that are only fillers or a greeting.
// "Go ahead and click it" is one thing to do, not "go ahead" and then a click.
const oneGo = (t) => String(t ?? '').replace(/\bgo ahead and\s+/gi, '');
const partsOf = (t) => oneGo(t).split(SPLIT).map((p) => p?.trim()).filter((p) => p && bare(p));
const words = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean);

/** Is this a question for them to hear an answer to (rather than something to do)? */
export function isQuestion(text) {
  const t = bare(text);
  if (!t) return false;
  if (ASKING_TO.test(t)) return false;
  // "Full screen the video and play it?": the recogniser's question mark on the second half of a request.
  if (COMMAND_START.test(t) && !/^(?:like|check|read)\b/i.test(t) && words(t).length > 1) return false;
  return /\?\s*$/.test(t) || QUESTION_START.test(t);
}

/** Is this a command to just do (open, click, play, search…), which gets no spoken reply? */
export function isCommand(text) {
  const t = bare(text);
  if (!t || words(t).length < 2 && !/^(?:louder|quieter|pause|play|stop|mute|unmute|skip|refresh|reload|undo|redo)\b/i.test(t)) return false;
  if (isQuestion(t)) return false;
  return COMMAND_START.test(t) || ASKING_TO.test(t) || NEXT_ONE.test(t);
}

/**
 * Whether a whole take is something to do: a command by itself, or a few short sentences whose last clear one is ("Nah,
 * you're all good. Switch back to YouTube now.", "Engine, listen to me. Click off the welcome screen."). A question
 * anywhere, or a long story, isn't: the assistant reads those.
 */
export function hasCommand(text) {
  if (isCommand(text)) return true;
  const t = String(text ?? '').trim();
  if (!t || t.length > 200) return false;
  const parts = partsOf(t);
  return parts.length > 1 && parts.length <= 5 && !parts.some(isQuestion) && parts.some(isCommand);
}

// Said right after a command and leaning on it: "this one as well", "the other tab", "yeah, but forward", "the stickman
// stories one". Alone they name no action; next to what was just done they do.
const LEANS = /\b(?:this|that|those|these|one|ones|other|another|same|again|instead|too|as well|more|less|here|there|first|second|third|last|next|left|right|forward|back|higher|lower)\b/i;
const CHAT = /\b(?:let me|know|think|guess|mean|said|told|thank|thanks|sorry|hello|hi|hey|nice|good|great|cool|awesome|fantastic|perfect|fine|funny|love|hate|lol|haha|bye|joking|worked|works|looks?|is|are|was|were|am|i'm|it's|that's|he's|she's|they're|you're|i|he|she|they|we|you)\b/i;
/** A short follow-up to the command just done (the caller checks that there was one, moments ago). */
export function isFollowUp(text) {
  const t = plain(text), n = words(t).length;
  return n > 1 && n <= 7 && !isQuestion(t) && LEANS.test(t) && !CHAT.test(t);
}

/** The finished parts of what's been said so far: every piece but the last, which may still be growing. */
export function doneParts(text) {
  return partsOf(text).slice(0, -1);
}

const same = (a, b) => words(a).join(' ') === words(b).join(' ');
/** Same command, ignoring case, punctuation, fillers and a greeting in front ("Hi Engine. Uh, pause it" = "pause it"). */
export const sameWords = (a, b) => same(partsOf(a).map(bare).join(' '), partsOf(b).map(bare).join(' '));

// Words a command doesn't end on: "open Chrome and" is someone still talking.
const GOES_ON = new Set(('and then or but to the a an in on with for of so because um uh like my into at from about this that some please '
  + 'another each every its your his her their our new existing little as while where what when which who if i we they he she you can could would should '
  + "don't not has have is was are want just than really very least separate actually i'm it's").split(' '));
// Nor on the verb alone ("can you open", "bring me", "start typing"), except for the few that need nothing after them.
const VERB_ONLY = new RegExp(`^(?:${COMMAND_VERBS})(?:\\s+(?:up|out|off|me|us|typing|opening|playing))*$`, 'i');
const ENOUGH = /^(?:volume (?:up|down)|louder|quieter|pause|play|stop|mute|unmute|skip|refresh|reload|undo|redo|continue|resume|copy|paste|save|like|dislike|subscribe|unsubscribe|full ?screen|alt[- ]?tab|scroll|zoom|minimi[sz]e|maximi[sz]e|restore|hide|exit|quit|log ?in|sign ?in|go (?:up|down))\b/i;
const UNFINISHED = /\bthe (?:first|second|third|fourth|fifth|next|previous|last|other)$|^(?:go ahead|scroll all(?: the(?: way)?)?|(?:switch|bring me|take me|put me) back|(?:make|turn|put|move|set) (?:it|me|this|that))$/i;
const complete = (t) => {
  if (/[,;:-]\s*$/.test(String(t).trim())) return false;
  // "Open Calculator please" is the end of asking: what's in front of the please decides.
  const core = stripLead(stripTail(plain(t))), w = words(core);
  return w.length > 0 && !GOES_ON.has(w[w.length - 1]) && !(VERB_ONLY.test(w.join(' ')) && !ENOUGH.test(core)) && !UNFINISHED.test(w.join(' '));
};
// The last thing said starts while they're still holding the keys once the words have stopped changing this long
// (longer than the helper's slowest live read, so at least one read came back the same), or at once on release if it
// had already been still this long (no waiting for the mic tail and the closing read).
export const STILL_MS = 850;
export const STILL_AT_RELEASE_MS = 550;
// A last word that read differently just now ("calc", "calculate") may still be being said: it gets this long after
// the change, once, before the words count as still. The read right after the voice stops comes sooner than that.
export const LAST_WORD_MS = 500;
// Quiet, and the words read as a finished sentence: what isn't eager ("search for lofi beats", "close this window")
// waits this long more instead of STILL_MS. Not words to be written or sent, which often come with pauses in them.
export const SENTENCE_MS = 300;
const DICTATED = /\b(?:type|write|say|tell|message|text|dictate|note|draft|email|remind|ask|create|make|add)\b/i;

// The helper also says when the voice itself has stopped (quiet: a read that heard the silence after the last word), a
// good half second before the words count as still. What only moves around the screen, and is easy to take back, goes
// then. Not what may still be getting its words (type, search, say…), nor closing, sending or anything else that's
// awkward to undo: those wait for STILL_MS as before.
const EAGER = /^(?:open|switch|go|back to|scroll|pause|mute|unmute|resume|skip|show|click|press|tap|zoom|minimi[sz]e|maximi[sz]e|restore|snap|bring|pull up|focus|full ?screen|next|previous|refresh|reload|play|start|launch|alt[- ]?tab|take me|put me|select|pick|choose|hide)\b/i;
const RISKY = /\b(?:close|delete|remove|send|post|buy|pay|order|submit|uninstall|shut ?down|restart|enter|return|sign out|log ?out|ban|kick|block|call|leave|end|quit|exit|discard|erase|clear|empty|type|write|search|say|message)\b/i;
// What can't be taken back is never started on a pause, however long ("delete the two untitled…", "close all…"): the
// whole take has to be in, or the keys let go.
const FINAL_ONLY = /\b(?:delete|remove|send|post|buy|pay|order|submit|uninstall|shut ?down|restart|sign out|log ?out|ban|kick|block|discard|erase|clear|empty|message|reply|call|leave|close (?:all|every|them|both))\b/i;
// Timing for read-only previews only. An adjective without a target often grows on
// the next recognition result. A named control can start planning sooner. Neither
// path grants permission to act, which still depends on the normal speech gates.
export function previewDelay(text) {
  const t = words(stripLead(plain(text))).join(' ');
  if (/^(?:click|tap) (?:on )?the(?: (?:big|small|large|little|tiny|red|orange|yellow|green|blue|purple|black|white|grey|gray))+$/.test(t)) return null;
  if (!RISKY.test(t) && !FINAL_ONLY.test(t) && /^(?:click|tap) (?:on )?the [\w ]+ (?:button|link|icon|tab)$/.test(t)) return 100;
  return 200;
}

/** Whether a command may go the moment they fall quiet. */
export function eager(text) {
  const t = stripLead(plain(text));
  // One word is only enough when nothing could follow it ("play" may be going to be "play lofi beats").
  if (words(t).length < 2 && !/^(?:louder|quieter|pause|mute|unmute|refresh|reload)\b/i.test(t)) return false;
  // "Go back" may be going to be "go back to YouTube"; a closed tab comes back with ctrl+shift+t.
  const short = stripTail(t);
  if (/^go back$/i.test(short)) return false;
  if (/^close (?:(?:this|that|the|current) )*tab$/i.test(short)) return true;
  if (/^(?:volume (?:up|down)|louder|quieter|(?:turn|make) .{1,20} (?:up|down|louder|quieter)|turn (?:up|down) .{1,20})(?: (?:a (?:little|tiny)(?: bit)?|a bit|a lot|way|some|more))?$/i.test(short)) return true;
  return EAGER.test(t) && !RISKY.test(t);
}

// What's left of the final words once the words already started are taken off the front; null when they don't match.
function after(all, started) {
  const want = words(started.join(' '));
  const have = words(all);
  if (want.length > have.length || want.some((w, i) => have[i] !== w)) return undefined;
  const toks = all.split(/\s+/);
  let n = 0, i = 0;
  while (i < toks.length && n < want.length) { n += words(toks[i]).length; i++; }
  return toks.slice(i).join(' ').replace(/^[\s,.;:!?-]+/, '').replace(/^(?:and then|and|then|after that)\b[,]?\s*/i, '').trim();
}

/**
 * One talk take at a time. start(text) runs a finished command early (as its own request). partial(text) on every
 * voice_partial; released() when the keys are let go; final(text) when the words are in: what's left to send (null
 * when everything was already started), and the parts already started, so the request for the rest can say so. cut: the
 * last one started was only the beginning of something, given whole here.
 * The helper only sends a partial when the words change, so "the same for a while" is timed here (STILL_MS).
 */
// preview(text): the last thing said so far already reads as a whole command, before it's been still long enough to
// start. The operator starts working it out then (sidekick.mjs speculate), without acting, so it's ready the moment it
// starts for real.
export function createEarlyVoice({ start, stableLocal = () => false, preview = () => {}, enabled = () => true, now = () => Date.now(), timer = setTimeout, clear = clearTimeout }) {
  let take = null;
  const reset = () => { if (take?.t) clear(take.t); take = { prev: [], started: [], stopped: false, text: '', at: 0, t: null, n: 0, quiet: false, last: '', lastAt: 0, waited: false }; };
  reset();
  const go = (p, all = [p]) => { take.started.push(...all); start(p); };
  // The words have been still: everything said so far that's a clear command and not started yet goes now.
  const settle = (onlyEager = false, over = false, repeated = false) => {
    if (!onlyEager) take.t = null;
    const left = take.lastAt + LAST_WORD_MS - now();
    if (!onlyEager && !over && !take.quiet && !take.waited && take.lastAt && left > 0) { take.waited = true; take.t = timer(() => settle(), left); return; }
    if (!enabled() || take.stopped || (!over && FINAL_ONLY.test(take.text))) return;
    const parts = partsOf(take.text);
    for (let i = take.started.length; i < parts.length; i++) {
      const last = i === parts.length - 1;
      // A question: nothing more starts early in this take. Something else that isn't clearly a command (a
      // half-heard word, "the one I typed"): wait there, and the final words take it from there.
      if (isQuestion(parts[i])) { take.stopped = true; return; }
      if (!isCommand(parts[i])) {
        // A few words in front of the command ("Yeah, sorry. Play the video again."): they go with it, as one request.
        const k = parts.findIndex((p, n) => n > i && (isCommand(p) || isQuestion(p)));
        const lead = parts.slice(i, k);
        if (k !== parts.length - 1 || isQuestion(parts[k]) || words(lead.join(' ')).length > 12 || /\b(?:don't|do not|never ?mind|wait|not)\b/i.test(lead.join(' '))) return;
        if (!complete(parts[k]) || (onlyEager && !eager(parts[k]))) return;
        go(parts.slice(i).map((p, n, a) => (n < a.length - 1 && !/[,.!?]$/.test(p) ? `${p},` : p)).join(' '), parts.slice(i));
        return;
      }
      if (last && !complete(parts[i])) return;
      // Only a single complete local command repeated unchanged at silence.
      if (onlyEager && !eager(parts[i]) && !(repeated && i === 0 && last && stableLocal(take.text))) return;
      go(parts[i]);
    }
  };
  return {
    listening: reset,
    // quiet: the voice has stopped, and these words were read after it did.
    partial(text, { quiet = false } = {}) {
      if (!enabled() || take.stopped) return;
      // "Still" means no new words: a re-read that only swaps words the recogniser had guessed (it does that a lot)
      // doesn't restart the wait, or a command would never start while they're talking.
      const n = words(text).length, grew = n > (take.n ?? 0);
      take.n = Math.max(n, take.n ?? 0);
      if (grew && take.t) { clear(take.t); take.t = null; }
      const repeated = take.text === text;
      take.text = String(text ?? '');
      const last = words(text).at(-1) ?? '';
      if (grew) { take.lastAt = 0; take.waited = false; } else if (last !== take.last) take.lastAt = now();
      take.last = last;
      if (grew || !take.at) take.at = now();
      // A repeated prefix of a compound request also needs the final-only
      // guard. Never start a destructive first part ahead of a correction.
      const parts = FINAL_ONLY.test(take.text) ? [] : doneParts(text);
      // Only parts that read the same in the last partial too: a recogniser still changing its mind waits.
      for (let i = take.started.length; i < parts.length; i++) {
        if (!take.prev[i] || !same(take.prev[i], parts[i])) break;
        // A question stops early starts for this take; anything else not clearly a command (the recogniser may
        // still fix it) waits, so nothing runs ahead of it out of order.
        if (isQuestion(parts[i])) { take.stopped = true; break; }
        if (!isCommand(parts[i])) break;
        go(parts[i]);
      }
      take.prev = parts;
      if (take.stopped) return;
      take.quiet = quiet;
      if (!take.t) take.t = timer(() => settle(), STILL_MS);
      if (quiet) {
        settle(true, false, repeated);
        if (take.stopped) return;
        if (/[.!?]["')\]]*$/.test(take.text.trim()) && !DICTATED.test(take.text)) { if (take.t) clear(take.t); take.t = timer(() => settle(), SENTENCE_MS); }
      }
      // The part still being said: worked out ahead (not run) once it reads as a whole command.
      const all = partsOf(take.text);
      const tail = all.length > take.started.length ? all[all.length - 1] : null;
      if (tail && all.length - 1 === take.started.length && isCommand(tail) && complete(tail)) preview(tail);
    },
    // Keys let go: if the words had already stopped changing, start what's left now instead of after the closing read.
    released() {
      if (!take.text || take.stopped) return;
      if (take.quiet || now() - take.at >= STILL_AT_RELEASE_MS) { if (take.t) clear(take.t); settle(false, true); }
    },
    final(text) {
      const started = take.started;
      reset();
      const all = oneGo(String(text ?? '').trim());
      if (!started.length) return { rest: all, started };
      // The final words usually split into the same parts, starting with the ones already started.
      const parts = partsOf(all);
      if (started.every((x, i) => parts[i] && same(x, parts[i]))) { const left = parts.slice(started.length).join(' ').trim(); return { rest: left || null, started }; }
      const rest = after(all, started);
      // They paused in the middle of it ("play a song", then "by Cavetown"): the rest means nothing without its start.
      if (rest !== undefined) return rest ? { rest, started, ...(started.length <= parts.length ? { cut: parts.slice(started.length - 1).join(' ') } : {}) } : { rest: null, started };
      return { rest: all, started, mismatch: true };
    },
  };
}
