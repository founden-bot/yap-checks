(() => {
  const api = window.historyAPI;
  const make = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
  const keysOf = keys => { const row = make('span', '', 'recorder-keys'); row.append(...keys.map(key => make('kbd', key))); return row; };
  const RECHECK_MS = 1500, RECHECKS = 400;
  const SILENT_MS = 8000;
  let active = null;
  let revision = 0;
  window.keyRecorderRevision = () => revision;
  api.onShortcutCandidate?.(candidate => active?.candidate(candidate));
  api.onShortcutKeys?.(pressed => active?.pressed(pressed));
  api.onShortcutMissed?.(notice => active?.missed(notice));
  window.addEventListener('blur', () => active?.away());
  window.addEventListener('focus', () => active?.back());
  window.addEventListener('pointerdown', event => { if (active?.phase === 'away' && !event.target?.closest?.('button')) active.back(); });

  window.createKeyRecorder = function createKeyRecorder(root, { onChange = () => {}, status = () => null, patient = false } = {}) {
    const view = { phase: 'closed', kind: 'hold', keys: [], notice: null, saved: null };
    let proofs = 0;
    const name = () => status()?.name || 'Yap', next = () => { revision++; return ++turn; };
    let turn = 0, silent = null, recheck = null, rechecks = 0, taken = null, awaiting = false;
    const pc = () => status()?.platform === 'win32';
    const stopWaiting = () => { clearInterval(recheck); recheck = null; taken = null; };
    const set = change => { Object.assign(view, change); const drawn = render(); onChange(view); if (drawn) reveal(); };
    function reveal() {
      if (view.phase === 'closed' || patient && view.phase === 'proving' && view.saved.unchanged) return;
      root.scrollIntoView({ block: 'nearest' });
      if (!note.hidden) note.scrollIntoView({ block: 'nearest' });
    }
    function hush() { clearTimeout(silent); silent = null; }
    function listenForSilence() {
      hush();
      silent = setTimeout(() => { if (view.phase !== 'listening' || view.keys.length || view.notice) return; void api.shown?.('key-silent'); set({ notice: { reason: 'silent', quiet: true, title: 'Nothing heard yet',
        text: pc() ? 'Keys your keyboard handles itself, such as its Fn key, never reach Windows. Press another key.' : 'Some keys never leave the keyboard, such as a macro key or the Fn key of a keyboard not made for a Mac. Press another key.' } }); }, SILENT_MS);
    }
    async function open(kind = 'hold', notice = null) {
      const mine = next();
      active?.close !== close && active?.close();
      active = self; stopWaiting(); hush();
      set({ phase: 'starting', kind, keys: [], notice, saved: null });
      let answer;
      try { answer = await api.captureShortcut(kind); } catch { answer = null; }
      if (mine !== turn) return;
      if (!answer?.ok) { set({ phase: 'blocked', notice: answer?.title ? answer : { title: name() + ' isn’t hearing your keyboard', text: 'Close this window, open it again and try once more.' } }); return; }
      set({ phase: 'listening', notice: notice ?? answer.notice ?? null });
      listenForSilence();
    }
    async function close(byHand = false) {
      if (view.phase === 'closed') return;
      const from = view.phase;
      next(); stopWaiting(); hush(); if (active === self) active = null;
      set({ phase: 'closed', keys: [], notice: null, saved: null, closed: byHand ? from : null });
      try { await api.captureShortcut(false); } catch { /* it ends by itself */ }
    }
    function pressed({ keys = [] } = {}) {
      if (view.phase !== 'listening') return;
      hush();
      if (keys.length) stopWaiting();
      set({ keys, notice: keys.length ? null : view.notice });
    }
    function missed(notice) { if (view.phase === 'listening' && notice) { hush(); set({ keys: [], notice }); } }
    async function choose(candidate, extra = {}) {
      const mine = next(); hush(); stopWaiting();
      set({ phase: 'saving', notice: null });
      let result;
      try { result = await api.changeShortcut({ ...candidate, ...extra }); } catch { result = null; }
      if (mine !== turn) return;
      if (result?.ok) return prove(result);
      if (result?.reason === 'superseded') return;
      if (['busy', 'disk'].includes(result?.reason) || !result) { set({ phase: 'blocked', keys: [], notice: result ?? { title: 'The key could not be saved', text: 'Your previous key still works. Try again.' } }); return; }
      set({ phase: 'listening', keys: [], notice: { ...result, candidate } });
      if (result.waits) wait(candidate);
    }
    function wait(candidate) {
      taken = candidate; rechecks = 0;
      recheck = setInterval(async () => {
        if (taken !== candidate || ++rechecks > RECHECKS) { stopWaiting(); return; }
        const mine = turn;
        let result; try { result = await api.changeShortcut({ ...candidate, recheck: true }); } catch { return; }
        if (mine !== turn || taken !== candidate || !result?.ok) return;
        next(); stopWaiting(); void prove(result);
      }, RECHECK_MS);
    }
    async function check({ explicit = false } = {}) {
      const s = status(); if (!s) return;
      active?.close !== close && active?.close();
      active = self; view.kind = 'hold';
      await prove({ keys: s.hotkeyKeys, name: s.hotkeyName, unchanged: true, passive: patient && !explicit });
    }
    async function reset() {
      active = self; view.kind = 'hold';
      let result; try { result = await api.changeShortcut('default'); } catch { result = null; }
      if (result?.ok) await prove(result);
      else set({ phase: 'blocked', keys: [], notice: result?.title ? result : { title: 'The key could not be saved', text: 'Your previous key still works. Try again.' } });
    }
    async function prove(result) {
      proofs = 0;
      const mine = next(); stopWaiting(); hush();
      if (view.kind === 'lock') { active = null; set({ phase: 'proved', keys: [], notice: null, saved: result }); return; }
      set({ phase: 'proving', keys: [], notice: null, saved: result });
      if (!document.hasFocus()) return;
      await listenForProof(mine);
    }
    async function listenForProof(mine = turn) {
      awaiting = false;
      const mode = view.saved?.passive ? 'test-passive' : 'test';
      let answer; try { answer = await api.captureShortcut(mode); } catch { answer = null; }
      if (mine !== turn) return;
      if (!answer?.ok) set({ phase: 'unproved', notice: answer?.title ? answer : null });
      else awaiting = true;
    }
    function follow(s) {
      if (view.notice?.reason === 'busy' && s.dictating === false && document.hasFocus()) {
        if (view.phase === 'blocked') { void open(view.kind); return; }
        if (view.phase === 'unproved') { void prove(view.saved); return; }
      }
      if (view.phase === 'proving') {
        if (s.shortcutTest === 'detected') { next(); active = null; set({ phase: 'proved', notice: null }); }
        else if (s.shortcutTest === 'not-detected') {
          const mine = next();
          if (patient && ++proofs < 30) { set({ notice: { quiet: true, title: 'Nothing heard yet', text: 'Did you press ' + view.saved.name + '? Then another app takes it first: choose another key.' } }); if (document.hasFocus()) void listenForProof(mine); }
          else set({ phase: 'unproved', notice: null });
        }
        else if (awaiting && s.shortcutTest === 'idle' && !s.shortcutCapture) {
          awaiting = false; const mine = turn;
          setTimeout(() => { if (mine === turn && view.phase === 'proving' && !awaiting && document.hasFocus()) void listenForProof(mine); }, 1000);
        }
      } else if (view.phase === 'listening' && !s.shortcutCapture && !s.appStore) { hush(); set({ phase: 'away', keys: [] }); }
      if (view.phase !== 'closed' && render()) reveal();
    }
    function away() {
      if (!['starting', 'listening'].includes(view.phase)) return;
      next(); hush();
      set({ phase: 'away', keys: [] });
      void api.captureShortcut(false).catch(() => {});
    }
    function back() {
      if (view.phase === 'away') { const { notice, kind } = view, waiting = taken; void open(kind, notice).then(() => { if (waiting && view.phase === 'listening') wait(waiting); }); }
      else if (view.phase === 'proving') void listenForProof();
      else if (status()) follow(status());
    }
    async function candidate(value) {
      if (!value) { void leave(); return; }
      if (view.phase === 'listening' && value.kind === view.kind) await choose(value);
    }
    const leave = () => patient && ['starting', 'listening', 'saving', 'away', 'blocked'].includes(view.phase) ? check() : close(true);
    function button(label, run, main = false) { const el = make('button', label, main ? 'primary-action' : ''); el.type = 'button'; el.onclick = run; return el; }
    async function openPlace(kind) { try { if (await api.permission(kind) === false) throw new Error(); } catch { window.appFeedback?.('Could not open System Settings. Follow the path written here.', true); } }
    const slot = make('div', '', 'recorder-slot'), note = make('div', '', 'recorder-notice'), row = make('div', '', 'actions recorder-actions');
    slot.setAttribute('aria-live', 'polite'); note.setAttribute('role', 'alert');
    root.classList.add('key-recorder'); root.append(slot, note, row);
    let drawn = '';
    function render() {
      const { phase, kind, keys, notice, saved } = view, s = status() || {};
      const says = JSON.stringify([phase, kind, keys, notice, saved, s.name, s.platform, s.appStore, s.shortcutRemote, s.remoteKeyHere]);
      if (says === drawn) return false;
      drawn = says;
      root.hidden = phase === 'closed'; root.dataset.phase = phase;
      if (phase === 'closed') return true;
      const saying = { starting: 'One moment…', listening: kind === 'lock' ? 'Press the key for hands-free' : s.appStore ? 'Hold ⌃, ⌥ or ⌘ and press a key' : 'Press the key or keys you want', saving: 'Checking…', away: 'Click this window to go on', blocked: '' }[phase];
      slot.hidden = phase === 'blocked';
      if (keys.length) slot.replaceChildren(keysOf(keys));
      else if (phase === 'proving') slot.replaceChildren(keysOf(saved.keys), make('span', (saved.unchanged ? '' : 'Saved. ') + 'Press it once to check it.', 'recorder-line'));
      else if (phase === 'proved') slot.replaceChildren(keysOf(saved.keys), make('span', kind === 'lock' ? '✓ Saved. Press it while you hold your dictation key.' : '✓ It works. Hold it to talk.', 'recorder-line recorder-done'));
      else if (phase === 'unproved') slot.replaceChildren(keysOf(saved.keys), make('span', (saved.unchanged ? '' : 'Saved, but ') + name() + ' didn’t hear it.', 'recorder-line'));
      else slot.replaceChildren(make('span', saying, 'recorder-line'));
      const remote = phase === 'listening' && s.shortcutRemote && kind === 'hold' && !notice ? { quiet: true, title: 'You are on this Mac through ' + s.shortcutRemote,
        text: s.remoteKeyHere ? 'Press Fn on the Mac you type on: its ' + name() + ' sends it here.' : s.shortcutRemote + ' doesn’t pass Fn on. Press another key or keys together.' } : null;
      const after = saved?.note && ['proving', 'proved'].includes(phase) ? { quiet: true, text: saved.note } : null;
      const unheard = phase === 'unproved' && !notice ? { title: 'No press arrived in 10 seconds', text: 'Did you press ' + saved.name + '? Then another app takes it first. Change it in that app or quit it, or choose other keys.' } : null;
      const shown = notice ?? remote ?? unheard ?? after;
      note.hidden = !shown; note.dataset.tone = shown?.quiet ? 'quiet' : 'warn';
      const parts = [];
      if (shown?.title) parts.push(make('strong', shown.title));
      if (shown?.text) parts.push(make('p', shown.text));
      note.replaceChildren(...parts);
      const actions = [];
      if (notice?.action === 'accessibility') actions.push(button('Open Accessibility settings', () => void openPlace('accessibility'), true));
      if (notice?.action === 'keyboard-shortcuts') actions.push(button('Open Keyboard Shortcuts', () => void openPlace('keyboard-shortcuts'), true));
      if (notice?.canTake && notice.candidate) actions.push(button('Use it for ' + name() + ' anyway', () => void choose(notice.candidate, { anyway: true })));
      if (phase === 'blocked') actions.push(button('Try again', () => void open(kind)));
      if (phase === 'unproved') actions.push(button('Check again', () => { set({ phase: 'proving', notice: null }); active = self; void listenForProof(next()); }, true));
      if (['proving', 'proved', 'unproved'].includes(phase)) actions.push(button(kind === 'lock' ? 'Choose another key' : 'Choose other keys', () => void open(kind)));
      actions.push(button(phase === 'proved' ? 'Done' : 'Cancel', () => void leave()));
      if (phase === 'proving') actions.at(-1).textContent = saved.unchanged && !patient ? 'Cancel' : patient && saved.unchanged ? 'Keep ' + saved.name : 'Skip';
      row.replaceChildren(...actions);
      return true;
    }
    const self = { open, check, reset, close, pressed, missed, candidate, away, back, follow, choose, get phase() { return view.phase; }, get kind() { return view.kind; } };
    render();
    return self;
  };
  const SYMBOLS = [['ctrlKey', '⌃', 1 << 18], ['altKey', '⌥', 1 << 19], ['shiftKey', '⇧', 1 << 17], ['metaKey', '⌘', 1 << 20]];
  const held = event => SYMBOLS.reduce((flags, [name, , bit]) => event[name] ? flags | bit : flags, 0);
  let most = 0;
  const listens = () => window.yapStoreEdition === true && active?.phase === 'listening';
  window.addEventListener('keydown', event => {
    if (!listens()) return;
    event.preventDefault(); event.stopPropagation();
    if (event.repeat) return;
    if (event.code === 'Escape') { most = 0; void active.close(); return; }
    const flags = event.code === 'Fn' ? 1 << 23 : held(event);
    if (event.code === 'Fn' || /^(Shift|Control|Alt|Meta)(Left|Right)$/.test(event.code)) { most |= flags; active.pressed({ keys: SYMBOLS.filter(([, , bit]) => most & bit).map(([, symbol]) => symbol).concat(event.code === 'Fn' ? 'Fn' : []) }); return; }
    most = 0;
    void active.choose({ kind: 'hold', flags, code: event.code });
  }, true);
  window.addEventListener('keyup', event => {
    if (!listens() || !most || held(event)) return;
    const flags = most; most = 0;
    void active.choose({ kind: 'hold', flags, code: 'ControlLeft' });
  }, true);
})();
