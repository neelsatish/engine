// Engine’s V8 avatar uses the same drawing and pose interface as the other Sidekick looks.
(() => {
  const R = window.Jarvis;
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

  const LETTERS = {
    E: ['######', '##....', '##....', '#####.', '##....', '##....', '######'],
    N: ['##..##', '###.##', '######', '##.###', '##..##', '##..##', '##..##'],
    G: ['.####.', '##..##', '##....', '##.###', '##..##', '##..##', '.#####'],
    I: ['######', '..##..', '..##..', '..##..', '..##..', '..##..', '######'],
  };
  R.engineWordmark = Array.from({ length: 7 }, (_, row) =>
    [...'ENGINE'].map((letter) => LETTERS[letter][row].replaceAll('.', ' ')).join(' ')
  ).join('\n');

  // Two cylinder banks over the block, sampled into the Sidekick’s LED cells.
  const V8 = [
    '  +++++       +++++  ',
    ' +#####*     *#####+ ',
    '  *#####*   *#####*  ',
    '   *#####* *#####*   ',
    '    *####*+*####*    ',
    '     *#########*     ',
    '    +###########+    ',
    '   +####*+++*####+   ',
    '    *###*+ +*###*    ',
    '     +##*+++*##+     ',
    '      ++++++++      ',
  ];

  // Variants share the original reticle's pixel grid, center and pointing hotspot.
  const ICONS = {
    brackets: [
      ' ###     ### ',
      ' #         # ',
      ' #         # ',
      '             ',
      '     ...     ',
      '    . + .    ',
      '    .+++.    ',
      '    . + .    ',
      '     ...     ',
      '             ',
      ' #         # ',
      ' #         # ',
      ' ###     ### ',
    ],
    diamond: [
      '      +      ',
      '     # #     ',
      '    #   #    ',
      '   #     #   ',
      '  #   .   #  ',
      ' #   . .   # ',
      '+   . + .   +',
      ' #   . .   # ',
      '  #   .   #  ',
      '   #     #   ',
      '    #   #    ',
      '     # #     ',
      '      +      ',
    ],
    signal: [
      '             ',
      '   ##   ##   ',
      '  #       #  ',
      ' #   . .   # ',
      ' #  .   .  # ',
      '   .  +  .   ',
      ' +   +++   + ',
      '   .  +  .   ',
      ' #  .   .  # ',
      ' #   . .   # ',
      '  #       #  ',
      '   ##   ##   ',
      '             ',
    ],
  };
  R.engineIcons = ['jarvis', ...Object.keys(ICONS)];

  function variant(k, cx, cy, hx, hy, st) {
    const rows = ICONS[st.icon];
    if (!rows) return false;
    const { put, L } = k;
    const active = st.mode === 'think' || st.mode === 'listen' || st.mode === 'talk';
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        if (row[x] === ' ') continue;
        const beat = active && Math.sin(st.t * 7 - (x + y) * 0.28) > 0.25;
        const light = row[x] === '+' ? L : row[x] === '#' ? L - 1 : L - 2;
        put(cx + x - 6, cy + y - 6, Math.min(L, light + Number(beat)));
      }
    });
    if (hx == null || hy == null) return true;
    const dx = cx - hx, dy = cy - hy, n = Math.hypot(dx, dy) || 1;
    for (let i = 0; i <= 2; i++) put(hx + (dx / n) * i, hy + (dy / n) * i, i === 0 ? L : L - 1);
    return true;
  }

  // HUD glyphs for the blob's moments, drawn as read-outs beside the globe: heart, bolt, alarm, anger, flame.
  const GLYPH = {
    heart: ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'],
    bolt: ['...##', '..##.', '.##..', '#####', '..##.', '.##..', '##...'],
    excl: ['##', '##', '##', '##', '..', '##'],
    clock: ['..###..', '.#...#.', '#..#..#', '#..##.#', '#.....#', '.#...#.', '..###..'],
    anger: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
    flame: ['..#...', '..##..', '.###.#', '.#####', '######', '##.###', '#...##', '.####.'],
  };

  R.jarvis = {
    // Voice level: rises while it talks or hears you, settles to a slow breath otherwise.
    level(st) {
      const t = st.t;
      if (st.mode === 'talk' && st.voice != null) return clamp(0.3 + st.voice * 0.9, 0, 1); // the real voice
      if (st.mode === 'talk') return clamp(0.45 + 0.35 * Math.abs(Math.sin(t * 11.3)) * Math.abs(Math.sin(t * 2.9 + 1)) + 0.2 * Math.sin(t * 23), 0, 1);
      if (st.mode === 'listen') return clamp(st.heard ?? 0.35 + 0.3 * Math.abs(Math.sin(t * 4.1)), 0, 1);
      if (st.mode === 'think') return 0.25;
      return 0.12 + 0.05 * Math.sin(t * 1.4);
    },

    body(k, cx, cy, rad, st) {
      if (variant(k, Math.round(cx), Math.round(cy), null, null, st)) return;
      const { put, L } = k;
      const width = Math.max(9, Math.round(rad * 2));
      const height = Math.max(7, Math.round(width * 0.62));
      const active = st.mode === 'listen' || st.mode === 'talk';
      const lift = active ? this.level(st) : 0;
      const top = Math.round(cy - height / 2), left = Math.round(cx - width / 2);
      for (let y = 0; y < height; y++) {
        const row = V8[Math.floor(y * V8.length / height)];
        for (let x = 0; x < width; x++) {
          const char = row[Math.floor(x * row.length / width)];
          if (char === ' ') continue;
          const wave = Math.sin(x * 0.43 + y * 0.24 - st.t * 10) * lift;
          const level = char === '#' ? L - 1 : char === '*' ? L - 2 : 1;
          put(left + x, top + y + (wave > 0.72 ? -1 : 0), clamp(level + (wave > 0.28 ? 1 : 0), 1, L));
        }
      }
      if (st.mode === 'think') {
        const scan = Math.floor(st.t * 12) % width;
        put(left + scan, top + height + 2, L);
      }
    },

    // Cursor form: a HUD reticle round the body point (cx, cy), its lit heart in the middle and a tick at the
    // hotspot (hx, hy), where the arrow's tip would be. It holds still at rest (the native follower shows a still
    // picture of it while it follows); it turns while it thinks or talks.
    cursor(k, cx, cy, hx, hy, st) {
      if (variant(k, cx, cy, hx, hy, st)) return;
      const { put, L } = k, t = st.t, v = this.level(st), A = st.act;
      const busy = st.mode === 'think' || st.mode === 'talk' || st.mode === 'listen' || !!A;
      const spin = busy ? (st.spin = (st.spin ?? 0) + (st.mode === 'think' ? 2.4 : 0.9) * (st.dt ?? 0.016)) : (st.spin ?? 0);
      // Four ring arcs with gaps; the voice pushes them out a touch.
      const r = 4.6 + (st.mode === 'talk' || st.mode === 'listen' ? v * 1.1 : 0) + (A === 'hype' ? 0.8 * Math.abs(Math.sin(t * 6.5)) : 0);
      for (let i = 0; i < 64; i++) {
        if (((i + 4) % 16) < 3) continue;
        const a = (i / 64) * TAU + spin;
        put(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 3);
      }
      // Bracket ticks at the diagonals.
      for (let q = 0; q < 4; q++) {
        const a = q * (TAU / 4) + TAU / 8 - spin * 0.3;
        for (let d = 6.4; d <= 7.4; d += 0.5) put(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 2);
      }
      // The heart: a dot that closes to a line on a blink and dims asleep; a cross while it talks.
      const sleepy = st.sleepy > 0.5;
      if (sleepy) put(cx, cy, 2);
      else if (st.open < 0.35) { put(cx - 1, cy, L - 1); put(cx, cy, L); put(cx + 1, cy, L - 1); }
      else {
        put(cx, cy, L); put(cx + 1, cy, L - 1); put(cx - 1, cy, L - 1); put(cx, cy + 1, L - 1); put(cx, cy - 1, L - 1);
        if (st.mode === 'talk' && v > 0.55) for (const [dx, dy] of [[1, 1], [-1, -1], [1, -1], [-1, 1]]) put(cx + dx, cy + dy, 2);
      }
      // Dizzy: the heart wanders; happy: a little arc of light over it.
      if (st.happy > 0.5) for (let i = -2; i <= 2; i++) put(cx + i, cy - 2 - (Math.abs(i) === 2 ? 0 : 1), 3);
      // The hotspot: a short bright tick from the tip toward the ring, so it still reads as a pointer.
      const dx = cx - hx, dy = cy - hy, n = Math.hypot(dx, dy) || 1;
      for (let i = 0; i <= 2; i++) put(hx + (dx / n) * i, hy + (dy / n) * i, i === 0 ? L : L - 1);
      // Thinking: one bright dot chasing round the ring.
      if (st.mode === 'think') { const a = t * 5; put(cx + Math.cos(a) * r, cy + Math.sin(a) * r, L); }
    },

    // The blob's moments as HUD read-outs: a bracketed panel with the glyph, a pulsing ring and a short label.
    // Returns nothing; draws with put. gx, gy: the panel's bottom-centre cell.
    readout(k, gx, gy, icon, a, dur, small) {
      const { put, L } = k;
      const rows = GLYPH[icon];
      if (!rows) return;
      const sc = small ? 1 : 2, w = rows[0].length * sc, h = rows.length * sc;
      // Brackets fly out from the glyph and settle; they close again at the end.
      const open = smooth(a / 0.22) * (1 - smooth((a - (dur - 0.2)) / 0.2));
      if (open < 0.02) return;
      const pad = Math.round(2 + 2 * open), x0 = gx - Math.ceil(w / 2) - pad, x1 = gx + Math.floor(w / 2) + pad, y0 = gy - h - pad * 2, y1 = gy;
      const arm = Math.max(1, Math.round(3 * open));
      for (const [x, y, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) {
        for (let i = 0; i <= arm; i++) { put(x + dx * i, y, L - 1); put(x, y + dy * i, L - 1); }
      }
      // A scan line drops through the panel as it opens.
      if (a < 0.4) { const sy = Math.round(y0 + (y1 - y0) * (a / 0.4)); for (let x = x0 + 1; x < x1; x++) put(x, sy, 2); }
      // The glyph: hot cells, flickering in like a projector for its first moment.
      if (a > 0.12) rows.forEach((row, j) => {
        for (let i = 0; i < row.length; i++) if (row[i] === '#') {
          if (a < 0.3 && ((i * 7 + j * 3 + Math.floor(a * 40)) % 3) === 0) continue;
          for (let p = 0; p < sc; p++) for (let q = 0; q < sc; q++) put(gx - Math.ceil(w / 2) + i * sc + q, y0 + pad + j * sc + p, L);
        }
      });
      // A small bar under the panel fills over the moment, like a HUD timer.
      const fill = Math.round((x1 - x0 - 2) * clamp(a / dur, 0, 1));
      for (let x = 0; x <= x1 - x0 - 2; x++) put(x0 + 1 + x, y1 + 2, x <= fill ? 2 : 1);
    },
  };
})();
