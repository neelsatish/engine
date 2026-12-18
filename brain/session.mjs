// The listening session (two quick taps of the talk keys): the mic stays open and anything said becomes a take on its
// own, like Skydive. Not everything said near the computer is for Engine (a call, the TV, talking to someone in the
// room), so each take is checked first: clear cases by rules here, at once, and only the unclear ones by the quick
// side model, which is told to answer one word.
// Continuous mode trusts the mic instead (trust: true): the user turned listening on to keep asking, and the check
// was dropping real requests (Neel, 2026-12-18: "sometimes messages in continuous mode don't send"; the logs showed
// the same request said three times, each check timing out at 2.5 s as a no). There only empty takes and filler
// ("um", "okay", "thanks") are left out. config.sessionCheck = true brings the side model back.
import { isCommand, isQuestion } from './voicecmd.mjs';

const FILLER = /^(?:u+h+|u+m+|h+m+|mm+|ah+|oh+|ok(?:ay)?|yeah|yep|yes|no|nope|right|sure|thanks|thank you|bye|hi|hello|huh|wow|cool|nice|lol|haha+)[.!?]*$/i;
const words = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean);
// Things said to a computer assistant about what's on screen, even without a command word.
const ABOUT_SCREEN = /\b(?:on (?:my|the|this) screen|this (?:page|window|tab|button|email|message|video|file)|in (?:this|the) (?:app|window|tab)|right here|over here)\b/i;

/** Said to Engine by name: "Engine, …", "hey Engine …", "okay Engine …", or "… , Engine" at the end. */
export function calledByName(text, { name = 'Engine', wake = '' } = {}) {
  const w = words(text);
  const names = [name, wake, 'engine'].filter(Boolean).map((n) => n.toLowerCase());
  return names.some((n) => w[0] === n || (['hey', 'ok', 'okay', 'yo', 'hi'].includes(w[0]) && w[1] === n) || (w.length > 1 && w.at(-1) === n));
}

/** 'yes' (for Engine), 'no' (not for it), or 'ask' (the side model decides). name: the look's name; wake: its wake name;
 * trust: everything but filler is for Engine (continuous mode). inCall: another app is recording from the mic (a
 * Discord or game voice chat, a meeting), so what's said is most likely for the people there: only what's said to
 * Engine by name is for it, whatever trust says. */
export function forMe(text, { name = 'Engine', wake = '', trust = false, inCall = false } = {}) {
  const t = String(text ?? '').trim();
  const w = words(t);
  if (!w.length || FILLER.test(t)) return 'no';
  if (inCall) return w.length > 1 && calledByName(t, { name, wake }) ? 'yes' : 'no';
  if (trust) return 'yes';
  const names = [name, wake, 'engine'].filter(Boolean).map((n) => n.toLowerCase());
  // Addressed by name ("Engine, …", "hey Engine …"): for it.
  if (names.some((n) => w[0] === n || (w[0] === 'hey' && w[1] === n) || (w[0] === 'ok' && w[1] === n))) return 'yes';
  if (isCommand(t)) return 'yes';
  if (ABOUT_SCREEN.test(t)) return 'yes';
  if (w.length < 3) return 'no';
  if (isQuestion(t)) return 'ask';
  return 'ask';
}

export const forMePrompt = (user, name) => `A voice assistant called ${name} runs on ${user}'s computer and hears everything said near it. It can click, type and open things on the screen, and answer questions. You get one thing that was just said. Decide whether it was said TO the assistant (a request, an instruction or a question for it) or not (talking to someone else, a phone or video call, the TV or a video playing, thinking out loud, singing). Answer with one word: yes or no.`;

/** The side model's answer, read loosely: true only for a clear yes. */
export const saidYes = (reply) => /^\W*yes\b/i.test(String(reply ?? '').trim());

// Said while Engine is working: a change of mind. 'stop' (just stop), 'change' (stop and do this instead), or null.
// A bare "no" isn't enough: in a session it is as likely said to someone else.
const STOP_ONLY = /^(?:(?:no+,? )?(?:stop|cancel|hold on|wait|never ?mind)(?: (?:it|that|now|please))?|that's enough)[.!]*$/i;
const CHANGE = /^(?:no+|nope|wait|actually|not that|wrong one|i meant|i mean|scratch that|oops|sorry)\b|\b(?:the other one|instead|not that one|i meant)\b/i;
export function redirect(text) {
  const t = String(text ?? '').trim();
  if (STOP_ONLY.test(t)) return 'stop';
  if (words(t).length >= 2 && CHANGE.test(t)) return 'change';
  return null;
}
