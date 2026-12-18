// Dictation mode: "start dictating", and from then on what's said is typed where the cursor is, in whatever app is
// in front, instead of being taken as a request. "Stop dictating" ends it (so does ending the listening session, or
// Esc twice). Engine could only type text a model had written (a fill step); talking a message, a note or a
// paragraph into a box had no way in.
//
// A whole take that is one of these is an edit, not text:
//   new line · next line            a line break (Shift+Enter, so a chat box doesn't send)
//   new paragraph                   two of them
//   scratch that · delete that      takes back what the last take typed
//   press enter · hit enter         Enter itself (sends, in a chat box)
// Everything else is typed as the recogniser wrote it (it already adds capitals and full stops), with a space after
// it so the next take carries on the sentence. Nothing typed is kept or logged: only how many letters.
import { cleanPhrase } from './instant.mjs';

const START = /^(?:(?:start|begin|turn\s+on|enable|enter)\s+(?:dictating|dictation(?:\s+mode)?)|dictation\s+(?:mode|on)|dictate(?:\s+(?:this|here|for\s+me))?|take\s+(?:a\s+)?dictation|type\s+what\s+i\s+say)$/i;
const STOP = /^(?:(?:stop|end|finish|exit|quit|leave|turn\s+off|disable)\s+(?:dictating|dictation(?:\s+mode)?)|dictation\s+off|(?:i'm\s+|i\s+am\s+)?done\s+dictating|that's\s+the\s+end\s+of\s+(?:the\s+)?dictation)$/i;

/** 'start' or 'stop' when that's all that was said, else null. */
export function dictationCommand(text) {
  const t = cleanPhrase(text);
  return START.test(t) ? 'start' : STOP.test(t) ? 'stop' : null;
}

export const MAX_SCRATCH = 400;
const LINE = /^(?:new|next)\s+line$/i, PARAGRAPH = /^(?:new|next)\s+paragraph$/i;
const SCRATCH = /^(?:scratch|delete|undo|erase|remove)\s+(?:that|the\s+last\s+(?:one|bit|part|sentence|thing))$/i;
const ENTER = /^(?:press|hit)\s+(?:enter|return)$/i;

/**
 * One take while dictating, as act_in_app steps: { steps, typed } (typed: how many characters it put in, for a later
 * "scratch that"; 0 for an edit), { stop: true }, or null (nothing to do). last: what the take before typed.
 */
export function dictationTake(text, { last = 0 } = {}) {
  const raw = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  if (dictationCommand(raw) === 'stop') return { stop: true };
  const t = raw.replace(/[.!?…,]+$/, '').trim();
  if (LINE.test(t)) return { steps: [{ do: 'key', key: 'shift+enter' }], typed: 0, edit: 'line' };
  if (PARAGRAPH.test(t)) return { steps: [{ do: 'key', key: 'shift+enter', times: 2 }], typed: 0, edit: 'paragraph' };
  if (ENTER.test(t)) return { steps: [{ do: 'key', key: 'return' }], typed: 0, edit: 'enter' };
  if (SCRATCH.test(t)) return last > 0 ? { steps: [{ do: 'key', key: 'backspace', times: Math.min(MAX_SCRATCH, last) }], typed: 0, edit: 'scratch' } : null;
  const out = `${raw} `;
  return { steps: [{ do: 'type', text: out }], typed: [...out].length };
}
