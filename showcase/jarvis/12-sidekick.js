// The chosen sidekick: the LED matrix dither blob, without the drips, with the agent layer on top.
Jarvis.register(Jarvis.ditherKit({
  id: 'sidekick', label: 'Engine', form: 'cursor', matrix: true, pixel: 1.3, glow: 0.55, speed: 80,
  pal: [[14, 12, 21], [58, 53, 102], [111, 127, 196], [142, 144, 245], [214, 210, 255]],
  plugin: (kit) => Jarvis.agentPlugin?.(kit) ?? null,
}));
