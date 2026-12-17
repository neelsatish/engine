// Acting while they talk, and saying nothing unless asked (Neel, 2026-12-17: "it needs to do stuff while I talk, and
// do it silently unless I ask a question. I ask, do. I ask a question, answer.").
//
// The voice helper sends the words so far while the talk keys are held (voice_partial). Once a command is complete
// (a sentence that has ended, or a "then" / "after that" before the next one) and reads the same in two partials in
// a row, it starts as its own request while they keep talking. The final words then carry only what's left. Questions
// are never started early: they wait for the end, so a half-heard question is never answered.

// Where one thing said ends and the next begins: a sentence end, or a spoken "then".
const SPLIT = /(?<=[.!?])\s+|\s*[,;]?\s+\b(?:and then|then|after that|and after that|afterwards|next)\b[,]?\s+/i;
const QUESTION_START = /^(?:what|what's|whats|why|how|when|where|who|whose|which|is|are|am|was|were|do|does|did|should|shall|have|has|had|will|won't|isn't|aren't|doesn't|don't|didn't|tell me|explain|any idea)\b/i;
// "Can you open…", "could you click…": asks that are commands.
const ASKING_TO = /^(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:open|close|click|press|play|pause|stop|search|go|scroll|type|like|subscribe|mute|unmute|skip|find|show|start|launch|switch|turn|set|fill|select|pick|choose|watch|put|add|move|minimi[sz]e|maximi[sz]e|refresh|reload|copy|paste|write|send|make|create|save|download|upload|delete|remove|reply|post|share|follow|join|call|message|text|email|book|order|buy|check|look|read|draft|schedule|remind|zoom|enter|log)\b/i;
const POLITE = /^(?:(?:please|hey engine|engine|okay|ok|so|now|and|also|just|alright|right)[,\s]+)+/i;
const COMMAND_START = /^(?:open|close|click|double[- ]click|right[- ]click|press|hit|tap|play|pause|resume|stop|search|google|look up|go|scroll|type|write|like|dislike|subscribe|unsubscribe|mute|unmute|skip|find|show|start|launch|switch|turn|set|fill|select|pick|choose|watch|put|add|move|drag|minimi[sz]e|maximi[sz]e|refresh|reload|copy|paste|save|download|zoom|enter|log ?in|sign ?in|navigate|bring|pull up|take|send|reply|post|share|follow|join|make|create|draft|schedule|remind|check|read|translate|summari[sz]e|clear|empty|rename|undo|redo|hide|exit|quit|close)\b/i;

const bare = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().replace(POLITE, '').trim();
const words = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean);

/** Is this a question for them to hear an answer to (rather than something to do)? */
export function isQuestion(text) {
  const t = bare(text);
  if (!t) return false;
  if (ASKING_TO.test(t)) return false;
  return /\?\s*$/.test(t) || QUESTION_START.test(t);
}

/** Is this a command to just do (open, click, play, search…), which gets no spoken reply? */
export function isCommand(text) {
  const t = bare(text);
  if (!t || words(t).length < 2 && !/^(?:pause|play|stop|mute|unmute|skip|refresh|reload|undo|redo)\b/i.test(t)) return false;
  if (isQuestion(t)) return false;
  return COMMAND_START.test(t) || ASKING_TO.test(t);
}

/** The finished parts of what's been said so far: every piece but the last, which may still be growing. */
export function doneParts(text) {
  const parts = String(text ?? '').split(SPLIT).map((p) => p?.trim()).filter(Boolean);
  return parts.slice(0, -1);
}

const same = (a, b) => words(a).join(' ') === words(b).join(' ');

/**
 * One talk take at a time. start(text) runs a finished command early (as its own request). partial(text) on every
 * voice_partial; final(text) when the words are in: what's left to send (null when everything was already started),
 * and the parts already started, so the request for the rest can say so.
 */
export function createEarlyVoice({ start, enabled = () => true }) {
  let take = null;
  const reset = () => { take = { prev: [], started: [], stopped: false }; };
  reset();
  return {
    listening: reset,
    partial(text) {
      if (!enabled() || take.stopped) return;
      const parts = doneParts(text);
      // Only parts that read the same in the last partial too: a recogniser still changing its mind waits.
      for (let i = take.started.length; i < parts.length; i++) {
        if (!take.prev[i] || !same(take.prev[i], parts[i])) break;
        // A question, or anything not clearly a command: stop starting things early in this take, so nothing runs
        // ahead of it out of order.
        if (!isCommand(parts[i])) { take.stopped = true; break; }
        take.started.push(parts[i]);
        start(parts[i]);
      }
      take.prev = parts;
    },
    final(text) {
      const started = take.started;
      reset();
      const all = String(text ?? '').trim();
      if (!started.length) return { rest: all, started };
      const parts = all.split(SPLIT).map((p) => p?.trim()).filter(Boolean);
      // The final words usually begin with the parts already started; then only what follows them is left.
      const k = started.every((s, i) => parts[i] && same(s, parts[i])) ? started.length : -1;
      if (k >= 0) { const rest = parts.slice(k).join(' ').trim(); return { rest: rest || null, started }; }
      return { rest: all, started, mismatch: true };
    },
  };
}
