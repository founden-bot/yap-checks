const DEADLINES = Object.freeze({ booting: 30000, starting: 30000, recording: 310000,
  transcribing: 210000, preparing: 310000, delivering: 15000, cancelling: 5000,
  success: 10000, saved: 15000 });
function createStability({ now = () => performance.now(), wallNow = Date.now, recover, reclaim = () => {}, log = () => {}, totalMB = 16384 }) {
  let state = 'booting', since = now(), heartbeat = now(), recovery = null;
  let pressure = 0, thermal = 'unknown', memoryMB = 0, cpu = 0, suspended = false;
  let lowMemoryUntil = 0, lastIssue = null, disabled = false, restarts = [];
  let overBudgetSince = null, budgetRecoveryRequested = false;
  const memoryLimitMB = Math.min(3072, Math.max(1200, totalMB * 0.2));
  function incident(reason, hard = false) {
    if (disabled || recovery) return;
    lastIssue = { reason, at: wallNow(), state };
    if (/memory|gpu|renderer/.test(reason)) lowMemoryUntil = now() + 600000;
    log({ event: 'recovery', ...lastIssue, memoryMB, pressure, thermal });
    recovery = { since: now(), reason };
    if (hard) replace(reason);
    else recover({ reason, hard: false });
  }
  function replace(reason) {
    restarts = restarts.filter(at => now() - at < 60000);
    disabled = restarts.length >= 2;
    if (!disabled) restarts.push(now());
    log({ event: disabled ? 'recovery-paused' : 'renderer-replaced', reason, at: wallNow() });
    recovery = null; overBudgetSince = null; budgetRecoveryRequested = false; state = 'booting'; since = heartbeat = now();
    recover({ reason, hard: true, disabled });
  }
  return {
    state(value) {
      if (state !== value) { state = value; since = now(); }
    },
    pong() { heartbeat = now(); },
    progress(phase = 'preparing') { if (state === phase) since = now(); },
    recovered() { recovery = null; heartbeat = now(); },
    incident,
    sample(reading) {
      memoryMB = Math.round(reading.footprintMB || reading.residentMB || 0);
      cpu = Math.round(reading.cpu || 0);
      const previous = pressure;
      pressure = reading.pressure || 0;
      thermal = reading.thermal || 'unknown';
      if (disabled) return;
      if (pressure !== previous) log({ event: 'memory-pressure', pressure, at: wallNow(), memoryMB });
      if (pressure >= 4) lowMemoryUntil = now() + 600000;
      if (pressure > previous && pressure >= 2 && (pressure >= 4 || ['idle','success','saved','error','blocked'].includes(state))) reclaim({ force: pressure >= 4 });
      if (thermal === 'critical' && ['transcribing','preparing','delivering'].includes(state)) incident('thermal-pressure');
      if (memoryMB > memoryLimitMB) {
        if (overBudgetSince === null) {
          overBudgetSince = now();
          lowMemoryUntil = now() + 600000;
          log({ event: 'memory-reclaim', at: wallNow(), state, memoryMB, pressure });
          reclaim({ force: true });
        }
        if (!['starting','recording'].includes(state) && !budgetRecoveryRequested && now() - overBudgetSince >= 10000) {
          budgetRecoveryRequested = true;
          incident('memory-budget');
        }
        if (!['starting','recording'].includes(state) && now() - overBudgetSince >= 20000) replace('memory-budget');
      } else { overBudgetSince = null; budgetRecoveryRequested = false; }
    },
    tick() {
      if (disabled || suspended) return;
      if (recovery) { if (now() - recovery.since >= 5000) replace(recovery.reason); return; }
      const heartbeatLimit = state === 'booting' ? DEADLINES.booting : 20000;
      if (now() - heartbeat > heartbeatLimit) { incident('renderer-unresponsive', true); return; }
      if (DEADLINES[state] && now() - since >= DEADLINES[state]) incident('deadline-' + state);
    },
    suspend() { suspended = true; incident('sleep'); },
    resume() { suspended = false; heartbeat = now(); if (!recovery) incident('sleep'); },
    reset() { disabled = false; restarts = []; recovery = null; incident('manual-reset', true); },
    policy() { return { backend: totalMB < 12000 || pressure === 0 || pressure >= 4 || now() < lowMemoryUntil || ['serious','critical'].includes(thermal) ? 'wasm' : 'auto',
      blocked: disabled || pressure >= 4 || thermal === 'critical', paused: disabled, lastIssue }; },
    snapshot() { return { state, stateAgeMs: now() - since, heartbeatAgeMs: now() - heartbeat, memoryMB, memoryLimitMB,
      cpu, pressure, thermal, disabled, recovering: !!recovery, lastIssue }; },
  };
}
module.exports = { createStability, DEADLINES };
