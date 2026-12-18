import { Agent, now, wait } from './engine.mjs';
import { localPlan, requestedTarget, Workspace } from './workspace.mjs';

const simulated = { action: 500, tail: 200 };
const cases = [
  { name: 'Local typed', delay: {} },
  { name: 'Simulated typed', delay: simulated },
  { name: 'Simulated stable transcript', delay: simulated, interim: 'dispatch lake' },
  { name: 'Simulated corrected transcript', delay: simulated, interim: 'dispatch iris' },
  { name: 'Simulated moving control', delay: simulated, shuffle: true },
];

async function trial(mode, options) {
  const workspace = new Workspace(document.createElement('canvas'));
  let frame = workspace.snapshot();
  const activeTargets = [];
  const agent = new Agent({
    mode,
    plan: (frame, text, signal) => localPlan(frame, text, signal, options.delay),
    eligible: text => Boolean(requestedTarget(text)),
    execute(action, frame) {
      const result = workspace.execute(action, frame);
      if (result.status === 'applied') activeTargets.push(result.target);
      return result;
    },
  });
  function capture() {
    if (frame.revision !== workspace.revision) frame = workspace.snapshot();
    agent.observe(frame);
  }
  capture();
  const start = now();
  const timer = setInterval(capture, 1000 / 30);
  let shift;
  try {
    if (options.interim) {
      agent.preview(options.interim);
      await wait(180);
    } else {
      await wait(39);
    }
    if (options.shuffle) shift = setTimeout(() => workspace.shuffle(), 100);
    const appliedBeforeCommit = activeTargets.length !== 0;
    const result = await agent.commit('dispatch lake');
    const denied = options.shuffle && mode === 'sequential';
    const passed = !appliedBeforeCommit && (denied
      ? result.status === 'stale' && activeTargets.length === 0
      : result.status === 'applied' && activeTargets.length === 1 && activeTargets[0] === 'lake');
    return {
      case: options.name, mode, status: result.status, latencyMs: result.latency,
      appliedBeforeCommit, passed, elapsedMs: now() - start, stats: agent.stats,
    };
  } finally {
    clearInterval(timer);
    clearTimeout(shift);
    agent.reset();
  }
}

function percentile(sorted, fraction) {
  return sorted.length ? +sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(1) : null;
}

export async function benchmark(runs) {
  const trials = [];
  for (const options of cases) {
    for (let i = 0; i < runs; i++) {
      const modes = i % 2 ? ['pipeline', 'sequential'] : ['sequential', 'pipeline'];
      for (const mode of modes) trials.push(await trial(mode, options));
    }
  }
  const summary = [];
  for (const options of cases) {
    for (const mode of ['pipeline', 'sequential']) {
      const rows = trials.filter(row => row.case === options.name && row.mode === mode);
      const successes = rows.filter(row => row.status === 'applied').map(row => row.latencyMs).sort((a, b) => a - b);
      const sum = key => rows.reduce((total, row) => total + row.stats[key], 0);
      summary.push({
        case: options.name, mode, runs, applied: successes.length,
        p50Ms: percentile(successes, 0.5), p95Ms: percentile(successes, 0.95),
        underOneSecond: successes.filter(ms => ms < 1000).length,
        plannerRequests: sum('requests'), staleActions: sum('stale'),
        cancelledPlans: sum('aborted'), observedFrames: sum('observed'),
        replacedFrames: sum('superseded'),
        peakInFlight: Math.max(...rows.map(row => row.stats.peakInFlight)),
      });
    }
  }
  return {
    measuredAt: new Date().toISOString(), targetObserverFps: 30,
    simulatedActionMs: 500, simulatedTailMs: 200, interimLeadMs: 180, summary, trials,
  };
}
