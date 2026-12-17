// Show-me mode, like Skydive's: "show me how to…", "where is…", "how do I…" about the screen gets Engine's drawing
// (an arrow or ring on the spot, short numbered labels for each step) and never a click: the user does it themselves.
const SHOW_ME = /^(?:(?:can you |could you |please )?show me (?:how|where|what|which)\b|where(?:'s| is| are| do i find| can i find)\b|how (?:do|can|would) i\b|teach me\b|walk me through\b|guide me\b|point (?:at|to|out)\b)/i;

/** Is this asking to be shown (pointed at), not to have it done? */
export const isShowMe = (text) => SHOW_ME.test(String(text ?? '').replace(/^\s*(?:hey |ok )?engine,?\s*/i, '').trim());

export const SHOW_ME_NOTE = 'Show-me request: they want to be shown, not to have it done. Point at it on screen with draw (an arrow or ring on the exact spot, and for several steps short numbered labels in order). Don\'t click, type or open anything; act_in_app is off for this request.';
export const SHOW_ME_REFUSAL = 'This is a show-me request: point at it with draw instead, and let them click it themselves.';

/** What a spoken answer shows beside Engine's cursor: its spoken sentences only (no voice cues, points, drafts or
 * code, which have their own card), cut to about 220 characters. '' when nothing is left. */
export function captionOf(reply) {
  const spoken = String(reply ?? '').split(/\n(?:- |> |```|Sources: )/)[0];
  const t = spoken.replace(/\[[^\]\n]{1,40}\]\s*/g, '').replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim();
  if (t.length <= 220) return t;
  const cut = t.slice(0, 220), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return end > 80 ? cut.slice(0, end + 1) : `${cut.replace(/\s+\S*$/, '')}…`;
}
