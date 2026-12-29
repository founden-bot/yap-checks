(() => {
  let selected = null, open = true, latest = null, key = '', expanded = true, wasReady = false, previousDone = {}, practiceWords = '', armed = false, keyboardStep = false, dictateStep = false, soundStep = false;
  let armedAt = 0, clickTimer = null;
  const CLICK_AFTER_MS = 20000;
  let lesson = 'hold', heard = {}, heldInstead = false, wasRecording = false, wentHandsFree = false;
  const $ = id => document.getElementById(id);
  let keyOffered = false, keyWanted = false, provenUntil = 0;
  const recorder = window.createKeyRecorder?.($('setup-key-recorder'), { status: () => latest, patient: true, onChange: view => {
    $('setup-key-now').hidden = view.phase !== 'closed';
    if (view.phase === 'proved' && !provenUntil) { provenUntil = Date.now() + 1500; setTimeout(() => { if (latest) render(latest, true); }, 1550); }
    if (view.phase !== 'proved') provenUntil = 0;
    if (view.phase === 'closed' && ['proving', 'proved', 'unproved'].includes(view.closed)) void window.historyAPI.changeShortcut('keep');
  } });
  const node = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
  function keysLine(tag, value, s, text) {
    const el = node(tag);
    for (const part of value.split(/(\{\{shortcut\}\}|\{\{lock\}\})/)) {
      if (part === '{{shortcut}}' || part === '{{lock}}') {
        const shortcut = part === '{{shortcut}}';
        const keys = node('span', '', 'practice-keys');
        keys.append(...(shortcut ? s.hotkeyKeys : [s.lockKey || s.lockKeyName || 'Space']).map(name => node('kbd', name)));
        keys.setAttribute('aria-label', shortcut ? s.hotkeyName : s.lockKeyName || 'Space');
        el.append(keys);
      } else if (part) el.append(document.createTextNode(text(part)));
    }
    return el;
  }
  function render(s, force = false) {
    if (!s.setupGuide) return;
    latest = s;
    if (s.recording === 'recording') { if (!wasRecording) wentHandsFree = false; if (s.recordingHandsFree) wentHandsFree = true; }
    wasRecording = s.recording === 'recording';
    const speech = s.speech === 'ready' || (s.speechDownloaded === true && s.speech === 'idle' && s.speechReadyOnce !== false);
    const hasPractice = s.setupGuide.some(row => row.id === 'practice');
    const done = {microphone:s.microphone === 'granted', accessibility:s.accessibility, key:keyDone(s), speech, practice:s.firstDictationDone || !!practiceWords, notifications:s.notifications?.permission === 'granted' && s.notifications.alerts};
    const permissions = ['microphone','accessibility'];
    const required = hasPractice ? [...permissions, 'practice'] : permissions;
    const complete = required.filter(id => done[id]).length;
    const permissionsReady = permissions.every(id => done[id]) && !s.installation?.required;
    const ready = permissionsReady && (!hasPractice || done.practice);
    const steps = s.setupGuide.map(row => row.id);
    const next = () => steps.find(id => id !== 'notifications' && !done[id]) || steps.find(id => !done[id]) || selected;
    if (!selected) { selected = [...permissions, 'key'].find(id => steps.includes(id) && !done[id]) || (hasPractice && !done.practice && speech ? 'practice' : 'speech'); expanded = !ready; }
    if (selected !== 'practice' && !(selected === 'key' && keyBusy()) && previousDone[selected] === false && done[selected]) { selected = next(); open = true; }
    if (previousDone.microphone === true && !done.microphone) { selected = 'microphone'; expanded = true; open = true; }
    if (!steps.includes(selected)) selected = steps.find(id => !done[id]) || steps[0];
    previousDone = selected === 'key' && keyBusy() ? { ...done, key: false } : done;
    if (!wasReady && permissionsReady && key) $('setup-feedback').textContent = s.platform === 'win32' || s.appStore ? 'Microphone access is ready.' : 'Microphone and keyboard access are ready.';
    wasReady = permissionsReady;
    const counted = steps.filter(id => id !== 'notifications');
    const finished = counted.filter(id => done[id]).length;
    $('setup-title').textContent = ready ? 'Setup complete' : 'Setup';
    $('setup-completion').max = counted.length;
    $('setup-completion').value = finished;
    $('setup-completion').setAttribute('aria-valuetext', `${finished} of ${counted.length} steps done`);
    $('setup-progress').textContent = `${finished} of ${counted.length} done`;
    $('setup-toggle').hidden = !ready;
    $('setup-toggle').textContent = expanded ? 'Hide steps' : 'Show steps';
    $('setup-toggle').setAttribute('aria-expanded', String(expanded));
    $('setup-body').hidden = !expanded;
    $('setup-test').hidden = !ready;
    $('home').dataset.setup = ready ? 'done' : 'open';
    $('home').dataset.access = done.accessibility === false ? 'missing' : 'ok';
    $('setup-install-state').hidden = !s.installation?.required;
    $('setup-install-state').textContent = s.installation?.required ? 'First move ' + s.name + ' to Applications: use Install in Applications above.' : '';
    const practicing = selected === 'practice' && open;
    const choosing = selected === 'key' && open && expanded && !$('home').hidden;
    offerKey(s, choosing, done.key);
    recorder?.follow(s);
    arm(practicing && expanded && speech && s.subscription?.allowed !== false && !$('home').hidden && document.visibilityState === 'visible');
    const clickOffered = armed && armedAt > 0 && Date.now() - armedAt >= CLICK_AFTER_MS;
    const nextKey = JSON.stringify([open,s.speechPreparation?.stage,Math.round((s.speechPreparation?.loaded || 0) / 1e7),s.installation?.required,lesson,heldInstead,s.name,done,s.microphone,s.microphoneCheck,s.speech,s.notifications,selected,s.shortcutRegistered,s.hotkeyName,s.hotkey,s.keyConfirmed,practicing && s.recording,practicing && s.recordingHandsFree,s.globeKey,s.keyWatcher,s.shortcutBackup?.name,practiceWords,expanded,clickOffered,s.speechFailure?.reason,s.microphoneWhy]);
    if (!force && key === nextKey) return;
    key = nextKey;
    const text = value => value.replaceAll('{{company}}',s.name).replaceAll('{{modelSize}}',s.modelSize).replaceAll('{{shortcut}}',s.hotkeyName)
      .replaceAll('{{lock}}',s.lockKeyName || 'Space').replaceAll('{{device}}',s.platform === 'win32' ? 'PC' : 'Mac');
    const microphoneFailure = !done.microphone && s.microphoneWhy ? s.setupGuide.find(row => row.id === 'microphone')?.failures?.[s.microphoneWhy] || null : null;
    const detail = $('setup-detail'), focused = detail.contains(document.activeElement) ? document.activeElement.id : '';
    const list = $('setup-steps'); list.replaceChildren();
    const current = steps.find(id => id !== 'notifications' && !done[id]);
    let number = 0;
    for (const guide of s.setupGuide) {
      const optionalRow = guide.id === 'notifications';
      if (!optionalRow) number += 1;
      const row = node('li', '', 'setup-row');
      row.dataset.state = done[guide.id] ? 'done' : guide.id === current ? 'current' : 'later';
      const head = node('button', '', 'setup-row-head'); head.type = 'button';
      const isOpen = guide.id === selected && open;
      head.setAttribute('aria-expanded', String(isOpen));
      if (isOpen) head.setAttribute('aria-controls', 'setup-detail');
      const state = rowState(s, guide.id, done, speech, microphoneFailure);
      head.append(node('span', done[guide.id] ? '✓' : optionalRow ? '' : String(number), 'setup-check'), node('span', guide.title, 'setup-row-title'), node('span', state, 'setup-row-state'), chevron());
      head.setAttribute('aria-label', `${guide.title}: ${done[guide.id] ? 'done' : state}`);
      head.onclick = () => { if (selected === guide.id) open = !open; else { selected = guide.id; open = true; } render(latest, true); };
      row.append(head);
      if (isOpen) row.append(detail);
      list.append(row);
    }
    if (!open) $('setup-parking').append(detail);
    if (focused) $(focused)?.focus({ preventScroll: true });
    const guide = s.setupGuide.find(row=>row.id===selected);
    const taught = practicing ? lessonOf(s, guide) : null;
    $('setup-guide-title').textContent = taught ? taught.title : '';
    $('setup-guide-title').hidden = !taught || taught.title === guide.title;
    $('setup-purpose').textContent = text(taught ? taught.purpose : guide.purpose);
    const troubled = selected === 'microphone' ? microphoneFailure : null;
    if (troubled?.text) $('setup-purpose').textContent = text(troubled.text);
    const nothingToOpen = !!troubled && !troubled.settings;
    $('setup-path').textContent = practicing || nothingToOpen ? '' : text(troubled?.path || guide.path || '');
    $('setup-path').hidden = !$('setup-path').textContent;
    const denied = selected === 'microphone' && s.platform !== 'win32' && !done.microphone && (troubled ? troubled.settings === 'microphone' : s.microphone !== 'not-determined') ? guide.denied || null : null;
    const asking = selected === 'microphone' && s.platform !== 'win32' && !done.microphone && !troubled && !denied;
    if (asking) $('setup-path').hidden = true;
    $('setup-speech-wrap').hidden = !(selected === 'speech' || (practicing && !speech));
    $('setup-recheck').hidden = practicing || asking || ['speech', 'key'].includes(selected) || !!done[selected];
    $('setup-key').hidden = selected !== 'key';
    $('setup-key-caps').replaceChildren(...s.hotkeyKeys.map(name => node('kbd', name)));
    const keyed = s.shortcutBackup ? { ...s, hotkeyKeys: s.shortcutBackup.keys, hotkeyName: s.shortcutBackup.name } : s;
    const instructions=$('setup-instructions');
    instructions.replaceChildren(...(taught ? taught.steps || [] : troubled?.steps || denied?.steps || guide.steps || []).map((step, index)=>{
      const item = practicing ? keysLine('li', step, keyed, text) : stepItem(step, text);
      if (taught && index === taught.current) item.className = 'current';
      return item;
    }));
    instructions.hidden = (!!taught && lesson === 'finished') || nothingToOpen || !instructions.children.length;
    const microphoneHelp = troubled && troubled.settings !== 'microphone' ? ' ' : '';
    const globe = practicing && s.globeKey ? globeLine(s.globeKey) : '';
    const keyTrouble = practicing && speech && !!s.keyWatcher && s.keyWatcher !== 'ok';
    const keyboardReady = practicing && speech && !!globe;
    const offerClick = practicing && speech && !practiceWords && clickOffered && !keyboardReady;
    dictateStep = keyTrouble || offerClick;
    const trouble = keyTrouble ? s.hotkeyName + ' isn’t reaching ' + s.name + ' on this ' + (s.platform === 'win32' ? 'PC' : 'Mac') + '. '
      + (s.shortcutBackup ? 'Use ' + s.shortcutBackup.name + ' instead: tap it, speak, tap it again. Or click Start dictating.' : 'Click Start dictating to say your first sentence.')
      : offerClick ? 'Or click Start dictating, say your sentence, then click Finish dictating.' : '';
    const failures = s.setupGuide.find(row => row.id === 'speech')?.failures || {};
    const failure = !speech && s.speechFailure ? text((failures[s.speechFailure.reason] || failures.unknown)?.text || '') : '';
    const permissionStep = ['microphone', 'accessibility', 'notifications'].includes(selected);
    $('setup-help').textContent = practicing ? (keyboardReady ? '' : failure || globe) : permissionStep ? '' : text(guide.help || '');
    $('setup-help').hidden = !$('setup-help').textContent;
    const more = permissionStep && !microphoneHelp && !nothingToOpen ? text(denied?.help || guide.help || '') : '';
    $('setup-more-text').textContent = more;
    $('setup-more').hidden = !more;
    $('setup-practice').hidden = !practicing;
    if (!practicing) $('practice-success').hidden = true;
    if (practicing) renderPractice(keyed, guide, speech, text, taught);
    const action=$('setup-action');
    const speechAction = selected === 'speech' || (practicing && !speech);
    keyboardStep = keyboardReady && !dictateStep;
    const checkingMicrophone = selected === 'microphone' && s.microphone === 'checking';
    soundStep = !!troubled && troubled.settings === 'sound';
    action.hidden = selected === 'key' ? true : practicing ? !dictateStep && !keyboardStep && (speech || s.speech === 'loading') : done[selected] || checkingMicrophone || nothingToOpen || (selected === 'speech' && s.speech === 'loading');
    action.disabled=speechAction && s.speech==='loading';
    action.setAttribute('aria-busy', String(speechAction && s.speech==='loading'));
    action.disabled = dictateStep ? ['starting','transcribing','delivering','preparing','cancelling'].includes(s.recording) : action.disabled;
    action.textContent=dictateStep ? (s.recording === 'recording' ? 'Finish dictating' : 'Start dictating') : keyboardStep ? 'Open Keyboard settings' : selected==='microphone' ? (soundStep ? 'Open Sound settings' : s.microphone==='not-determined'?guide.action:'Open Microphone settings') : selected==='accessibility' ? 'Open Accessibility settings' : selected==='notifications' ? (s.notifications?.permission==='not-determined'?guide.action:'Open Notifications settings') : s.speech==='loading'?'Preparing speech model…':'Prepare speech model';
    const speechWhy = selected === 'speech' && !practicing && failure;
    $('setup-confirmation').hidden = (practicing && !keyboardStep && !dictateStep) || (selected === 'speech' && s.speech === 'loading' && !speechWhy);
    $('setup-confirmation').textContent = dictateStep ? trouble : keyboardStep ? globe : speechWhy ? failure : selected === 'key' ? '' : done[selected] ? (selected==='speech'?'✓ Speech model ready.': selected==='notifications' ? '✓ Notifications are on.' : s.platform==='win32' ? '✓ ' + s.name + ' can hear your microphone.' : '✓ Allowed. macOS confirmed it.')
      : checkingMicrophone ? 'Checking that ' + s.name + ' can hear your microphone…'
      : selected==='notifications' ? 'Optional. Dictation works without it.' : troubled ? 'We try the microphone again when you come back, or choose Check again.' : '';
    if (!$('setup-confirmation').textContent) $('setup-confirmation').hidden = true;
    const globePicture = keyboardStep && guide.globe;
    $('setup-globe').replaceChildren(...(globePicture ? [picture(guide.globe, text)] : []));
    $('setup-globe').hidden = !globePicture;
  }
  function rowState(s, id, done, speech, microphoneFailure) {
    if (id === 'key') return s.hotkey;
    if (done[id]) return id === 'speech' ? 'Ready' : id === 'practice' ? 'Done' : id === 'notifications' ? 'On' : 'Allowed';
    if (id === 'microphone') return s.microphone === 'checking' ? 'Checking…' : microphoneFailure && microphoneFailure.settings !== 'microphone' ? 'Not working' : 'Needs your OK';
    if (id === 'accessibility') return 'Needs your OK';
    if (id === 'speech') {
      if (s.speech === 'error' || s.speechFailure) return 'Trying again';
      if (s.speech !== 'loading') return 'Starts by itself';
      const loaded = s.speechPreparation?.stage === 'model' ? s.speechPreparation.loaded : 0;
      return loaded > 0 ? 'Downloading, ' + new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(loaded / 1e6) + ' MB' : 'Getting ready…';
    }
    if (id === 'practice') return speech ? 'Next' : 'After the model';
    return 'Optional';
  }
  const keyDone = s => s.keyConfirmed === true || s.firstDictationDone || !!practiceWords;
  const keyBusy = () => !!recorder && recorder.phase !== 'closed' && (recorder.phase !== 'proved' || Date.now() < provenUntil);
  function offerKey(s, choosing, done) {
    if (!recorder) return;
    if (!choosing) { if (recorder.phase !== 'closed') void recorder.close(); keyOffered = false; return; }
    if (!keyOffered) void window.historyAPI.shown?.('key')?.catch(() => {});
    if (keyWanted) { keyWanted = false; keyOffered = true; void recorder.open('hold'); return; }
    if (keyOffered || done || !s.shortcutRegistered || !document.hasFocus()) return;
    keyOffered = true; void recorder.check();
  }
  function chevron() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.classList.add('setup-chevron');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', 'm8 10 4 4 4-4');
    svg.append(path); return svg;
  }
  function picture(step, text) {
    const figure = node('figure', '', 'setup-picture');
    const img = document.createElement('img');
    img.srcset = `setup-pictures/${step.picture} ${step.density || 2}x`;
    img.dataset.density = String(step.density || 2);
    img.alt = text(step.alt || '');
    img.decoding = 'async';
    figure.append(img);
    return figure;
  }
  function stepItem(step, text) {
    const item = node('li');
    if (typeof step === 'string') { item.append(node('span', text(step))); return item; }
    item.append(node('span', text(step.text)));
    if (step.picture) item.append(picture(step, text));
    return item;
  }
  function lessonOf(s, guide) {
    const store = s.appStore && guide.appStore ? guide.appStore : {};
    const tries = guide.lessons || [];
    const backup = !!s.shortcutBackup && guide.backup;
    const current = lesson === 'handsFree' && (backup || !tries[1]) ? 'finished' : lesson;
    if (current === 'finished') {
      const finished = { ...guide.finished, ...store.finished };
      return { ...finished, id: 'finished', steps: [], before: tries[1] && heard.handsFree ? { ...tries[1], ...store.lessons?.handsFree } : tries[0], words: heard.handsFree || heard.hold };
    }
    const index = current === 'handsFree' ? 1 : 0;
    const base = tries[index] || { title: guide.title, purpose: guide.purpose, steps: guide.steps, cues: {} };
    const taught = { ...base, ...(index === 1 ? store.lessons?.handsFree : null) };
    if (backup && index === 0) taught.cues = guide.backup;
    const recording = s.recording === 'recording', writing = ['transcribing', 'delivering', 'preparing'].includes(s.recording);
    taught.current = writing ? 2 : recording ? (index === 1 && !s.recordingHandsFree ? 0 : 1) : 0;
    taught.cue = !taught.cues ? '' : writing ? taught.cues.writing : recording ? (index === 1 && !s.recordingHandsFree ? taught.cues.holding : taught.cues.recording) : taught.cues.idle;
    taught.before = index === 1 ? tries[0] : null;
    taught.words = index === 1 ? heard.hold : '';
    taught.anywhere = index === 1 ? (store.anywhere || guide.anywhere) : '';
    return taught;
  }
  function renderPractice(s, guide, speech, text, taught) {
    const say = value => text(String(value || ''));
    const finished = taught?.id === 'finished';
    const cue = $('practice-cue');
    cue.replaceChildren(...(speech && taught?.cue ? keysLine('span', taught.cue, s, say).childNodes : []));
    cue.hidden = !speech || !taught?.cue || finished;
    const success = $('practice-success');
    success.replaceChildren();
    if (taught?.words) {
      success.append(node('strong', '✓ ' + say(taught.before?.done || '')), node('q', taught.words));
      if (taught.anywhere) success.append(node('span', say(taught.anywhere), 'practice-anywhere'));
    }
    success.hidden = !taught?.words;
    const box = $('practice-words');
    const own = finished ? '' : (lesson === 'handsFree' ? heard.handsFree : heard.hold) || '';
    box.textContent = own || 'Your words appear here';
    box.dataset.empty = String(!own);
    box.dataset.listening = String(s.recording === 'recording');
    box.hidden = finished;
    $('practice-settings').hidden = !finished;
    $('practice-key').hidden = finished || s.recording === 'recording' || !!s.shortcutBackup;
    $('practice-key').textContent = 'Use another key than ' + s.hotkeyName;
    if (finished) $('practice-settings').textContent = say(taught.settings);
    const state = $('practice-state');
    state.dataset.tone = finished ? 'done' : '';
    state.textContent = !speech ? text(guide.waiting) : heldInstead && lesson === 'handsFree' && s.recording !== 'recording' ? say(taught?.held)
      : finished || taught?.cue ? '' : s.recording === 'recording' ? 'Listening… let go when you’re done.' : 'Ready when you are.';
    state.hidden = !state.textContent;
  }
  function globeLine(action) {
    const does = { emoji: 'opens the emoji picker', input: 'switches your keyboard language', dictation: 'starts Apple dictation' }[action] || 'may open emoji or switch your keyboard language';
    return 'On this Mac, Fn (🌐) also ' + does + '. In Keyboard settings, set “Press 🌐 key to” to Do Nothing, so Fn only dictates.';
  }
  function arm(value) {
    if (value === armed) return;
    armed = value;
    clearTimeout(clickTimer); clickTimer = null; armedAt = value ? Date.now() : 0;
    if (value) clickTimer = setTimeout(() => { clickTimer = null; if (latest) render(latest, true); }, CLICK_AFTER_MS);
    void window.historyAPI.practice?.(value)?.catch(() => {});
    if (value) void window.historyAPI.shown?.('practice')?.catch(() => {});
  }
  window.historyAPI.onPracticeText?.(words => {
    practiceWords = String(words || '');
    if (practiceWords) {
      if (lesson === 'hold') { heard.hold = practiceWords; lesson = 'handsFree'; heldInstead = false; }
      else if (lesson === 'handsFree') {
        if (wentHandsFree || latest?.shortcutBackup) { heard.handsFree = practiceWords; lesson = 'finished'; heldInstead = false; }
        else { heard.hold = practiceWords; heldInstead = true; }
      }
    }
    if (latest) render(latest, true);
  });
  document.addEventListener('visibilitychange', () => { if (latest) render(latest); });
  $('setup-key-change').onclick = () => void recorder?.open('hold');
  $('setup-key-check').onclick = () => void recorder?.check();
  $('practice-key').onclick = () => { selected = 'key'; open = true; expanded = true; keyWanted = true; if (latest) render(latest, true); };
  $('setup-toggle').onclick=()=>{expanded=!expanded;render(latest,true);};
  $('setup-recheck').onclick=async()=>{
    const button=$('setup-recheck');button.disabled=true;button.setAttribute('aria-busy','true');button.textContent='Checking…';
    try {if(latest&&latest.microphone!=='granted'&&(latest.platform==='win32'||latest.microphoneWhy))await window.historyAPI.permission('microphone-check');const s=await window.refreshAppStatus();if(!s)throw new Error();render(s,true);window.appFeedback?.(s.microphone==='granted'&&s.accessibility?(s.platform==='win32'?'Microphone access is ready.':'Microphone and Accessibility permissions are ready.'):'Permissions checked. Follow the remaining setup steps shown here.');}
    catch {window.appFeedback?.('Could not check permissions. Try again.',true);}
    finally {button.disabled=false;button.removeAttribute('aria-busy');button.textContent='Check again';}
  };
  $('setup-action').onclick=async()=>{
    const action=$('setup-action'); action.disabled=true;
    const kind = selected === 'practice' ? (dictateStep ? 'dictate' : keyboardStep ? 'keyboard' : 'speech') : selected === 'microphone' && soundStep ? 'sound' : selected;
    $('setup-feedback').textContent = '';
    try { if(await window.historyAPI.permission(kind)===false)throw new Error(); }
    catch { $('setup-feedback').textContent='Could not open settings. Use the System Settings path shown above.';window.appFeedback?.($('setup-feedback').textContent,true); }
    finally { action.disabled=false; window.dispatchEvent(new Event('focus')); }
  };
  window.renderSetupGuide=render;
})();
