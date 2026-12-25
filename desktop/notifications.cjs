function createNotifications({ native, changed, now = Date.now, report = console.error }) {
  let state = { permission: 'unknown', alerts: false, error: '' }, checked = -Infinity, pending = null;
  function refresh(request = false) {
    if (pending) return pending;
    if (!request && now() - checked < 2000) return Promise.resolve(state);
    pending = Promise.resolve().then(() => native.get(request)).then(value => {
      const previous = JSON.stringify(state); state = value; checked = now();
      if (JSON.stringify(state) !== previous) changed();
      return state;
    }).catch(error => {
      report('Notification permissions unavailable:', error?.message || String(error));
      state = { permission: 'unknown', alerts: false, error: 'Could not read notification settings.' }; checked = now();
      changed(); return state;
    }).finally(() => { pending = null; });
    return pending;
  }
  return { snapshot: () => ({ ...state }), refresh };
}
module.exports = { createNotifications };
