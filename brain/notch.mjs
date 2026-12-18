// Where the agent appears (the panel's "Where I appear"): 'dock' (a small card above the pill bar, the default and
// what anything unknown falls back to; ui/overlay/dock.js), 'off' (beside the cursor), 'drop' (the capsule
// at the top of the screen, on every desktop) or, with a notched screen (a Mac), 'spread' (widening out of the notch);
// without one, 'spread' is the capsule. See ui/overlay/notch.js.
export const pickNotch = ({ notchScreen, pick }) => (pick === 'off' ? 'off' : pick === 'drop' || (pick === 'spread' && !notchScreen) ? 'drop' : pick === 'spread' ? 'spread' : 'dock');
