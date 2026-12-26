// How long each stage takes, from the activity log: speech end to words, words to the request starting, the model's
// first output and first tool, the whole request, and each hands helper command. Save Diagnostics puts the table
// at the top of the report, so what to speed up next is plain at a glance.

const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };

/** Lines of the log → { stage: [ms, …] }. */
export function stageTimes(text) {
  const st = {};
  const add = (k, v) => { if (Number.isFinite(v) && v >= 0) (st[k] ??= []).push(v); };
  for (const line of String(text ?? '').split('\n')) {
    const m = /^\S+ (\w+) (\{.*\})\s*$/.exec(line);
    if (!m) continue;
    let d;
    try { d = JSON.parse(m[2]); } catch { continue; }
    if (m[1] === 'voice_final') add('speech end → words', d.ms);
    else if (m[1] === 'command') {
      // Asked (the last word, or Enter) to the first click, key, switch or app opened, by the lane that took it.
      if (d.acted != null) add(`asked → first action (${['instant', 'operator', 'assistant'].includes(d.lane) ? d.lane : 'other'})`, d.acted);
      add('waited its turn', d.waited);
    } else if (m[1] === 'operator_look') {
      add('operator: looking', d.seen);
      add('operator: model to its first words', d.firstText);
    } else if (m[1] === 'request_done') {
      add('words → request start', d.wait);
      add('request → first model output', d.first);
      add('request → first tool', d.firstTool);
      add('whole request', d.ms);
    } else if (m[1] === 'hands') add(`hands ${d.cmd}${d.served ? '' : ' (own process)'}`, d.ms);
    else if (m[1] === 'tool_done') add('tool run', d.ms);
    else if (m[1] === 'instant') add('instant command (no model)', d.ms);
    else if (m[1] === 'gpu_point') {
      // GPU mode (gpupoint.mjs): the picture, the on-device model, and both.
      add('GPU point: picture', d.capture);
      add('GPU point: model on the GPU', d.model);
      add('GPU point: whole', d.ms);
    }
  }
  return st;
}

/** A small table: stage, count, median, slowest tenth. '' when there's nothing timed. */
export function timingTable(text) {
  const st = stageTimes(text);
  const rows = Object.entries(st).map(([k, xs]) => `${k.padEnd(40)} ${String(xs.length).padStart(5)} ${String(pct(xs, 0.5)).padStart(8)} ${String(pct(xs, 0.9)).padStart(8)}`);
  return rows.length ? `${'stage'.padEnd(40)} ${'count'.padStart(5)} ${'median'.padStart(8)} ${'p90 ms'.padStart(8)}\n${rows.join('\n')}` : '';
}
