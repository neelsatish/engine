// Where the agent appears (the panel's "Where I appear"): 'off' (beside the cursor, the default), 'dock' (a small card
// above the pill bar; ui/overlay/dock.js), 'drop' (the capsule
// at the top of the screen, on every desktop) or, with a notched screen (a Mac), 'spread' (widening out of the notch);
// without one, 'spread' is the capsule. See ui/overlay/notch.js.
export const pickNotch = ({ notchScreen, pick }) => (pick === 'dock' ? 'dock' : pick === 'drop' || (pick === 'spread' && !notchScreen) ? 'drop' : pick === 'spread' ? 'spread' : 'off');
