import { CUE } from './speech.mjs';
import { EMOTES } from './reply.mjs';

// The setup guide's drawing showcase, and two small text helpers the chat uses.
// Older saved chats from the get-to-know-you chat (removed) start with this note; stripNote keeps it out of memory.
const NOTE = '[Getting to know you: a note from the app, not typed by the user]';

/** A chat turn as the memory pass reads it: the user's words without the app's note (the opener note has none). */
export const stripNote = (text) => {
  const t = String(text ?? '');
  if (!t.startsWith(NOTE)) return t;
  const i = t.indexOf('\n\n'), m = i < 0 ? null : /^[^\n]*? said: /.exec(t.slice(i + 2));
  return m ? t.slice(i + 2 + m[0].length) : '';
};

const TAGS = new RegExp(`\\[(?:${EMOTES.join('|')})\\]`, 'gi');
/** A reply as plain text: no body tags, no voice cues. */
export const plain = (reply) => String(reply ?? '').replace(TAGS, '').replace(CUE, '').replace(/[ \t]+/g, ' ').replace(/ ([,.!?])/g, '$1').trim();

// A fixed tour of what it can draw, one card per beat, played on the desktop while the guide shows a matching list.
// Hardcoded content (no model call), plain draw beats. The last beat only wraps up.
export const SHOWCASE = ['web', 'graph', 'timeline', 'list'];
const savings = (rate) => Array.from({ length: 16 }, (_, i) => [i * 2, Math.round(1000 * (1 + rate) ** (i * 2))]);
export function showcaseBeats(name, me = 'Engine') {
  const beats = [
    { say: `[warm] Here's a quick look at what I can do, ${name}. First, I can search the web for you.`, marks: [{ kind: 'card', title: 'web search', heading: 'How tall is Everest?', text: '8,849 metres. China and Nepal agreed on that height together in 2020.', sources: [{ name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Mount_Everest' }, { name: 'BBC', url: 'https://www.bbc.com/news/world-asia-55218208' }] }] },
    { say: 'I can turn numbers into graphs, like how saving grows.', marks: [{ kind: 'graph', title: '$1,000 over 30 years', x_range: [0, 30], plots: [{ points: savings(0.07), tone: 'accent', label: 'at 7%' }, { points: savings(0), tone: 'amber', label: 'under the bed' }] }] },
    { say: 'Timelines, so history makes sense.', marks: [{ kind: 'timeline', title: 'the space race', events: [{ when: '1957', text: 'Sputnik' }, { when: '1961', text: 'First person in space' }, { when: '1969', text: 'Moon landing' }, { when: '1998', text: 'Space station' }] }] },
    { say: "I'll plan things with you and keep you on track.", marks: [{ kind: 'list', title: 'this week', items: ['Finish the slides by Thursday', 'Call the dentist', 'Gym on Monday and Wednesday'] }] },
    { say: `[bright] That's a taste. Ask ${me} for any of it, any time.`, marks: [{ kind: 'emote', name: 'hype' }] },
  ];
  return beats.map((b) => ({ ...b, say: b.say.slice(0, 240) }));
}
