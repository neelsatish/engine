// How long each stage takes, from the activity log: speech end to words, words to the request starting, the model's
// first output and first tool, the whole request, and each hands helper command. Save Diagnostics puts the table
// at the top of the report, so what to speed up next is plain at a glance.

const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };

/** Lines of the log → { stage: [ms, …] }. */
export function stageTimes(text, report = null) {
  const st = {};
  const add = (k, v) => { if (Number.isFinite(v) && v >= 0) (st[k] ??= []).push(v); };
  for (const line of String(text ?? '').split('\n')) {
    const m = /^\S+ (\w+) (\{.*\})\s*$/.exec(line);
    if (!m) continue;
    let d;
    try { d = JSON.parse(m[2]); } catch { continue; }
    if (!d || typeof d !== 'object') continue;
    if (report) {
      const count = (key, n = 1) => report.counts.set(key, (report.counts.get(key) ?? 0) + n);
      if (['operator_ahead', 'ahead_reused', 'ahead_dropped', 'cache_warm', 'cache_warm_failed', 'session_check', 'stopped'].includes(m[1])) count(m[1]);
      if (m[1] === 'operator_look' && d.ahead == null) count('operator stream attempts');
      if (m[1] === 'command' && d.from === 'operator') count('operator handoffs');
      if (m[1] === 'request_done') {
        if (Number.isFinite(d.calls)) count('assistant calls', d.calls);
        for (const field of ['in', 'out', 'cacheRead', 'cacheWrite']) {
          if (Number.isFinite(d[field]) && d[field] > 0) count('reported assistant tokens ' + field, d[field]);
        }
      }
    }
    if (m[1] === 'voice_final') {
      add('speech end → words', d.ms); // legacy label: helper-reported release to final
      add('listening → first partial', d.firstPartial);
      add('listening → processing', d.release);
      add('listening → final', d.final);
    } else if (m[1] === 'voice_early') add('listening → early enqueue', d.commit);
    else if (m[1] === 'command') {
      add('command queue', d.waited);
      add('command total', d.ms);
      add('operator preflight (includes route)', d.preflight);
      add('operator route', d.route);
      add('assistant preparation', d.prepare);
      add('enqueue → helper dispatch', d.dispatch);
      if (report) {
        const lane = ['instant', 'operator', 'assistant', 'queue'].includes(d.lane) ? d.lane : 'other';
        const outcome = ['done', 'stopped', 'failed', 'unavailable', 'refused', 'unknown', 'dispatched'].includes(d.outcome) ? d.outcome : 'other';
        const key = lane + ' ' + outcome;
        report.counts.set(key, (report.counts.get(key) ?? 0) + 1);
        if (Number.isFinite(d.ms) && d.ms > (report.slow?.ms ?? -1)) report.slow = { ...d, key };
      }
    } else if (m[1] === 'operator_look') {
      add('operator observation', d.seen);
      add('operator first text', d.firstText);
      add('operator first action record', d.firstRecord);
      add('operator worker first response', d.start);
      add('operator stream', d.model);
      add('operator inside actions', d.act);
      add('operator stream + drain (elapsed)', d.ms);
      if (report && typeof d.request === 'string') {
        if (!report.looks.has(d.request)) report.looks.set(d.request, []);
        report.looks.get(d.request).push(d);
      }
    } else if (m[1] === 'cache_warm') add('cache warm', d.ms);
    else if (m[1] === 'request_done') {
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

// Stage clocks overlap. Print only known fields and numeric durations, never raw log records.
export function timingTable(text) {
  const report = { counts: new Map(), looks: new Map() };
  const st = stageTimes(text, report);
  const row = (label, ...cols) => label.padEnd(40) + cols.map((n) => String(n).padStart(9)).join('');
  const rows = Object.entries(st).map(([k, xs]) => row(k === 'speech end → words' ? 'helper processing → final' : k, xs.length, pct(xs, .5), pct(xs, .9), pct(xs, .95)));
  if (!rows.length) return '';
  rows.unshift(row('stage (ms, overlapping)', 'count', 'p50', 'p90', 'p95'));
  for (const [key, count] of report.counts) rows.push(key + ' × ' + count);
  const slow = report.slow;
  const fields = (d, keys) => keys.filter((k) => Number.isFinite(d[k])).map((k) => k + '=' + d[k]).join(' ');
  if (slow && typeof slow.request === 'string' && /^[a-z0-9]{6,12}-\d+$/.test(slow.request)) {
    rows.push('Slow run ' + slow.request + ' ' + slow.key + ' ' + fields(slow, ['take', 'ms', 'waited', 'preflight', 'route', 'prepare', 'dispatch']));
    for (const d of report.looks.get(slow.request) ?? []) {
      rows.push('  ' + fields(d, ['look', 'seen', 'start', 'firstText', 'firstRecord', 'model', 'act', 'ms', 'ran']) + (d.silent ? ' silent' : ''));
    }
  }
  return rows.join('\n');
}
