const api = window.historyAPI;
const $ = id => document.getElementById(id);
let activeSection = 'home', offset = 0, loading = false, refreshPending = false;
let shortcutEditing = false, shortcutSaving = false, shortcutStarting = false, currentShortcutName = '';
let statusRequest = 0, shortcutRevision = 0;
let speechStatus = null;
const renderProgress = window.renderTaskProgress;
const { speechProgress } = window.taskProgressModel;
let feedbackTimer, historyQuery = '', appStatusFailed = false;
const historyRows = new Map(), actionBusy = new WeakSet(), feedbackTimers = new WeakMap();
const sectionScroll = {};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function feedback(message, error = false) {
  clearTimeout(feedbackTimer);
  $('action-message').textContent = message;
  $('action-feedback').dataset.error = String(error); $('action-feedback').classList.remove('leaving'); $('action-feedback').hidden = false;
  if (!error) feedbackTimer = setTimeout(hideFeedback, 5000);
}
function hideFeedback() {
  clearTimeout(feedbackTimer);
  const box = $('action-feedback');
  if (box.hidden || reducedMotion.matches) { box.hidden = true; return; }
  box.classList.add('leaving');
  feedbackTimer = setTimeout(() => { box.hidden = true; box.classList.remove('leaving'); }, 180);
}
function announce(message) {
  $('announcer').textContent = '';
  requestAnimationFrame(() => { $('announcer').textContent = message; });
}
window.appFeedback = feedback;
$('feedback-dismiss').onclick = hideFeedback;
const PENDING_DELAY = 300, PENDING_MIN = 500, DONE_HOLD = 1800;
function reserveWidth(button, labels) {
  const text = button.textContent;
  let widest = 0;
  for (const label of labels) {
    if (!label) continue;
    button.textContent = label;
    widest = Math.max(widest, button.getBoundingClientRect().width);
  }
  button.textContent = text;
  if (widest) button.style.minWidth = Math.ceil(widest) + 'px';
}
async function runAction(button, labels, action) {
  if (actionBusy.has(button)) return;
  actionBusy.add(button); clearTimeout(feedbackTimers.get(button));
  const swap = button.classList.contains('swap-button');
  const original = swap ? '' : labels.reset || (button.dataset.feedback === 'success' ? button.dataset.idleLabel : '') || button.textContent;
  const show = (state, text) => { if (swap) button.dataset.state = state; else button.textContent = text; };
  if (!swap) { button.dataset.idleLabel = original; reserveWidth(button, [original, labels.done, labels.retry]); }
  delete button.dataset.feedback; show('idle', original); button.setAttribute('aria-disabled', 'true');
  let pendingSince = 0, ok = false;
  const pendingTimer = setTimeout(() => { pendingSince = performance.now(); button.setAttribute('aria-busy', 'true'); show('pending', labels.pending || original); }, PENDING_DELAY);
  try { const result = await action(); ok = result !== false && result != null; } catch { ok = false; }
  clearTimeout(pendingTimer);
  if (pendingSince) await wait(Math.max(0, PENDING_MIN - (performance.now() - pendingSince)));
  actionBusy.delete(button); button.removeAttribute('aria-busy'); button.removeAttribute('aria-disabled');
  if (!ok) { show('idle', labels.retry || original); feedback(labels.failure, true); return false; }
  button.dataset.feedback = 'success'; show('done', labels.done || original);
  if (labels.success) (labels.inline ? announce : feedback)(labels.success);
  feedbackTimers.set(button, setTimeout(() => { delete button.dataset.feedback; show('idle', original); }, DONE_HOLD));
  return true;
}
const ICON_PATHS = {
  copy: ['M10 8h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z', 'M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2'],
  check: ['m5 12.5 4.5 4.5L19 7.5'],
  trash: ['M4 7h16', 'M18 7v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7', 'M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2', 'M10 11v6', 'M14 11v6'],
  transcribe: ['M4 7h16', 'M4 12h16', 'M4 17h10'],
};
function icon(name, className) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); if (className) svg.setAttribute('class', className);
  for (const d of ICON_PATHS[name]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d); if (name === 'check') path.setAttribute('pathLength', '1');
    svg.append(path);
  }
  return svg;
}
function swapButton(className, glyph, labels) {
  const button = document.createElement('button'), icons = document.createElement('span'), texts = document.createElement('span');
  button.className = 'swap-button ' + className; button.dataset.state = 'idle';
  icons.className = 'swap-icon'; texts.className = 'swap-labels';
  const idle = icon(glyph), spinner = document.createElement('span'), check = icon('check', 'swap-check');
  idle.dataset.for = 'idle'; spinner.dataset.for = 'pending'; check.dataset.for = 'done';
  spinner.className = 'swap-spinner'; spinner.append(document.createElement('i'));
  icons.append(idle, spinner, check);
  const byText = new Map();
  for (const state of ['idle', 'pending', 'done']) {
    const text = labels[state] || labels.idle;
    if (!byText.has(text)) { const span = document.createElement('span'); span.textContent = text; byText.set(text, span); texts.append(span); }
    const span = byText.get(text); span.dataset.for = ((span.dataset.for || '') + ' ' + state).trim();
  }
  button.append(icons, texts);
  return button;
}
async function confirmAction(title, detail, label) {
  const dialog = $('confirm-action'); if (dialog.open) return false;
  $('confirm-heading').textContent=title; $('confirm-detail').textContent=detail; $('confirm-submit').textContent=label;
  dialog.returnValue='cancel';
  return new Promise(resolve=>{dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true});dialog.showModal();});
}
const statusLabels = { inserted:'Inserted', sent:'Sent to editor', copied:'Copied', 'permission-required':'Permission needed', 'focus-changed':'App or cursor changed', 'accessibility-unavailable':'Editor did not respond', 'shortcut-held':'Shortcut still held', 'protected-field':'Protected field', 'partially-sent':'Partly inserted', saved:'Saved', kept:'Kept in History', recording:'Recording in progress', 'audio-saved':'Not transcribed yet', 'unsupported-field':'Editor unavailable', 'no-text-field':'No text field', unavailable:'Insertion unavailable' };
function navigate(section) {
  if (section === 'subscription') section = 'activation';
  if (!['home','history','words','settings','activation'].includes(section)) return;
  if (section !== 'words') endCorrection();
  const main=document.querySelector('main');sectionScroll[activeSection]=main.scrollTop;
  activeSection = section;
  if (section !== 'settings') void cancelShortcut();
  document.querySelectorAll('.section').forEach(view => view.hidden = view.id !== section);
  placeSignup();
  if (section === 'home') focusSignup();
  document.querySelectorAll('nav button').forEach(button => { const selected = button.dataset.section === section; button.classList.toggle('selected', selected); button.setAttribute('aria-current', selected ? 'page' : 'false'); });
  $('section-label').textContent = {home:'Overview',history:'History',words:'Words',settings:'Settings',activation:'Account'}[section];
  main.scrollTop=sectionScroll[section] || 0;
  if (section === 'history') void load(true);
  if (section === 'words') void loadWords();
  if (section === 'settings') void api.update('refresh').catch(() => {});
  void status();
  if (section === 'activation') {
    $('subscription').scrollIntoView({ block: 'center' });
    $('subscription').focus({ preventScroll: true });
  }
}
async function status() {
  const request = ++statusRequest, revision = shortcutRevision;
  try {
    const s = await api.status(); if (!s) throw new Error();
    if (request !== statusRequest || revision !== shortcutRevision) return;
    if (appStatusFailed) { appStatusFailed=false; $('app-notice').textContent=''; }
    document.title = s.name; $('brand-name').textContent = s.name; $('version').textContent = 'Version ' + s.version;
    currentShortcutName = s.hotkeyName;
    speechStatus = s;
    renderSpeechProgress(s);
    renderStats(s.stats);
    renderRating(s);
    applyEdition(s);
    renderUpdate(s);
    renderSubscription(s.subscription, s);
    renderOverviewAccess(s.subscription, s.lifecycle);
    renderLifecycle(s.lifecycle);
    renderStartup(s.startup);
    renderLanguages(s.dictationLanguages, s.name);
    const punctuation = $('punctuation-toggle');
    punctuation.setAttribute('aria-checked', String(s.spokenPunctuation === true));
    if (!actionBusy.has(punctuation)) punctuation.textContent = s.spokenPunctuation ? 'On' : 'Off';
    renderSpeechMike(s.speechMike);
    renderSisterApps(s);
    window.renderSetupGuide?.(s);
    renderSetupRecovery(s);
    if (shortcutEditing === 'hold' && s.shortcutCapture === 'hold' && s.shortcutRemote) $('shortcut-feedback').textContent = s.remoteKeyHere
      ? 'You are on this Mac through ' + s.shortcutRemote + '. Press Fn on the Mac you type on: its Yap sends it here. Escape cancels.'
      : 'You are on this Mac through ' + s.shortcutRemote + ', which cannot pass Fn on from the keyboard you type on. Press a modifier or a key combination. Escape cancels.';
    if (shortcutEditing && !s.shortcutCapture && !shortcutSaving && !shortcutStarting) { const testing = shortcutEditing === 'test'; setShortcutEditing(false); if (!testing) $('shortcut-feedback').textContent='Key capture ended. Choose Change key to try again, or use the alternative below.'; }
    if (!shortcutEditing) { $('shortcut-record').textContent = s.hotkey; $('lock-record').textContent = s.lockKey; }
    $('shortcut-overview').setAttribute('aria-label', 'Change shortcut: ' + s.hotkeyName);
    $('overview-keys').replaceChildren(...s.hotkeyKeys.map(key => { const el = document.createElement('kbd'); el.textContent = key; return el; }));
    const speechAvailable = ['ready', 'idle'].includes(s.speech);
    const ready = s.microphone === 'granted' && s.accessibility && speechAvailable && s.shortcutRegistered && !s.shortcutIssue && !s.secureInputBlocksShortcut;
    let heading = ready ? 'Ready to dictate' : 'Finish your setup';
    if (ready && !s.firstDictationDone && s.setupGuide?.some(step => step.id === 'practice')) heading = 'Say your first sentence';
    if (s.firstDictationRecoveryId) heading = 'Recover your first sentence';
    if (s.subscription?.allowed === false) heading = s.subscription.state === 'account_required' ? 'Welcome to ' + s.name : s.subscription.recordingPrompt.title;
    $('overview-heading').textContent = heading;
    const live = s.longRecording ? 'Long recording' : s.recording === 'recording' ? 'Listening' : ['transcribing','delivering'].includes(s.recording) ? 'Finishing' : s.microphone !== 'granted' || !s.accessibility ? 'Setup not finished' : speechAvailable ? 'Ready' : s.speech === 'error' ? 'Try again' : 'Getting ready';
    $('live-status').textContent = s.subscription?.allowed === false ? s.subscription.recordingPrompt.title : !s.shortcutRegistered || s.shortcutIssue || s.secureInputBlocksShortcut ? 'Check keyboard access' : live;
    renderShortcutHealth(s);
    $('fix-latest').hidden = !s.firstDictationDone || s.subscription?.allowed === false;
    $('history-count').textContent = new Intl.NumberFormat().format(s.totalDictations);
    $('visibility-summary').textContent = s.overlay.hidden ? s.overlay.hiddenUntil === null ? 'Idle microphone hidden indefinitely.' : 'Idle microphone hidden until ' + new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(s.overlay.hiddenUntil) + '.' : 'Idle microphone visible near the bottom of your screen.';
    $('show-microphone').hidden = !s.overlay.hidden;
    reportShown(s);
    return s;
  } catch {
    if (request !== statusRequest || revision !== shortcutRevision) return;
    appStatusFailed=true;
    $('app-notice').textContent = 'Could not check app status. Return to this window to retry.';
  }
}
const onScreen = {};
function reportShown(s) {
  const inView = id => document.visibilityState === 'visible' && $(id).getClientRects().length > 0;
  const now = { account: ['account_required', 'trying'].includes(s.subscription?.state) && inView('account-signup'),
    'repeat-form': !!s.subscription?.trialArm && !s.subscription.codeEmail && inView('signup-email-form'),
    reminder: s.subscription?.state === 'free' && inView('access-line') && $('access-line').dataset.tone === 'warning',
    gate: s.subscription?.state === 'free_ended' && inView('access-gate-plan') };
  for (const kind of Object.keys(now)) { if (now[kind] && !onScreen[kind]) void api.shown?.(kind)?.catch(() => {}); onScreen[kind] = now[kind]; }
}
window.addEventListener('focus', () => { for (const kind of Object.keys(onScreen)) onScreen[kind] = false; });
let appStoreEdition = false, storeBilling = false, windowsEdition = false, setappEdition = false;
function applyEdition(s) {
  appStoreEdition = s.appStore === true;
  setappEdition = s.setapp === true;
  storeBilling = s.storePurchases === true;
  windowsEdition = s.platform === 'win32';
  if (windowsEdition) applyWindowsEdition();
  if (s.storeUpdates === true) $('software-updates').hidden = true;
  if (setappEdition) {
    $('settings-account-help').textContent = 'Your plan is in your Setapp account.';
    $('reminders-help').textContent = 'A notification at milestones and with your weekly recap. Nothing about what you dictate leaves this Mac.';
    $('account-footnote').textContent = 'Speech and saved history stay on this Mac. Setapp handles your purchase and billing.';
  }
  if (!appStoreEdition) return;
  for (const row of document.querySelectorAll('.lock-row')) row.hidden = true;
  $('software-updates').hidden = true;
  $('shortcut-record-detail').textContent = 'Release to transcribe. Your words are copied, ready for ⌘V. A tap keeps recording until the next press.';
  $('shortcut-help').textContent = 'Use ⌃, ⌥ or ⌘ together with a key, such as Option + Space. Keep this window active while choosing keys.';
  $('shortcut-check-detail').textContent = 'Another app may use the same keys. The test confirms your shortcut reaches this app.';
  $('overview-intro').textContent = 'Speak, then paste anywhere with ⌘V.';
  $('overview-shortcut-detail').textContent = 'Hold it while you talk and let go, or tap it, talk, and press it again. Your words are copied. Esc keeps it in History instead, Esc twice discards.';
  $('overview-history-note').textContent = 'Saved only on this Mac.';
  if (!storeBilling) return;
  $('reminders-help').textContent = 'A notification at milestones and with your weekly recap. Nothing about what you dictate leaves this Mac.';
  $('account-footnote').textContent = 'Speech and saved history stay on this Mac. Apple handles your subscription and billing.';
}
const windowsWords = [[/\bthe Mac app\b/g, 'the Windows app'], [/\bMac app\b/g, 'Windows app'], [/\bMac release\b/g, 'Windows release'],
  [/\b([Tt])his Mac\b/g, '$1his PC'], [/\b([Yy])our Mac\b/g, '$1our PC'], [/\bconfirmed by macOS\b/g, 'confirmed by Windows'], [/\bSystem Settings\b/g, 'Settings'],
  [/\bInstalled in Applications\b/g, 'Installed']];
function windowsText(node) {
  if (node.parentElement?.closest('#entries article p,#fix-preview,#fix-choices,#words-list,#words-proposal-list strong')) return;
  let text = node.nodeValue;
  for (const [pattern, replacement] of windowsWords) text = text.replace(pattern, replacement);
  if (text !== node.nodeValue) node.nodeValue = text;
}
let windowsEditionApplied = false;
function applyWindowsEdition() {
  if (windowsEditionApplied) return;
  windowsEditionApplied = true;
  document.documentElement.dataset.platform = 'win32';
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) windowsText(node);
  new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'characterData') windowsText(record.target);
      for (const added of record.addedNodes || []) {
        if (added.nodeType === Node.TEXT_NODE) windowsText(added);
        else if (added.nodeType === Node.ELEMENT_NODE) { const inner = document.createTreeWalker(added, NodeFilter.SHOW_TEXT); for (let node; (node = inner.nextNode());) windowsText(node); }
      }
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
  $('shortcut-help').textContent = 'Hold a modifier combination such as Ctrl + Win, or use keys such as Ctrl + Alt + K. Keep this window active while choosing keys.';
  $('shortcut-check-detail').textContent = 'Another dictation app may use the same keys. A working listener alone does not prove that your shortcut reaches us.';
  $('shortcut-alternative').textContent = 'Use Ctrl + Alt + K';
}
function firstDictationHint() {
  const backup = speechStatus?.shortcutBackup;
  if (backup) return 'Click in a text field, tap ' + backup.name + ' to start and tap it again to finish.';
  if (appStoreEdition) return 'Hold ' + currentShortcutName + ' while you talk, let go, then paste with ⌘V.';
  return 'Click in a text field, hold ' + currentShortcutName + ' while you talk, then let go.';
}
function renderShortcutHealth(s) {
  const permission = !windowsEdition && (!s.accessibility || s.shortcutIssue === 'permission');
  const backup = s.shortcutBackup ? ' Until then, tap ' + s.shortcutBackup.name + ' to start dictating and tap it again to finish.' : '';
  const detail = windowsEdition ? (s.keyWatcher === 'unheard' ? 'Windows is not passing ' + s.hotkeyName + ' to Yap on this PC. Security software that blocks keyboard watchers is the usual cause.' + backup
    : !s.shortcutRegistered ? 'The keyboard listener could not start. Security software that blocks keyboard watchers is the usual cause; quit the app from its tray icon and open it again.' + backup : s.shortcutTest === 'not-detected' ? 'No shortcut reached us during the test. If you pressed it, quit the other app using it or choose different keys below.' : '') : appStoreEdition ? (!s.shortcutRegistered ? 'macOS could not register this shortcut. Another app may already use it. Choose different keys.' : s.shortcutTest === 'not-detected' ? 'No shortcut reached us during the test. Quit the other app using it or choose different keys.' : '') : permission ? 'Allow this app in System Settings > Privacy & Security > Accessibility to listen for keys. If it is already enabled, turn its permission off and on, then reopen the app.' : s.secureInputBlocksShortcut ? 'Another app has macOS Secure Keyboard Entry on, usually for a password field, so macOS hides ' + s.hotkeyName + ' until it is off. Leave that field or quit that app, or choose a shortcut you hold, such as Fn.' : !s.shortcutRegistered ? 'The keyboard listener could not start. Recheck Accessibility access and reopen the app. Changing Fn alone will not repair missing keyboard access.' : s.shortcutTest === 'not-detected' ? 'No shortcut reached us during the test. If you pressed it, quit the other app using it or choose different keys below. For Fn/Globe, also check System Settings > Keyboard > Press Globe key to.' : '';
  $('shortcut-warning').hidden = !detail; $('shortcut-warning-detail').textContent = detail;
  $('shortcut-overview-warning').hidden = !detail; $('shortcut-overview-detail').textContent = detail;
  $('shortcut-permission').hidden = windowsEdition || !(permission || !s.shortcutRegistered);
  $('shortcut-test').setAttribute('aria-pressed', String(s.shortcutTest === 'listening'));
  $('shortcut-test').textContent = s.shortcutTest === 'listening' ? 'Listening for your key…' : 'Test current shortcut';
  renderProgress('shortcut-progress', s.shortcutTest === 'listening' ? {title:'Listening for your shortcut', detail:'Press ' + s.hotkeyName + '. This test uses no microphone. Escape cancels.', metric:'10-second test'} : null);
  $('shortcut-test-feedback').hidden = s.shortcutTest === 'listening';
  $('shortcut-test-feedback').textContent = s.shortcutTest === 'listening' ? 'Press ' + s.hotkeyName + ' now. No microphone is used. Escape cancels.' : s.shortcutTest === 'detected' ? 'Received ' + s.hotkeyName + '. Your shortcut reached the app on this Mac.' : s.shortcutTest === 'not-detected' ? 'Nothing received in 10 seconds. See the guidance above, then test again.' : 'The test listens for your shortcut for 10 seconds. It does not record audio.';
}
const transcribeFailures = { busy:'Finish your current dictation, then try again.', access:'Check subscription access in Account, then try again.', missing:'This recording is no longer on this Mac.', 'no-speech':'No speech found in this recording.', stopped:'Transcription stopped. The recording is still saved.', failed:'Could not transcribe this recording. It is still saved. Try again.' };
let setupRetryId = null, recoveredFirstSentence = '', setupRetryFailure = null;
function renderSetupRecovery(s) {
  const pendingId = s.firstDictationRecoveryId;
  const retrying = setupRetryId !== null;
  $('setup-recovery').hidden = s.subscription?.allowed === false || !(pendingId || retrying || recoveredFirstSentence);
  $('setup-recovery-title').textContent = recoveredFirstSentence ? 'First sentence recovered' : 'Your first recording is saved';
  const message = recoveredFirstSentence ? 'Saved in History.' : retrying ? 'Transcribing the saved recording…'
    : setupRetryFailure && setupRetryFailure.id === pendingId ? setupRetryFailure.message : 'Retry it here to see your words.';
  $('setup-recovery-status').textContent = message;
  $('setup-recovery-text').textContent = recoveredFirstSentence;
  $('setup-recovery-text').hidden = !recoveredFirstSentence;
  const button = $('setup-retry');
  button.hidden = !!recoveredFirstSentence;
  button.setAttribute('aria-disabled', String(retrying));
  button.setAttribute('aria-busy', String(retrying));
}
$('setup-retry').onclick = async () => {
  const id = speechStatus?.firstDictationRecoveryId;
  if (!id || setupRetryId) return;
  setupRetryId = id;
  setupRetryFailure = null;
  renderSetupRecovery(speechStatus);
  try {
    const result = await api.transcribe(id, true);
    if (result?.ok && result.text) recoveredFirstSentence = result.text;
    else setupRetryFailure = { id, message: transcribeFailures[result?.reason] || transcribeFailures.failed };
  } catch {
    setupRetryFailure = { id, message: transcribeFailures.failed };
  } finally {
    setupRetryId = null;
    renderSetupRecovery(speechStatus);
    await status();
  }
};
const relativeDay = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const clockTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const thisYearDate = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
function when(timestamp) {
  const date = new Date(timestamp), today = new Date();
  const days = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000);
  if (days === 0 || days === -1) { const day = relativeDay.format(days, 'day'); return day.charAt(0).toLocaleUpperCase() + day.slice(1) + ', ' + clockTime.format(date); }
  return (date.getFullYear() === today.getFullYear() ? thisYearDate : fullDate).format(date);
}
function foldRow(article, opening) {
  if (reducedMotion.matches || !article.isConnected) return Promise.resolve();
  const style = getComputedStyle(article);
  const open = { height: article.offsetHeight + 'px', opacity: 1, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom, marginBottom: style.marginBottom, borderTopWidth: style.borderTopWidth, borderBottomWidth: style.borderBottomWidth };
  const closed = { height: '0px', opacity: 0, paddingTop: '0px', paddingBottom: '0px', marginBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px' };
  article.classList.add('row-moving');
  const motion = article.animate(opening ? [closed, open] : [open, closed], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
  return motion.finished.catch(() => {}).finally(() => article.classList.remove('row-moving'));
}
function removeRow(article) {
  article.classList.add('row-leaving');
  void foldRow(article, false).then(() => article.remove());
}
const liveRows = () => [...$('entries').children].filter(node => !node.classList.contains('row-leaving'));
function formatRecordingDuration(ms) {
  const seconds = Number.isFinite(ms) && ms > 0 ? Math.round(ms / 1000) : null;
  if (seconds === null) return null;
  const hours = Math.floor(seconds / 3600), minutes = Math.floor((seconds % 3600) / 60), rem = seconds % 60;
  return hours > 0 ? hours + ':' + String(minutes).padStart(2, '0') + ':' + String(rem).padStart(2, '0') : minutes + ':' + String(rem).padStart(2, '0');
}
function recordingLine(row) {
  const duration = formatRecordingDuration(row.recording_ms);
  if (row.status === 'recording') {
    return (duration ? 'Recording (' + duration + '). ' : 'Recording. ') + 'Audio is being saved on this Mac.';
  }
  const parts = row.segment_count > 1
    ? (row.transcribed_segments > 0 ? ' (' + row.transcribed_segments + ' of ' + row.segment_count + ' parts transcribed)' : ' (' + row.segment_count + ' parts)')
    : '';
  const action = row.transcribed_segments > 0 ? 'Retry continues where it left off.' : 'Retry writes its words.';
  return (duration === null ? 'Recording' + parts + ' saved' : 'A ' + duration + ' recording' + parts + ', saved') + ' on this Mac. ' + action;
}
function historyArticle(row) {
  const existing = historyRows.get(row.id);
  if (existing && existing.text === row.text && existing.rawText === row.raw_text && existing.status === row.status &&
      existing.recordingMs === row.recording_ms && existing.segmentCount === row.segment_count && existing.transcribedSegments === row.transcribed_segments) {
    const label = when(row.created_at); if (existing.time.textContent !== label) existing.time.textContent = label;
    return existing.article;
  }
  const article=document.createElement('article'), meta=document.createElement('div'), time=document.createElement('time'), text=document.createElement('p'), label=document.createElement('span'), actions=document.createElement('div');
  article.dataset.id=row.id; meta.className='history-meta';
  time.dateTime=new Date(row.created_at).toISOString(); time.textContent=when(row.created_at);
  label.className='status'; label.textContent=row.status==='audio-saved' && row.transcribed_segments>0 ? 'Partly transcribed' : statusLabels[row.status] || 'Saved';
  if (row.spellingApplied) label.textContent += ' · Saved spelling used';
  meta.append(time,label);
  const inProgress=row.status==='recording';
  const audioOnly=row.status==='audio-saved';
  text.textContent=inProgress||audioOnly?recordingLine(row):row.text; if(inProgress||audioOnly)text.className='quiet'; actions.className='actions history-actions';
  if (!inProgress) {
  const copy=audioOnly?swapButton('history-copy','transcribe',{idle:'Retry'}):swapButton('history-copy','copy',{idle:'Copy',done:'Copied'});
  const remove=swapButton('history-delete','trash',{idle:'Delete'});
  copy.onclick=audioOnly?async()=>{
    const labels={inline:true,success:'Transcribed. Its text is now in History.',failure:transcribeFailures.failed};
    await runAction(copy,labels,async()=>{const result=await api.transcribe(row.id);if(result?.ok)return true;labels.failure=transcribeFailures[result?.reason]||transcribeFailures.failed;return false;});
  }:async()=>{
    await runAction(copy,{inline:true,success:'Copied to your clipboard.',failure:'Could not copy this dictation. Try again, or select its text to copy manually.'},()=>api.copy(row.id));
  };
  remove.onclick=async()=>{
    if(!await confirmAction(audioOnly?'Delete this recording?':'Delete this dictation?',audioOnly?'This permanently removes the recording from this Mac. This cannot be undone.':'This permanently removes it from this Mac. This cannot be undone.',audioOnly?'Delete recording':'Delete dictation'))return;
    const next=liveRows().find((node,index,rows)=>rows[index-1]===article) || liveRows().find((node,index,rows)=>rows[index+1]===article);
    const ok=await runAction(remove,{inline:true,success:audioOnly?'Recording deleted.':'Dictation deleted.',failure:'Could not delete this dictation. It is still saved. Try again.'},()=>api.remove(row.id));
    if(ok){await load(true);await status();(next?.isConnected && next.querySelector('button') || $('search')).focus();}
  };
  if(!audioOnly){
    const fix=document.createElement('button'); fix.className='history-fix'; fix.textContent='Fix a word';
    let chosen='';
    fix.onpointerdown=()=>{chosen=selectedIn(text);};
    fix.onclick=()=>{teachWord(chosen||selectedIn(text),row);chosen='';};
    actions.append(copy,fix,remove);
  } else actions.append(copy,remove);
  }
  article.append(meta,text,actions);
  if (typeof row.raw_text === 'string' && row.raw_text.trim() !== row.text.trim()) {
    const original=document.createElement('details'), summary=document.createElement('summary'), raw=document.createElement('p'), originalActions=document.createElement('div');
    original.className='history-original';
    const chevron=document.createElementNS('http://www.w3.org/2000/svg','svg'), path=document.createElementNS('http://www.w3.org/2000/svg','path');
    chevron.setAttribute('viewBox','0 0 24 24'); chevron.setAttribute('aria-hidden','true'); chevron.setAttribute('class','disclosure-chevron');
    path.setAttribute('d','m9 18 6-6-6-6'); chevron.append(path);
    summary.append(chevron,document.createTextNode('Original recognition')); raw.textContent=row.raw_text;
    const copyOriginal=swapButton('history-copy-original','copy',{idle:'Copy original',done:'Copied'});
    copyOriginal.onclick=()=>runAction(copyOriginal,{inline:true,success:'Original recognition copied.',failure:'Could not copy the original. Try again.'},()=>api.copy(row.id,true));
    originalActions.className='actions history-actions'; originalActions.append(copyOriginal);
    original.append(summary,raw,originalActions); article.append(original);
  }
  if (existing?.article.isConnected) existing.article.replaceWith(article);
  historyRows.set(row.id,{article,time,text:row.text,rawText:row.raw_text,status:row.status,recordingMs:row.recording_ms,segmentCount:row.segment_count,transcribedSegments:row.transcribed_segments});return article;
}
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });
const ownName = code => { try { const name = new Intl.DisplayNames([code], { type: 'language' }).of(code); return name.charAt(0).toLocaleUpperCase(code) + name.slice(1); } catch { return ''; } };
const listNames = codes => new Intl.ListFormat('en', { type: 'conjunction' }).format(codes.map(code => languageNames.of(code)));
let chosenLanguages = [], languageSaving = false;
function renderLanguages(value, name) {
  if (!value || languageSaving) return;
  chosenLanguages = value.chosen;
  const count = value.available.length, chosen = value.chosen;
  $('languages-summary').textContent = !chosen.length
    ? (windowsEdition ? `Automatic. ${name} hears whichever of its ${count} languages you speak.` : `Automatic. ${name} detects the language of each recording.`)
    : chosen.length === 1
      ? (windowsEdition ? `${languageNames.of(chosen[0])} only. Every dictation is treated as ${languageNames.of(chosen[0])}.`
        : `${languageNames.of(chosen[0])} only. Every dictation is written in ${languageNames.of(chosen[0])}, with no language detection, so it starts sooner.`)
      : (windowsEdition ? `${listNames(chosen)}. Each dictation is formatted for whichever of these you speak.`
        : `${listNames(chosen)}. ${name} tells only these apart on each recording.`);
  $('languages-automatic').hidden = !chosen.length;
  const own = value.available.filter(code => value.system.includes(code));
  const order = [...own, ...value.available.filter(code => !own.includes(code)).sort((a, b) => languageNames.of(a).localeCompare(languageNames.of(b)))];
  const focused = document.activeElement?.dataset?.language;
  $('languages-list').replaceChildren(...order.map(code => {
    const chip = document.createElement('button');
    chip.className = 'language-chip'; chip.dataset.language = code; chip.setAttribute('aria-pressed', String(chosen.includes(code)));
    const native = ownName(code), english = languageNames.of(code);
    chip.append(english);
    if (native && native !== english) { const span = document.createElement('span'); span.lang = code; span.textContent = native; chip.append(span); }
    chip.onclick = () => saveLanguages(chosen.includes(code) ? chosen.filter(item => item !== code) : [...chosen, code], chip);
    return chip;
  }));
  if (focused) document.querySelector(`[data-language="${focused}"]`)?.focus();
}
async function saveLanguages(next, control) {
  if (languageSaving) return;
  languageSaving = true; control.setAttribute('aria-busy', 'true');
  let saved = false;
  try { saved = await api.languages(next) === true; } catch { saved = false; }
  languageSaving = false; control.removeAttribute('aria-busy');
  if (!saved) { feedback('Could not save your dictation languages. Try again.', true); return; }
  announce(next.length ? 'Dictation languages saved for your next recording.' : 'Automatic language detection is on for your next recording.');
  await status();
}
$('languages-automatic').onclick = () => saveLanguages([], $('languages-automatic'));
const DEVICE_MODE_NAMES = { keyboard: 'keyboard', 'windows-speech': 'Windows speech recognition', 'dragon-mac': 'Dragon for Mac', 'dragon-windows': 'Dragon for Windows' };
let speechMikeKeys = null;
function renderSpeechMike(value) {
  const devices = value?.devices || [];
  $('speechmike-card').hidden = devices.length === 0;
  if (!devices.length) return;
  const names = devices.map(device => device.name);
  $('speechmike-summary').textContent = (names.length === 1 ? names[0] + ' is connected.' : names.join(' and ') + ' are connected.') + ' Its Record button dictates into the app you’re typing in.';
  const hold = value.recordButton === 'hold';
  for (const [id, pressed] of [['speechmike-toggle', !hold], ['speechmike-hold', hold]]) if (!actionBusy.has($(id))) $(id).setAttribute('aria-pressed', String(pressed));
  speechMikeKeys = devices.find(device => device.buttons === 'keys') || null;
  $('speechmike-keys').hidden = !speechMikeKeys;
  if (speechMikeKeys) $('speechmike-keys-detail').textContent = 'Your ' + speechMikeKeys.name + ' is set to ' + (DEVICE_MODE_NAMES[speechMikeKeys.mode] || speechMikeKeys.mode) + ' mode, so Yap can’t hear its buttons. Switching it back to its default event mode lets Yap use them. Philips’s SpeechControl can change it again later.';
}
async function saveRecordButton(value, button) {
  if (actionBusy.has(button)) return;
  const saved = await runAction(button, { pending: 'Saving…', reset: button.textContent, done: button.textContent, success: value === 'hold' ? 'Hold Record while you speak; let go to finish.' : 'Press Record to start, and press it again to finish.', failure: 'Could not save how Record works. Try again.' }, () => api.recordButton(value));
  clearTimeout(feedbackTimers.get(button)); if (saved) await status();
}
$('speechmike-toggle').onclick = () => saveRecordButton('toggle', $('speechmike-toggle'));
$('speechmike-hold').onclick = () => saveRecordButton('hold', $('speechmike-hold'));
$('speechmike-event-mode').onclick = async () => {
  const button = $('speechmike-event-mode');
  if (!speechMikeKeys || actionBusy.has(button)) return;
  await runAction(button, { pending: 'Switching…', reset: 'Use its buttons with Yap', done: 'Use its buttons with Yap', success: 'Your SpeechMike’s buttons now work with Yap.', failure: 'Your SpeechMike didn’t switch. Unplug it, plug it in again and try once more.' }, () => api.deviceMode(speechMikeKeys.id, 'event'));
  await status();
};
let sisterAppsKey = '';
function renderSisterApps(s) {
  const card = $('sister-apps-card');
  const list = $('sister-apps-list');
  const apps = Array.isArray(s.sisterApps) ? s.sisterApps : [];
  card.hidden = apps.length === 0;
  if (!apps.length) return;
  $('sister-apps-heading').textContent = 'From the maker of ' + s.name;
  const key = JSON.stringify(apps);
  if (key === sisterAppsKey) return;
  sisterAppsKey = key;
  list.replaceChildren(...apps.map((entry, index) => {
    const row = document.createElement('div');
    row.className = 'setting-row';
    if (index > 0) row.style.marginTop = '12px';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = entry.name;
    const desc = document.createElement('p');
    desc.className = 'quiet';
    desc.textContent = entry.description;
    info.append(title, desc);
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = entry.actionLabel;
    button.onclick = () => void api.sisterApp?.(entry.slug);
    row.append(info, button);
    return row;
  }));
}
$('punctuation-toggle').onclick=async()=>{
  const button=$('punctuation-toggle'), enabled=button.getAttribute('aria-checked')!=='true';
  if (actionBusy.has(button)) return;
  const saved=await runAction(button,{pending:'Saving…',reset:enabled?'Off':'On',done:enabled?'On':'Off',success:enabled?'Spoken punctuation is on for your next recording.':'Ordinary punctuation words will stay as words.',failure:'Could not save your formatting preference. Try again.'},()=>api.formatting(enabled));
  if (saved) button.setAttribute('aria-checked',String(enabled));
  clearTimeout(feedbackTimers.get(button)); await status();
};
async function load(reset = false) {
  if (loading) { refreshPending ||= reset; return; }
  loading=true;const query=$('search').value.trim(), sameQuery=query===historyQuery;
  const target=reset && sameQuery ? Math.max(50,offset) : 50;
  $('entries').setAttribute('aria-busy','true');$('history-retry').hidden=true;
  if(!reset){$('more').disabled=true;$('more').textContent='Loading…';}
  const progressTimer=setTimeout(()=>renderProgress('history-progress', {title:query?'Searching your dictations':'Loading history', detail:'Reading saved dictations on this Mac…'}),400);
  if(!sameQuery || !offset)$('notice').textContent='';
  try {
    const rows=[];let nextOffset=reset?0:offset, hasMore=false;
    do {
      const page=await api.list(nextOffset,query);if(!Array.isArray(page))throw new Error();
      if(query!==$('search').value.trim()){refreshPending=true;return;}
      rows.push(...page);nextOffset+=page.length;hasMore=page.length===50;
    } while(reset && hasMore && rows.length<target);
    const focused=document.activeElement;
    if(reset){
      const ids=new Set(rows.map(row=>row.id)), moving=sameQuery && historyRows.size>0, arriving=[];
      for(const [id,entry] of historyRows)if(!ids.has(id)){historyRows.delete(id);if(moving)removeRow(entry.article);else entry.article.remove();}
      rows.forEach((row,index)=>{const known=historyRows.has(row.id),node=historyArticle(row),current=liveRows()[index];if(current!==node)$('entries').insertBefore(node,current || null);if(!known)arriving.push(node);});
      for(const node of liveRows().slice(rows.length))node.remove();
      if(moving)for(const node of arriving)void foldRow(node,true);
    } else for(const row of rows)$('entries').append(historyArticle(row));
    if(focused?.isConnected && document.activeElement!==focused)focused.focus({preventScroll:true});
    offset=nextOffset;historyQuery=query;$('more').hidden=!hasMore;
    $('notice').textContent=offset?(query?new Intl.NumberFormat().format(offset)+' matching dictations'+(hasMore?' loaded.':'.'):''):query?'No matching dictations. Try a different word.':'No dictations yet. '+firstDictationHint();
  } catch { $('notice').textContent='Could not load history. Your saved dictations are still on this Mac.';$('history-retry').hidden=false; }
  finally {clearTimeout(progressTimer);renderProgress('history-progress',null);loading=false;$('entries').setAttribute('aria-busy','false');$('more').disabled=false;$('more').textContent='Load more';if(refreshPending){refreshPending=false;void load(true);}}
}
$('history-retry').onclick=()=>void load(true);
document.querySelectorAll('[data-section]').forEach(button=>button.onclick=()=>navigate(button.dataset.section));
document.querySelectorAll('[data-goto]').forEach(button=>button.onclick=()=>navigate(button.dataset.goto));
function setShortcutEditing(value) {
  shortcutEditing=value;
  for(const [id,kind] of [['shortcut-record','hold'],['lock-record','lock']]) {
    $(id).setAttribute('aria-pressed',String(value===kind));
    if(value===kind) $(id).textContent='Press keys…';
  }
  $('shortcut-cancel').hidden=!value; $('shortcut-reset').hidden=!!value;
}
async function cancelShortcut() {
  const wasEditing = shortcutEditing;
  shortcutRevision++;
  setShortcutEditing(false);
  try { await api.captureShortcut(false); await status(); if(wasEditing) $('shortcut-feedback').textContent='Keys unchanged.'; }
  catch { $('shortcut-feedback').textContent='Could not check keyboard access. Close and reopen this window.'; }
}
async function editShortcut(kind='hold') {
  if (shortcutStarting || shortcutSaving) return;
  shortcutRevision++; shortcutStarting=true; setShortcutEditing(kind); updateShortcutButtons();
  if (kind !== 'test') $(kind==='hold'?'shortcut-record':'lock-record').textContent='Checking keyboard…';
  try {
    if(!await api.captureShortcut(kind)) { setShortcutEditing(false); await status(); $('shortcut-feedback').textContent='Key capture could not start. Follow the keyboard guidance below, and finish any current dictation first.'; return; }
    if(shortcutEditing===kind) { setShortcutEditing(kind); $('shortcut-feedback').textContent=kind==='test'?'Press your current shortcut to test it.':kind==='hold'?(appStoreEdition?'Press your new combination, for example ⌥ Space. Escape cancels.':windowsEdition?'Press and release a modifier combination such as Ctrl + Win, or a key combination. Escape cancels.':'Press and release Fn, a modifier, or a key combination. Escape cancels.'):'Press the key you want to use to lock recording. Escape cancels.'; }
  } catch { setShortcutEditing(false); $('shortcut-feedback').textContent='Could not edit the keys. Try again.'; }
  finally { shortcutStarting=false; updateShortcutButtons(); if(shortcutEditing===kind) $(kind==='test'?'shortcut-test':kind==='hold'?'shortcut-record':'lock-record').focus(); void status(); }
}
function updateShortcutButtons() { for(const id of ['shortcut-record','lock-record','shortcut-reset','shortcut-test','shortcut-alternative']) $(id).disabled=shortcutStarting||shortcutSaving; }
$('shortcut-record').onclick=()=>shortcutEditing?void cancelShortcut():void editShortcut('hold');
$('lock-record').onclick=()=>shortcutEditing?void cancelShortcut():void editShortcut('lock');
$('shortcut-cancel').onclick=()=>void cancelShortcut();
$('shortcut-overview').onclick=()=>{navigate('settings');void editShortcut('hold');};
$('shortcut-test').onclick=()=>shortcutEditing?void cancelShortcut():void editShortcut('test');
$('shortcut-permission').onclick=async()=>{await runAction($('shortcut-permission'),{pending:'Opening…',success:'Accessibility settings opened. Allow the app, then return here.',failure:'Could not open Accessibility. Open System Settings > Privacy & Security > Accessibility.'},()=>api.permission('accessibility'));await status();};
$('shortcut-alternative').onclick=async()=>{
  if (shortcutSaving || shortcutStarting) return;
  shortcutRevision++; shortcutSaving=true; updateShortcutButtons();
  try { await api.captureShortcut(false); setShortcutEditing(false); const result=await api.changeShortcut({kind:'hold',value:'Control+Alt+K'}); await status(); $('shortcut-feedback').textContent=result.ok?(windowsEdition?'Saved Ctrl + Alt + K. Use Test current shortcut to verify it on this PC.':'Saved Control + Option + K. Use Test current shortcut to verify it on this Mac.'):result.error; }
  catch { $('shortcut-feedback').textContent='Could not save this combination. Your previous keys are unchanged.'; }
  finally { shortcutSaving=false; updateShortcutButtons(); }
};
$('shortcut-reset').onclick=async()=>{
  if(shortcutSaving || shortcutStarting)return;shortcutSaving=true;updateShortcutButtons();
  try{const result=await api.changeShortcut('default');$('shortcut-feedback').textContent=result.ok?(appStoreEdition?'⌥ Space to record: hold it, or tap it and tap again.':windowsEdition?'Ctrl + Win to record: hold it while you talk.':'Fn to record: hold it while you talk.'):result.error;feedback($('shortcut-feedback').textContent,!result.ok);await status();}
  catch{$('shortcut-feedback').textContent='Could not save the keys. Try again.';feedback($('shortcut-feedback').textContent,true);}
  finally{shortcutSaving=false;updateShortcutButtons();}
};
async function handleShortcutCandidate(candidate){
  if(!shortcutEditing||shortcutSaving)return;
  if(!candidate){void cancelShortcut();return;}
  const kind=shortcutEditing, revision=++shortcutRevision; shortcutSaving=true; setShortcutEditing(false); updateShortcutButtons();
  try {
    const result=await api.changeShortcut(candidate);
    await api.captureShortcut(false); setShortcutEditing(false); await status();
    $('shortcut-feedback').textContent=result.ok?'Keys saved. Test your shortcut below to check it reaches this app.':result.error;
    if (!result.ok && revision === shortcutRevision) {
      const retry = ++shortcutRevision;
      if (await api.captureShortcut(kind) && retry === shortcutRevision) { setShortcutEditing(kind); $('shortcut-feedback').textContent=result.error+' Try another combination. Escape cancels.'; }
    }
  }catch{await api.captureShortcut(false).catch(()=>{});setShortcutEditing(false);$('shortcut-feedback').textContent='Could not save. Your previous keys are unchanged.';}
  finally{shortcutSaving=false;updateShortcutButtons();void status();}
}
api.onShortcutCandidate(handleShortcutCandidate);
const namedKeys = { Space:'Space', Enter:'Return', ArrowLeft:'Left', ArrowRight:'Right', ArrowUp:'Up', ArrowDown:'Down' };
function shortcutFromKey(event) {
  const code = event.code;
  const key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit[0-9]$/.test(code) ? code.slice(5) : /^F([1-9]|1[0-2])$/.test(code) ? code : namedKeys[code];
  if (!key) return null;
  return [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Command', key].filter(Boolean).join('+');
}
window.addEventListener('keydown', event => {
  if (!appStoreEdition || shortcutEditing !== 'hold' || shortcutSaving) return;
  event.preventDefault(); event.stopPropagation();
  if (event.code === 'Escape') { void cancelShortcut(); return; }
  if (/^(Shift|Control|Alt|Meta)(Left|Right)$/.test(event.code)) return;
  const value = shortcutFromKey(event);
  if (!value || !/(^|\+)(Control|Alt|Command)\+/.test(value)) { $('shortcut-feedback').textContent = 'Hold ⌃, ⌥ or ⌘ and press a key, for example ⌥ Space. Escape cancels.'; return; }
  void handleShortcutCandidate({ kind: 'hold', value });
}, true);
window.addEventListener('blur',()=>{if(shortcutEditing)void cancelShortcut();});
$('hide-microphone').onclick=async()=>{try{if(!await api.visibility('menu'))throw new Error();}catch{feedback('Could not open microphone visibility options. Try again.',true);}};
let startupSaving = false;
function renderStartup(value) {
  const button = $('startup-toggle');
  button.hidden = value?.status === 'system';
  button.disabled = startupSaving || !value?.supported;
  button.setAttribute('aria-checked', String(!!value?.enabled));
  button.textContent = value?.enabled ? 'On' : 'Off';
  $('startup-feedback').textContent = value?.error || (value?.status === 'requires-approval' ? 'Allow the app in System Settings > General > Login Items & Extensions.' : value?.status === 'system' ? 'Windows starts the app when you sign in. Turn this off in Settings > Apps > Startup.' : !value?.supported ? 'Available in the installed Mac app.' : '');
}
$('startup-toggle').onclick = async () => {
  if (startupSaving) return;
  const enabled = $('startup-toggle').getAttribute('aria-checked') !== 'true';
  startupSaving = true; $('startup-toggle').disabled = true; $('startup-toggle').setAttribute('aria-busy','true');
  $('startup-toggle').textContent='Saving…';
  try { const result = await api.startup(enabled); if (!result) throw new Error(); renderStartup(result); feedback(result.error || (result.status==='requires-approval'?'Allow launch at login in System Settings > General > Login Items & Extensions.':result.enabled?'Launch at login is on.':'Launch at login is off.'),!!result.error); }
  catch { $('startup-feedback').textContent = 'Could not change launch at login. Please try again.'; feedback($('startup-feedback').textContent,true); }
  finally { startupSaving = false; $('startup-toggle').disabled = false; $('startup-toggle').removeAttribute('aria-busy'); }
};
$('show-microphone').onclick=async()=>{await runAction($('show-microphone'),{pending:'Showing…',success:'The floating microphone is visible.',failure:'Could not show the microphone. Try again.'},()=>api.visibility('show'));await status();};
$('more').onclick=()=>void load();
let searchTimer; $('search').oninput=()=>{clearTimeout(searchTimer);$('notice').textContent='Searching…';searchTimer=setTimeout(()=>void load(true),160);};
api.onChange(()=>{if(activeSection==='history')void load(true);void status();});
api.onPreparation?.(value => {
  if (speechStatus) {
    speechStatus = { ...speechStatus, ...value };
    renderSpeechProgress(speechStatus);
  }
});
api.onStatus(()=>void status()); api.onNavigate(navigate);
window.addEventListener('focus',()=>{void status();if(activeSection==='words')void loadWords();});
window.addEventListener('keydown',event=>{if((event.metaKey || event.ctrlKey) && event.key.toLowerCase()==='f' && !$('confirm-action').open){event.preventDefault();navigate('history');$('search').focus();$('search').select();}});
void status();

function renderSpeechProgress(s) {
  renderProgress('setup-speech-progress', s.speech === 'loading' ? speechProgress(s.speechPreparation) : null);
}

function renderRating(s) { $('rating-line').hidden = !(s.storeRating === true && s.subscription?.allowed !== false); }
for (const [id, action] of [['rating-yes', 'rate'], ['rating-later', 'later']]) $(id).addEventListener('click', async () => { $('rating-line').hidden = true; try { await api.rating(action); } catch {} });

function renderStats(stats) {
  if (!stats) { $('stats-note').textContent = 'Your local totals are unavailable right now.'; return; }
  const number = new Intl.NumberFormat();
  $('stats-words').textContent = number.format(stats.words);
  $('stats-dictations').textContent = number.format(stats.dictations);
  const minutes = Math.floor(stats.savedMs / 60000);
  $('stats-time').textContent = minutes >= 60 ? number.format(Math.floor(minutes / 60)) + 'h ' + number.format(minutes % 60) + 'm' : stats.savedMs > 0 && minutes === 0 ? '<1 min' : number.format(minutes) + ' min';
  $('stats-note').textContent = stats.timedDictations
    ? 'Estimate vs. typing at ' + number.format(stats.typingWpm) + ' words/min, minus recorded and processing time for ' + number.format(stats.timedDictations) + ' timed, delivered dictations. Older untimed entries count toward words only. Deleting history updates these totals.'
    : 'Time savings start with your next delivered dictation, compared with typing at ' + number.format(stats.typingWpm) + ' words/min. Existing history counts toward words. Deleting history updates these totals.';
}

function renderUpdate(s) {
  if (!s.update || s.storeUpdates) return;
  const update = s.update.unattended ? { ...s.update, restartQueued: false } : s.update;
  const needsInstall = s.installation?.required === true;
  const ready = update.phase === 'ready', installing = update.phase === 'installing';
  const working = ['checking','downloading'].includes(update.phase);
  const label = update.restartQueued ? 'Cancel restart' : s.updateBusy ? 'Restart after dictation' : 'Restart now';
  const messages = {
    idle: 'Automatic updates are on.',
    checking: update.restartQueued ? 'Checking for a newer version before restarting…' : 'Checking for the latest version…',
    downloading: 'Downloading version ' + (update.latestVersion || '') + ' in the background…',
    current: 'You’re up to date.',
    ready: 'Version ' + update.availableVersion + ' is downloaded. It installs by itself the next time you step away from this Mac.',
    installing: 'Restarting to install version ' + update.availableVersion + '…',
    error: 'Could not complete the update. Try checking again. Your installed version is unchanged.',
    disabled: 'Automatic updates are available in the installed Mac release.',
  };
  const installMessage = 'Finish installing in Applications to enable automatic updates.';
  $('update-installed').textContent = 'Installed version: ' + s.version;
  $('update-summary').textContent = needsInstall ? installMessage : update.error && ready
    ? 'Version ' + update.availableVersion + ' is downloaded, but we could not check for a newer release. Check again before restarting.'
    : messages[update.phase] || messages.idle;
  renderProgress('update-progress', !needsInstall && (working || installing) ? { title: update.phase === 'downloading' ? 'Downloading update' : installing ? 'Installing update' : 'Checking for updates', detail: messages[update.phase], metric: update.latestVersion ? 'Version ' + update.latestVersion : '' } : null);
  $('update-summary').hidden = !needsInstall && (working || installing);
  $('update-checked').textContent = update.checkedAt ? 'Last successful check: ' + new Intl.DateTimeFormat(undefined, {dateStyle:'medium',timeStyle:'short'}).format(update.checkedAt) : '';
  $('update-notes').textContent = ready ? update.notes : '';
  $('update-check').hidden = needsInstall || installing || update.phase === 'disabled';
  $('update-check').disabled = false;
  $('update-check').setAttribute('aria-disabled', String(working));
  $('update-check').setAttribute('aria-busy', String(working));
  $('update-check').textContent = update.phase === 'checking' ? 'Checking…' : update.phase === 'downloading' ? 'Downloading…' : 'Check for updates';
  $('update-restart').hidden = !ready && !update.restartQueued;
  $('update-restart').disabled = installing;
  $('update-restart').textContent = label;
  $('update-banner').hidden = !needsInstall && !ready && !installing && !update.restartQueued;
  $('update-banner-title').textContent = needsInstall ? installMessage : $('update-summary').textContent;
  $('update-banner-description').textContent = needsInstall ? (s.installation.error || 'The app will move itself and reopen. Your history and settings stay on this Mac.') : update.restartQueued
    ? working ? 'Restart requested. We’ll use the newest available update and wait for your current task to finish.' : 'Restart queued. Finish or cancel your current task first.'
    : 'Installed: ' + s.version + '. Your history and settings stay on this Mac.';
  $('update-banner-action').textContent = needsInstall ? 'Install in Applications' : label;
  $('update-banner-action').disabled = installing || (needsInstall && s.updateBusy);
  for (const id of ['update-restart','update-banner-action']) $(id).onclick = () => updateAction(update.restartQueued ? 'cancel-restart' : 'restart');
  if (needsInstall) $('update-banner-action').onclick = () => updateAction('install');
  $('update-install').hidden = !needsInstall; $('update-install').disabled = s.updateBusy;
  const error = needsInstall ? s.installation.error : update.error;
  $('update-error').hidden = !error; $('update-error').textContent = error ? 'Details: ' + error : '';
  $('update-diagnostics').hidden = !error;
}
let updateActionPending = false;
async function updateAction(action) {
  if (updateActionPending || (action === 'check' && $('update-check').getAttribute('aria-disabled') === 'true')) return;
  updateActionPending = true;
  try {
    if(await api.update(action)===false)throw new Error();
    const s=await status();
    if(s?.update?.error)feedback('The update could not complete. See Software updates for details and retry.',true);
    else if(action==='cancel-restart')feedback('Restart cancelled. You can keep using the app.');
    else if(action==='restart')feedback('Checking for the latest version before restarting. Your current task will finish first.');
    else if(action==='check' && s?.update?.phase==='current')feedback('You’re up to date.');
  } catch { $('app-notice').textContent = 'Could not start the update action. Please try again.'; feedback($('app-notice').textContent,true); }
  finally { updateActionPending=false; }
}
$('update-check').onclick = () => updateAction('check');
$('update-install').onclick = () => updateAction('install');
{ const button = swapButton('', 'copy', { idle: 'Copy error details', done: 'Copied' }); button.id = 'update-diagnostics'; button.hidden = $('update-diagnostics').hidden; $('update-diagnostics').replaceWith(button); }
$('update-diagnostics').onclick = async () => {
  await runAction($('update-diagnostics'),{success:'Update error details copied. No dictation history is included.',failure:'Could not copy error details. Please try again.'},()=>api.update('copy-diagnostics'));
};

let subscriptionAction = null;
function renderStoreSubscription(s) {
  bindStoreButtons();
  const date = value => new Intl.DateTimeFormat(undefined, {dateStyle:'medium'}).format(value);
  const trying = s.state === 'trying', allowed = s.allowed && !trying, problem = ['expired','payment_required','check_required'].includes(s.state);
  const price = plan => plan === 'year' ? s.yearly + '/year' : s.monthly + '/month';
  const left = Math.max(1, Math.ceil((s.tryLeftMs || 0) / 60000)), pro = (document.title || 'Yap') + ' Pro';
  $('activation-intro').textContent = 'Manage your plan with your Apple Account.';
  $('subscription-summary').textContent = trying ? left + ' min of free dictation left' : allowed ? (s.state === 'trialing' ? 'Free trial' : 'Pro') : problem ? 'Restore access' : s.tryEnded ? 'Your free minutes are used' : s.trialEligible ? 'Start with a ' + s.trialDays + '-day free trial' : 'Choose a plan';
  $('subscription-status').hidden = !allowed;
  $('subscription-status').textContent = s.cancelAtEnd ? 'Ends soon' : 'Active';
  $('subscription-email').hidden = true;
  $('activation-next').hidden = allowed;
  $('activation-next').textContent = problem ? s.recordingPrompt.detail
    : trying ? 'Your first ' + s.tryMinutes + ' minutes of dictation are free, with nothing to buy. To keep dictating after them, start ' + pro + '.'
    : s.tryEnded ? 'Start ' + pro + ' to keep dictating. Dictation runs privately on this Mac.' : 'Dictation runs privately on this Mac.';
  $('activation-browser-steps').hidden = true;
  $('activation-code').hidden = true;
  $('activation-browser-note').hidden = true;
  $('subscription-details').textContent = allowed
    ? (s.until ? (s.state === 'trialing' ? 'Trial ends ' : s.cancelAtEnd ? 'Access ends ' : 'Renews ') + date(s.until) + '. ' : '') + (s.plan && !s.cancelAtEnd ? (s.state === 'trialing' ? 'Then ' : '') + price(s.plan) + '. ' : '') + 'Manage or cancel anytime in your App Store account.'
    : (s.trialEligible ? s.trialDays + ' days free, then ' : '') + s.monthly + '/month or ' + s.yearly + '/year. Payment is charged to your Apple Account' + (s.trialEligible ? ' when the free trial ends' : '') + '. Your subscription renews automatically unless you cancel at least 24 hours before the current period ends. Manage or cancel anytime in your App Store account.';
  $('subscription-activate').hidden = allowed;
  $('subscription-activate').textContent = s.busy ? 'Opening the App Store…' : (s.trialEligible ? 'Try free, then ' : 'Subscribe, ') + price('month');
  $('subscription-existing').hidden = allowed;
  $('subscription-existing').textContent = (s.trialEligible ? 'Try free, then ' : 'Subscribe, ') + price('year');
  $('subscription-manage').hidden = !(allowed || problem);
  $('subscription-manage').textContent = 'Manage subscription ↗';
  $('subscription-refresh').hidden = false;
  $('subscription-refresh').textContent = s.checking || subscriptionAction === 'restore' ? 'Checking the App Store…' : 'Restore purchases';
  $('subscription-cancel').hidden = true;
  $('subscription-forget').hidden = true;
  $('subscription-delete').hidden = true;
  for (const action of ['activate','existing','manage','refresh']) $('subscription-' + action).disabled = !!subscriptionAction || s.busy || s.checking;
  $('store-legal').hidden = false;
  renderProgress('account-progress', s.busy || s.checking ? {title:s.busy?'Waiting for the App Store':'Checking your subscription', detail:s.busy?'Finish the purchase in the App Store window.':'Asking the App Store for your plan…'} : null);
  $('subscription-notice').textContent = s.notice || (!s.productsLoaded && !allowed ? 'Plans load from the App Store when you are online.' : '');
}
function renderSetappSubscription(s) {
  renderSignup(s, false);
  $('subscription').hidden = false;
  $('activation-intro').textContent = 'Your plan is in your Setapp account.';
  $('subscription-summary').textContent = 'Pro';
  $('subscription-status').hidden = false;
  $('subscription-status').textContent = 'Active';
  $('subscription-email').hidden = true;
  $('activation-next').hidden = true;
  $('subscription-details').textContent = 'Through Setapp. Your voice never leaves this Mac.';
  for (const action of ['activate','existing','refresh','cancel','forget','delete']) $('subscription-' + action).hidden = true;
  $('subscription-manage').hidden = false;
  $('subscription-manage').textContent = 'Your Setapp account ↗';
  $('subscription-manage').onclick = () => subscriptionActionRun('manage');
  $('subscription-manage').disabled = !!subscriptionAction;
  for (const id of ['activation-browser-steps','activation-code','activation-browser-note']) $(id).hidden = true;
  $('store-legal').hidden = false;
  renderProgress('account-progress', null);
  $('subscription-notice').textContent = s.notice || '';
}
const number = value => new Intl.NumberFormat().format(value);
function savedLabel(ms) { const minutes = Math.round(ms / 60000); return minutes < 1 ? 'under a minute' : minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + (minutes % 60) + ' min' : ''); }
let signupGate = false;
function placeSignup() {
  const card = $('account-signup'), slot = signupGate && activeSection !== 'activation' ? $('access-gate') : $('activation-signup-slot');
  if (card.parentElement !== slot) slot.append(card);
}
function focusSignup() {
  const input = $('signup-email');
  if (!signupGate || activeSection !== 'home' || $('signup-email-form').hidden || input.value || document.activeElement === input) return;
  setTimeout(() => { if (signupGate && activeSection === 'home' && !$('signup-email-form').hidden) input.focus(); }, 30);
}
function accessGate(s, banner) {
  if (!s || s.allowed !== false) return null;
  if (banner?.presentation === 'gate') return banner;
  return { id: s.state, presentation: 'gate', tone: 'blocked', title: s.recordingPrompt.title, body: s.recordingPrompt.detail, action: null };
}
function renderOverviewAccess(s, lifecycle) {
  const banner = lifecycle?.banner, gate = accessGate(s, banner);
  const line = !gate && banner && banner.presentation !== 'gate' ? banner : null;
  $('home').dataset.gated = String(!!gate);
  $('access-gate').hidden = !gate;
  const wasSignupGate = signupGate;
  signupGate = gate?.id === 'account_required';
  placeSignup();
  if (signupGate && !wasSignupGate) focusSignup();
  $('access-gate-plan').hidden = !gate || signupGate;
  if (gate && !signupGate) {
    $('access-gate-plan').dataset.tone = gate.tone;
    $('access-gate-title').textContent = gate.title;
    $('access-gate-body').textContent = gate.body;
    const since = lifecycle?.sinceAccount;
    $('access-gate-recap').hidden = !(gate.id === 'free_ended' && since?.words > 0);
    $('access-gate-recap').textContent = since?.words > 0 ? 'In your free days you dictated ' + number(since.words) + ' words and saved about ' + savedLabel(since.savedMs) + '.' : '';
    const action = gate.action, waiting = s.busy || s.watching;
    $('access-gate-action').textContent = action ? action.label : s.state === 'check_required' ? 'Check access' : s.store === 'app-store' ? 'See plans' : 'Open account';
    $('access-gate-action').onclick = () => action ? accountLink(action.target) : s.state === 'check_required' ? subscriptionActionRun('refresh') : navigate('activation');
    $('access-gate-action').disabled = !!s.busy || !!s.checking;
    $('access-gate-action').setAttribute('aria-busy', String(!!s.busy));
    const yearly = action?.target === 'trial';
    $('access-gate-secondary').hidden = !yearly;
    $('access-gate-secondary').textContent = yearly ? 'Or ' + s.yearly + ' a year' : '';
    $('access-gate-secondary').onclick = () => accountLink('trial_year');
    renderProgress('access-gate-progress', waiting ? { title: s.busy ? 'Opening your browser' : 'Waiting for your browser', detail: 'Finish there. This Mac unlocks by itself within a few seconds.' } : null);
    $('access-gate-notice').textContent = waiting ? '' : s.notice || '';
  }
  $('access-line').hidden = !line;
  if (line) {
    $('access-line').dataset.tone = line.presentation === 'reminder' ? 'warning' : 'info';
    $('access-line-title').textContent = line.title;
    $('access-line-body').textContent = line.body;
    const link = line.presentation === 'reminder' ? line.action : null;
    $('access-line-action').hidden = !link;
    $('access-line-action').textContent = link ? link.label : '';
    $('access-line-action').onclick = () => link && accountLink(link.target);
  }
}
function renderLifecycle(lifecycle) {
  const week = lifecycle?.week, last = lifecycle?.lastWeek;
  const show = week?.words > 0 ? week : last?.words > 0 ? last : null;
  $('stats-week').hidden = !show;
  if (show) {
    const label = show === week ? 'This week' : 'Last week';
    $('stats-week').replaceChildren(label + ': ', Object.assign(document.createElement('strong'), { textContent: number(show.words) + ' words' }), show.savedMs >= 60000 ? ', about ' + savedLabel(show.savedMs) + ' saved' : '');
  }
  const on = lifecycle?.reminders !== false, toggle = $('reminders-toggle');
  toggle.setAttribute('aria-checked', String(on));
  if (!actionBusy.has(toggle)) toggle.textContent = on ? 'On' : 'Off';
}
$('reminders-toggle').onclick = async () => {
  const toggle = $('reminders-toggle'), next = toggle.getAttribute('aria-checked') !== 'true';
  await runAction(toggle, { pending: next ? 'Turning on…' : 'Turning off…', reset: next ? 'On' : 'Off', failure: 'Could not change reminders. Please try again.' }, () => api.reminders(next));
  await status();
};
async function accountLink(target) {
  const result = await api.subscription('link', { action: target }).catch(() => false);
  if (result === false || result?.notice) feedback(result?.notice || 'Could not open your browser. Please try again.', true);
  else feedback(target === 'account' ? 'Your account opened in your browser.' : 'Opened in your browser. This app unlocks by itself when you are done.');
  await status();
}
function renderSubscription(s, appStatus) {
  if (!s) return;
  if (s.store === 'app-store') { renderStoreSubscription(s); return; }
  if (s.store === 'setapp') { renderSetappSubscription(s); return; }
  const date = value => new Intl.DateTimeFormat(undefined, {dateStyle:'medium', timeStyle:'short'}).format(value);
  const pending = !!s.pending, allowed = s.allowed, pro = allowed && s.state === 'pro';
  const signup = ['account_required', 'trying'].includes(s.state);
  renderSignup(s, signup, appStatus?.stats);
  $('subscription').hidden = signup;
  $('activation-intro').textContent = signup ? 'One free account works on Mac, Windows, iPhone and Android.' : 'Your plan, your billing and this Mac.';
  if (signup) { $('subscription-forget').hidden = true; $('subscription-delete').hidden = true; $('subscription-cancel').hidden = !pending; return; }
  const free = s.state === 'free', ended = s.state === 'free_ended', trial = s.state === 'trialing', paid = s.state === 'active';
  const problem = ['expired','payment_required','check_required','revoked'].includes(s.state);
  const price = s.plan === 'year' ? s.yearly + ' a year' : s.monthly + ' a month';
  $('subscription-summary').textContent = free ? 'Free days' : trial ? 'Free trial' : pro ? 'Pro' : paid ? 'Pro' : pending ? 'Connect this Mac' : s.state === 'payment_required' ? 'Payment needs attention' : s.state === 'expired' ? 'Your plan has ended' : ended ? 'Your free days are over' : problem ? 'Restore access' : 'Start your trial';
  $('subscription-status').hidden = !allowed;
  $('subscription-status').textContent = free ? 'Free' : s.cancelAtEnd ? 'Ends soon' : 'Active';
  $('subscription-email').hidden = !s.email;
  $('subscription-email').textContent = s.email ? 'Signed in as ' + s.email : '';
  $('activation-next').hidden = paid && !s.cancelAtEnd || pro;
  $('activation-next').textContent = pending ? 'Finish signing in and choose Connect this Mac in your browser.'
    : free ? 'Free until ' + date(s.until) + '. Start your ' + s.trialDays + '-day trial any time to keep dictating after that.'
    : ended ? 'Start your ' + s.trialDays + '-day trial to keep dictating. No charge until it ends.'
    : trial ? (s.cancelAtEnd ? 'Your trial ends ' + date(s.until) + '. You will not be charged.' : 'Trial until ' + date(s.until) + '. Then ' + price + '.')
    : paid && s.cancelAtEnd ? 'Your plan ends ' + date(s.until) + '. Keep it in billing if you change your mind.'
    : s.recordingPrompt.detail;
  $('subscription-details').textContent = pro ? 'Complimentary Pro access. No payment required.'
    : paid && !s.cancelAtEnd ? 'Renews ' + date(s.until) + ' at ' + price + '.'
    : free || ended || s.state === 'inactive' ? s.trialDays + '-day trial with a card, then ' + s.monthly + ' a month or ' + s.yearly + ' a year. Cancel before the trial ends and you pay nothing.' : '';
  $('activation-browser-steps').hidden = true;
  const primary = pending ? ['activate', 'Continue in browser ↗'] : free || ended || s.state === 'inactive' ? ['trial', 'Start ' + s.trialDays + '-day trial ↗']
    : s.state === 'payment_required' ? ['billing', 'Update payment method ↗'] : s.state === 'expired' ? ['subscribe', 'Restart my plan ↗']
    : trial || paid ? ['billing', s.cancelAtEnd ? 'Keep my plan ↗' : 'Manage billing ↗'] : ['refresh', 'Check access'];
  $('subscription-activate').hidden = !s.launched || pro;
  $('subscription-activate').textContent = s.busy ? 'Opening browser…' : primary[1];
  $('subscription-activate').onclick = () => primary[0] === 'activate' || primary[0] === 'refresh' ? subscriptionActionRun(primary[0]) : accountLink(primary[0]);
  $('subscription-existing').hidden = pending || !(free || ended || s.state === 'inactive');
  $('subscription-existing').textContent = 'Yearly: ' + s.yearly + ' ↗';
  $('subscription-existing').onclick = () => accountLink('trial_year');
  $('subscription-manage').hidden = !s.launched || !s.account;
  $('subscription-manage').textContent = 'Your account online ↗';
  $('subscription-manage').onclick = () => accountLink('account');
  $('subscription-refresh').hidden = !s.launched;
  $('subscription-refresh').textContent = s.checking || subscriptionAction === 'refresh' ? 'Checking…' : pending ? 'I’ve finished in the browser' : 'Check access';
  $('subscription-cancel').hidden = !pending;
  $('subscription-forget').hidden = !s.account;
  $('subscription-delete').hidden = !s.account;
  for (const action of ['activate','existing','manage','refresh','cancel','forget','delete']) $('subscription-' + action).disabled = !!subscriptionAction || s.busy || s.checking;
  $('activation-code').hidden = !pending;
  $('activation-code').textContent = pending ? 'Your Mac code: ' + s.pending.code + ' · Link expires ' + date(s.pending.expiresAt) : '';
  $('activation-browser-note').hidden = !(free || ended || s.state === 'inactive' || s.state === 'payment_required');
  $('activation-browser-note').textContent = 'Checkout and billing open in your browser, already signed in. This app unlocks by itself when you are done.';
  renderProgress('account-progress', s.busy || s.checking || s.watching ? {title:s.busy?'Opening your browser':s.watching?'Waiting for your browser':'Checking your access', detail:s.watching?'Finish there. This Mac unlocks by itself within a few seconds.':s.busy?'Secure checkout opens in your browser…':'Confirming your plan for this Mac…'} : null);
  $('subscription-notice').textContent = s.notice || (pending ? 'This window updates automatically when you connect your Mac in the browser.' : '');
}
let codeEmail = null, proCodeEmail = null, sendingCode = false, verifyingCode = false;
function renderSignup(s, visible, stats) {
  codeEmail = s.codeEmail || null;
  $('account-signup').hidden = !visible;
  if (!visible) return;
  const codeStep = !!s.codeEmail;
  const offer = windowsEdition && s.state === 'account_required' && s.tryEnded && s.trialArm === 'choice';
  const pro = offer && codeStep && proCodeEmail === codeEmail;
  $('signup-offer').hidden = !offer || codeStep;
  $('signup-skip-pro').hidden = !pro;
  $('signup-title').textContent = pro ? 'Confirm your email for Pro' : offer ? 'Keep dictating on this PC' : 'Create your free account';
  $('signup-lede').textContent = s.freeDays + ' days free. No card. Your voice never leaves this ' + (windowsEdition ? 'PC' : 'Mac') + '.';
  if (offer) {
    $('signup-lede').textContent = pro ? 'The code signs you in. Your trial starts only when you confirm on Stripe.'
      : 'Enter your email for a sign-in code. Your recordings stay on this PC.';
    $('signup-pro').textContent = 'Or try Pro for ' + s.trialDays + ' days';
    $('signup-terms-pro').textContent = 'Card required. Then ' + s.monthly + ' a month in the US. See local pricing at checkout. Cancel anytime.';
  }
  const tried = s.tryEnded && stats?.words > 0;
  $('signup-recap').hidden = !tried;
  $('signup-recap').textContent = offer && tried ? 'You dictated ' + number(stats.words) + ' words on this PC.'
    : tried ? (s.tryEndedBy === 'days' ? 'In your first day you dictated ' : 'In your ' + s.tryMinutes + ' minutes you dictated ') + number(stats.words) + ' words.' : '';
  $('signup-email-form').hidden = codeStep;
  $('signup-code-form').hidden = !codeStep;
  $('signup-sent').textContent = codeStep ? 'We sent a 6-digit code to ' + s.codeEmail + '. It works for 10 minutes.' : '';
  if (pro) $('signup-sent').textContent += ' If eligible, you’ll go to checkout for ' + s.trialDays + ' days free, then monthly billing at your local price.';
  $('signup-send').textContent = s.busy && !codeStep ? 'Sending…' : offer ? 'Continue free for ' + s.freeDays + ' days · No card' : 'Email me a code';
  $('signup-verify').textContent = s.busy && codeStep ? 'Checking…' : pro ? 'Continue to checkout' : 'Continue';
  for (const id of ['signup-send','signup-pro','signup-verify','signup-skip-pro','signup-resend','signup-other']) $(id).disabled = s.busy;
  $('signup-notice').textContent = s.notice || '';
  if (codeStep && document.activeElement !== $('signup-code') && !$('signup-code').value) setTimeout(() => $('signup-code').focus(), 30);
}
$('signup-email-form').onsubmit = async event => {
  event.preventDefault();
  const email = $('signup-email').value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $('signup-notice').textContent = 'Enter a valid email address.'; return; }
  if (sendingCode || codeEmail) return;
  sendingCode = true;
  const tryPro = event.submitter === $('signup-pro') && !$('signup-offer').hidden;
  proCodeEmail = tryPro ? email : null;
  try {
    const sent = await api.subscription('request-code', { email, tryPro });
    if (sent?.codeEmail !== email) proCodeEmail = null;
    $('signup-code').value = '';
    await status();
  } finally { sendingCode = false; }
};
$('signup-code-form').onsubmit = async event => {
  event.preventDefault();
  const code = $('signup-code').value.replace(/\D/g, '');
  if (code.length !== 6) { $('signup-notice').textContent = 'Enter the 6-digit code from the email.'; return; }
  if (verifyingCode || !codeEmail) return;
  verifyingCode = true;
  const requested = proCodeEmail === codeEmail ? proCodeEmail : null;
  try {
    const result = await api.subscription('verify-code', { code });
    if (result?.account) {
      proCodeEmail = null;
      $('signup-email').value = '';
      feedback(result.state === 'free' ? 'Your free account is ready. Your ' + result.freeDays + ' free days have started.' : 'Signed in as ' + result.email + '.');
      navigate('home');
      if (requested && requested.toLowerCase() === result.email?.toLowerCase() && ['free','free_ended','inactive'].includes(result.state)) {
        await accountLink('try_pro');
        return;
      }
    }
    await status();
  } finally { verifyingCode = false; }
};
$('signup-code').oninput = () => { const field = $('signup-code'); field.value = field.value.replace(/\D/g, '').slice(0, 6); if (field.value.length === 6) $('signup-code-form').requestSubmit(); };
$('signup-skip-pro').onclick = async () => { proCodeEmail = null; await status(); $('signup-code').focus(); };
$('signup-other').onclick = async () => { proCodeEmail = null; await api.subscription('cancel-code'); $('signup-code').value = ''; await status(); $('signup-email').focus(); };
$('signup-resend').onclick = async () => { if (!codeEmail) return; await api.subscription('request-code', { email: codeEmail }); $('signup-code').value = ''; feedback('We sent a new code.'); await status(); };
$('signup-terms').onclick = () => void api.subscription('terms');
$('signup-privacy').onclick = () => void api.subscription('privacy');
async function subscriptionActionRun(action) {
  if (subscriptionAction) return;
  if(action==='forget' && !await confirmAction('Sign out on this Mac?','Dictation pauses until you sign in again with your email. Your saved history stays here. This does not cancel billing.','Sign out'))return;
  if(action==='delete-account' && !await confirmAction('Delete your account?','Your account is removed with everything kept for it, any plan stops at once, and every device signs out. Your saved history on this Mac stays.','Delete account'))return;
  if(action==='cancel' && !await confirmAction('Start setup over?','The current browser connection link will stop working. You can create a new link from this app.','Start over'))return;
  subscriptionAction = action;
  for (const button of document.querySelectorAll('.activation-actions button, .activation-management button')) button.disabled = true;
  if (action === 'refresh' || action === 'restore') $('subscription-refresh').textContent = action === 'restore' ? 'Checking the App Store…' : 'Checking connection…';
  try { const result=await api.subscription(action);if(result===false)throw new Error();if(action==='manage')feedback(storeBilling?'Your App Store subscriptions opened.':setappEdition?'Your Setapp account opened in your browser.':'Your account opened in your browser.');if(action==='forget')feedback('Signed out on this Mac. Your saved history is still available.');if(action==='delete-account')feedback('Your account is deleted. Your saved history is still on this Mac.'); }
  catch { $('subscription-notice').textContent = 'Could not complete this action. Please try again.'; feedback('Could not complete the account action. Finish any dictation and try again.',true); }
  finally { subscriptionAction = null; await status(); }
}
const storeActions = { activate: 'purchase-month', existing: 'purchase-year', refresh: 'restore' };
for (const action of ['refresh','cancel','forget']) $('subscription-' + action).onclick = () => subscriptionActionRun(storeBilling ? storeActions[action] || action : action);
$('subscription-delete').onclick = () => subscriptionActionRun('delete-account');
function bindStoreButtons() { for (const action of ['activate','manage']) $('subscription-' + action).onclick = () => subscriptionActionRun(storeActions[action] || action); $('subscription-existing').onclick = () => subscriptionActionRun('purchase-year'); }
$('store-terms').onclick = () => void api.subscription('terms');
$('store-privacy').onclick = () => void api.subscription('privacy');
window.refreshAppStatus = status;

let wordsState = { words: [], declined: [], history: [] }, wordsRules = null, proposalsRun = 0;
const rules = () => (wordsRules ??= import('./custom-words.mjs'));
function selectedIn(node) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !node.contains(selection.anchorNode) || !node.contains(selection.focusNode)) return '';
  return selectedTerm(selection.toString());
}
let correction = null, savedCorrection = null, correctionRun = 0, wordsLoad = 0;
const phrase = $('fix-phrase'), spelling = $('words-word'), heardField = $('words-heard');
const segmentWords = new Intl.Segmenter(undefined, { granularity: 'word' });
function hidePreview() {
  $('fix-heading').textContent = 'Preview with your spellings';
  $('fix-result').hidden = true; $('fix-copy').hidden = true; $('fix-more').hidden = true;
  $('fix-preview').textContent = ''; $('fix-status').textContent = '';
}
function correctionMode(active) {
  const input = active ? heardField : spelling;
  input.parentElement.prepend(input.labels[0], input);
  const last = active ? spelling : heardField;
  last.after($('fix-saved'), $('fix-save'));
  $('fix-save').hidden = !active;
  $('words-add').hidden = active;
  $('fix-source').hidden = !active;
}
function endCorrection() {
  ++correctionRun; ++wordsLoad;
  if (!correction && !savedCorrection) return;
  correction = null; savedCorrection = null; phrase.value = ''; spelling.value = ''; heardField.value = '';
  correctionMode(false); $('fix-saved').hidden = true;
  $('words-form').before($('fix-result'));
  $('fix-choices').replaceChildren(); $('words-notice').textContent = ''; hidePreview();
}
function renderSavedChoices() {
  const box = $('fix-choices');
  box.replaceChildren();
  $('fix-saved').hidden = true;
  if (!correction || !heardField.value.trim()) return;
  for (const item of wordsState.words.slice(-3).reverse()) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = item.word;
    button.onclick = () => { spelling.value = item.word; spelling.focus(); void previewCorrection(); };
    box.append(button);
  }
  $('fix-saved').hidden = !box.childElementCount;
}
$('fix-close').onclick = () => { endCorrection(); spelling.focus(); };
function teachWord(heard, row) {
  endCorrection();
  navigate('words');
  correction = { id: row.id, text: row.text };
  hideFeedback(); correctionMode(true); phrase.value = row.text;
  $('words-form').after($('fix-result'));
  $('words-notice').textContent = '';
  spelling.value = ''; heardField.value = heard; renderSavedChoices();
  document.querySelector('main').scrollTop = 0;
  if (heard) spelling.focus(); else { phrase.focus(); phrase.setSelectionRange(0,0); }
}
$('fix-latest').onclick = async () => {
  const request = ++correctionRun;
  const rows = await api.list(0).catch(() => null);
  if (request !== correctionRun || activeSection !== 'home') return;
  const row = rows?.find(entry => entry.text && !['audio-saved','recording'].includes(entry.status));
  if (row) teachWord('', row); else navigate('history');
};
function pickPhrase(click) {
  if (!correction) return;
  let start = phrase.selectionStart, end = phrase.selectionEnd;
  if (click && start === end) {
    const part = segmentWords.segment(phrase.value).containing(start);
    if (!part?.isWordLike) return;
    start = part.index; end = start + part.segment.length;
    phrase.setSelectionRange(start,end);
  }
  if (start === end) return;
  const heard = selectedTerm(phrase.value.slice(start,end));
  if (heard !== heardField.value) spelling.value = '';
  heardField.value = heard; renderSavedChoices();
  $('words-notice').textContent = heard ? '' : 'Select a word or phrase of up to 64 characters.';
  void previewCorrection();
  if (click && heard) spelling.focus();
}
phrase.onclick = () => pickPhrase(true);
phrase.onkeyup = event => {
  if (event.key === 'Enter') { event.preventDefault(); pickPhrase(true); }
  else if (event.shiftKey || event.key === 'Shift') pickPhrase(false);
};
function selectedTerm(text) {
  const term = text.replace(/\s+/gu,' ').trim().replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu,'');
  return term.length <= 64 ? term : '';
}
function correctedText(module, row, words, word, heard) {
  if (!word || !heard) return null;
  const next = module.addWord(words, word, heard);
  if (!next || module.applyWords(heard, next) !== word) return null;
  let matched = false;
  const preview = module.applyWords(row.text, next, hit => {
    if (hit.word === word && module.plainKey(hit.span) === module.plainKey(heard)) matched = true;
  });
  return matched && preview !== row.text ? preview : null;
}
async function previewCorrection() {
  const request = ++correctionRun, row = correction;
  if (!row) return;
  hidePreview();
  const word = spelling.value.normalize('NFC').trim(), heard = heardField.value.trim();
  if (!word || !heard) return;
  const module = await rules().catch(() => null);
  if (request !== correctionRun || row !== correction || !module) return;
  const preview = correctedText(module, row, wordsState.words, word, heard);
  if (!preview) return;
  $('fix-preview').textContent = preview;
  $('fix-status').textContent = 'Saving keeps the original in History. You can copy the corrected text next.';
  $('fix-result').hidden = false;
}
for (const field of [spelling,heardField]) field.addEventListener('input', () => {
  if (savedCorrection) { savedCorrection = null; hidePreview(); }
  if (field === heardField) renderSavedChoices();
  if (correction) { $('words-notice').textContent = ''; void previewCorrection(); }
});
async function saveCorrection(word, heard) {
  if (actionBusy.has($('fix-save'))) return;
  const row = correction, request = ++correctionRun;
  const module = await rules().catch(() => null);
  if (request !== correctionRun || row !== correction) return;
  const preview = module && correctedText(module,row,wordsState.words,word,heard);
  if (!preview) {
    $('words-notice').textContent = heard ? 'This would not fix the selected spelling. Check both fields or remove a conflicting entry from Words.' : 'Choose the word to fix in your dictation first.';
    (heard ? spelling : phrase).focus(); return;
  }
  let answer;
  ++wordsLoad;
  const ok = await runAction($('fix-save'), { failure: 'Could not save this correction. Check your word list and try again.' },
    async () => { answer = await api.words('add',{ word, heard, fromHistory: row.id, preview }); return answer; });
  if (!ok) return;
  if (request !== correctionRun || row !== correction) { if (activeSection === 'words') void loadWords(); return; }
  endCorrection();
  renderWords(answer);
  savedCorrection = row;
  $('words-notice').textContent = '';
  $('fix-preview').textContent = preview;
  $('fix-heading').textContent = 'Corrected text';
  $('fix-status').textContent = 'Saved on this computer. Try dictating it in another app. To fix the current document, paste this copy over the original.';
  $('fix-result').hidden = false; $('fix-copy').hidden = false; $('fix-more').hidden = false;
  document.querySelector('main').scrollTop = 0; $('fix-copy').focus();
}
$('fix-more').onclick = () => { if (savedCorrection) teachWord('', savedCorrection); };
$('fix-copy').onclick = async () => {
  const row = savedCorrection, preview = $('fix-preview').textContent;
  if (!row || !preview || $('fix-copy').hidden) return;
  await runAction($('fix-copy'), { done: 'Copied', inline: true, success: 'Corrected text copied.', failure: 'History or Words changed. Check the latest text before copying.' },
    () => api.words('copy-correction',{ id: row.id, preview }));
};
async function loadWords() {
  const request = ++wordsLoad;
  const answer = await api.words('list').catch(() => null);
  if (request !== wordsLoad || activeSection !== 'words') return;
  if (!answer) { $('words-notice').textContent = 'Could not load your words. Close and reopen this window.'; return; }
  renderWords(answer);
  if (correction && (spelling.value || heardField.value)) void previewCorrection();
}
function renderWords(answer) {
  if (savedCorrection && JSON.stringify(wordsState.words) !== JSON.stringify(answer.words)) endCorrection();
  wordsState = answer; renderSavedChoices();
  const { words } = answer;
  $('words-count').textContent = words.length ? String(words.length) : '';
  $('words-empty').hidden = words.length > 0;
  const list = $('words-list'); list.replaceChildren();
  for (const item of words) {
    const row = document.createElement('li'), main = document.createElement('div'), name = document.createElement('strong'), remove = document.createElement('button');
    main.className = 'word-main'; name.textContent = item.word; main.append(name);
    if (item.heard.length) {
      const forms = document.createElement('span'); forms.className = 'word-forms'; forms.append(document.createTextNode('when Yap writes'));
      for (const heard of item.heard) {
        const chip = document.createElement('span'), label = document.createElement('span'), drop = document.createElement('button');
        chip.className = 'word-form'; label.textContent = heard; drop.textContent = '×'; drop.setAttribute('aria-label', 'Stop writing “' + heard + '” as ' + item.word);
        drop.onclick = () => wordAction(drop, 'remove-form', { word: item.word, heard }, '“' + heard + '” stays as Yap writes it.');
        chip.append(label, drop); forms.append(chip);
      }
      main.append(forms);
    }
    remove.className = 'history-delete'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', 'Remove ' + item.word);
    remove.onclick = () => wordAction(remove, 'remove', { word: item.word }, item.word + ' removed.');
    row.append(main, remove); list.append(row);
  }
  void renderProposals(answer);
}
async function renderProposals(answer) {
  const run = ++proposalsRun;
  let proposals = [];
  try { const { findSoundAlikes } = await rules(); if (run === proposalsRun) proposals = findSoundAlikes(answer.history, answer.words, answer.declined); }
  catch { proposals = []; }
  if (run !== proposalsRun) return;
  const proposalList = $('words-proposal-list'); proposalList.replaceChildren();
  for (const proposal of proposals) {
    const row = document.createElement('li'), line = document.createElement('p'), actions = document.createElement('div'), yes = document.createElement('button'), no = document.createElement('button');
    const heard = document.createElement('strong'), word = document.createElement('strong');
    heard.textContent = proposal.heard; word.textContent = proposal.word;
    line.append(document.createTextNode('Yap wrote '), heard, document.createTextNode(proposal.count > 1 ? ' in ' + proposal.count + ' dictations. Is it ' : '. Is it '), word, document.createTextNode('?'));
    actions.className = 'actions'; yes.textContent = 'Yes, write ' + proposal.word; no.textContent = 'No'; no.className = 'text-button';
    yes.onclick = () => wordAction(yes, 'accept', { word: proposal.word, heard: proposal.heard }, 'From now on “' + proposal.heard + '” is written ' + proposal.word + '.');
    no.onclick = () => wordAction(no, 'decline', { word: proposal.word, heard: proposal.heard }, 'Left as it is.');
    actions.append(yes, no); row.append(line, actions); proposalList.append(row);
  }
  $('words-proposals').hidden = proposals.length === 0;
}
async function wordAction(button, action, value, success) {
  let answer = null;
  const ok = await runAction(button, { success, failure: 'Could not save your words. Try again.' }, async () => { answer = await api.words(action, value); return answer; });
  if (ok && answer) { endCorrection(); renderWords(answer); $('words-notice').textContent = ''; }
  return ok;
}
$('words-form').onsubmit = async event => {
  event.preventDefault();
  const word = $('words-word').value.trim(), heard = $('words-heard').value.trim();
  if (!word) { $('words-notice').textContent = 'Type the word the way it should be written.'; $('words-word').focus(); return; }
  if (correction) return saveCorrection(word.normalize('NFC'), heard);
  const ok = await wordAction($('words-add'), 'add', { word, heard }, heard ? '“' + heard + '” will be written ' + word + '.' : word + ' added.');
  if (ok) { $('words-word').value = ''; $('words-heard').value = ''; $('words-word').focus(); }
};
