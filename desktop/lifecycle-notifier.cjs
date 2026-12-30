const fs = require('node:fs');

const HOUR = 3600000, PACING = 6 * HOUR, RECAP_MIN_WORDS = 50;

function fill(text, values) { return String(text).replace(/\{\{(\w+)\}\}/g, (match, key) => values[key] === undefined ? match : String(values[key])); }

function formatTryLeft(ms) { return Math.max(1, Math.ceil(ms / 60000)) + ' min'; }

function formatSaved(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return minutes + ' min';
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return rest ? hours + ' h ' + rest + ' min' : hours + ' h';
}

function when(at, now) {
  const date = new Date(at), today = new Date(now);
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
  const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(date) - day(today)) / 86400000);
  if (days === 0) return 'today at ' + time;
  if (days === 1) return 'tomorrow at ' + time;
  if (days > 1 && days < 7) return new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(date) + ' at ' + time;
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);
}

function weekStart(at) {
  const date = new Date(at);
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));
  return monday.getTime();
}

function accountMessage(access, copy, now, values = {}) {
  if (!access || !access.launched) return null;
  const app = copy.app, state = access.state, until = access.until;
  const base = { company: copy.company, freeDays: access.freeDays, trialDays: access.trialDays, device: values.device || 'Mac',
    freeUntil: until ? when(until, now) : '', trialEnd: until ? when(until, now) : '', periodEnd: until ? when(until, now) : '',
    planPrice: access.plan === 'year' ? access.yearly + ' a year' : access.monthly + ' a month', tryLeft: formatTryLeft(access.tryLeftMs || 0), tryUntil: access.tryUntil ? when(access.tryUntil, now) : '', ...values };
  const pick = id => app[id] && { ...app[id], title: fill(app[id].title, base), body: fill(app[id].body, base),
    action: app[id].action && { ...app[id].action, label: fill(app[id].action.label, base) } };
  if (state === 'trying' && access.store === 'app-store') return app.trying_store ? pick('trying_store') : null;
  if (state === 'trying') return access.tryUntil && app.trying_until ? pick('trying_until') : pick('trying');
  if (state === 'account_required') return pick('account_required');
  if (state === 'free') return until && until - now <= copy.freeEndingHours * HOUR ? pick('free_ending') : pick('free');
  if (state === 'free_ended') return pick('free_ended');
  if (state === 'trialing') return access.cancelAtEnd ? pick('cancel_scheduled') : until && until - now <= 3 * 24 * HOUR ? pick('trial_ending') : pick('trialing');
  if (state === 'active' && access.storePlan && app.active_store) return pick(access.storePlan.plan === 'lifetime' ? 'active_store_lifetime' : until ? 'active_store' : 'active_store_new');
  if (state === 'active') return access.cancelAtEnd ? pick('cancel_scheduled') : pick('active');
  if (state === 'payment_required') return pick('payment_required');
  if (state === 'expired') return pick('expired');
  return null;
}

function createLifecycleNotifier({ copy, file, notify, getAccess, getStats, statsBetween, busy = () => false, show = () => {}, device = 'Mac', rating = null, now = Date.now, timers = globalThis }) {
  let state = { shown: {}, lastAt: 0, milestone: null, week: null, reminders: true };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch {}
  let timer = null, disposed = false;
  const save = () => { try { fs.writeFileSync(file + '.tmp', JSON.stringify(state)); fs.renameSync(file + '.tmp', file); } catch {} };

  function post(kind, title, body, id = null, onClick = () => show('home')) {
    notify({ title, body, id, onClick });
    if (kind !== 'account') state.lastAt = now();
    save();
  }

  function check() {
    if (disposed) return;
    const at = now();
    const access = getAccess();
    if (access && state.reminders !== false && !busy()) {
      const message = accountMessage(access, copy, at, { device });
      if (message?.notify) {
        const key = message.id + ':' + (access.until || 'none');
        if (!state.shown[key]) {
          state.shown[key] = at;
          post('account', message.title, message.body, message.id);
        }
      }
    }
    const stats = getStats();
    if (stats) {
      const reached = copy.milestones.filter(m => stats.words >= m.words).map(m => m.words).pop() ?? 0;
      if (state.milestone === null) { state.milestone = reached; save(); }
      else if (reached > state.milestone && state.reminders !== false && !busy() && at - state.lastAt >= PACING) {
        state.milestone = reached;
        const milestone = copy.milestones.find(m => m.words === reached);
        post('milestone', fill(milestone.title, { company: copy.company }), fill(milestone.body, { company: copy.company, saved: formatSaved(stats.savedMs), shortcut: device === 'PC' ? 'your shortcut' : 'Fn' }));
      }
      if (rating && state.reminders !== false && !busy() && at - state.lastAt >= PACING) {
        const notice = rating.take(stats);
        if (notice) post('rating', notice.title, notice.body, 'rating', () => rating.open());
      }
    }
    const thisWeek = weekStart(at), recapFrom = new Date(thisWeek).setHours(9), lastWeek = weekStart(thisWeek - 1);
    if (state.week !== thisWeek && at >= recapFrom) {
      const last = statsBetween?.(lastWeek, thisWeek);
      if (!last || last.words < RECAP_MIN_WORDS) { state.week = thisWeek; save(); }
      else if (state.reminders !== false && !busy() && at - state.lastAt >= PACING) {
        state.week = thisWeek;
        post('recap', fill(copy.recap.title, { company: copy.company }), fill(copy.recap.body, { words: new Intl.NumberFormat().format(last.words), saved: formatSaved(last.savedMs) }));
      }
    }
  }

  const later = (fn, ms) => { const handle = timers.setTimeout(fn, ms); handle?.unref?.(); return handle; };
  function schedule() { timers.clearTimeout(timer); if (!disposed) timer = later(() => { check(); schedule(); }, HOUR); }

  return {
    check,
    start() { schedule(); later(check, 15000); },
    snapshot() { return { reminders: state.reminders !== false }; },
    setReminders(enabled) { state.reminders = !!enabled; save(); return true; },
    dispose() { disposed = true; timers.clearTimeout(timer); },
  };
}

module.exports = { createLifecycleNotifier, accountMessage, formatSaved, formatTryLeft, when, weekStart };
