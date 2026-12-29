const { execFile } = require('node:child_process');
const TABLE = '/System/Library/ExtensionKit/Extensions/KeyboardSettings.appex/Contents/Resources/';
const NAMES = {
  Keyboard: { 'Move focus to the menu bar': [7], 'Move focus to the Dock': [8], 'Move focus to active or next window': [9], 'Move focus to the window toolbar': [10], 'Move focus to the floating window': [11], 'Turn keyboard access on or off': [12], 'Change the way Tab moves focus': [13], 'Move focus to next window': [27], 'Move focus to status menus': [57], 'Show contextual menu': [159] },
  Accessibility: { 'Turn zoom on or off': [15], 'Zoom in': [17], 'Zoom out': [19], 'Invert colors': [21], 'Turn image smoothing on or off': [23], 'Increase contrast': [25], 'Decrease contrast': [26], 'Turn VoiceOver on or off': [59], 'Show Accessibility controls': [162] },
  Screenshots: { 'Save picture of screen as a file': [28], 'Copy picture of screen to the clipboard': [29], 'Save picture of selected area as a file': [30], 'Copy picture of selected area to the clipboard': [31], 'Screenshot and recording options': [184] },
  'Mission Control': { 'Mission Control': [32, 34], 'Application windows': [33, 35], 'Show Desktop': [36, 37], 'Move left a space': [79, 80], 'Move right a space': [81, 82], 'Quick Note': [190], 'Game Overlay': [260] },
  Dock: { 'Turn Dock hiding on/off': [52] },
  Display: { 'Decrease display brightness': [53, 55], 'Increase display brightness': [54, 56] },
  'Input Sources': { 'Select the previous input source': [60], 'Select next source in Input menu': [61] },
  Spotlight: { 'Show Spotlight search': [64], 'Show Finder search window': [65], 'Show Apps': [160] },
  'App Shortcuts': { 'Show Help menu': [98] },
  Windows: { Minimize: [233], Zoom: [235], Fill: [237], Center: [238], 'Return to Previous Size': [239], 'Tile Left Half': [240], 'Tile Right Half': [241], 'Tile Top Half': [242], 'Tile Bottom Half': [243] },
};
const FIXED = { 1: 'switches between apps', 2: 'switches between apps', 50: 'opens the emoji picker', 51: 'moves the focus to a window’s drawer', 70: 'looks up the word under the pointer', 99: 'mirrors your displays',
  196: 'shows the desktop', 197: 'makes a window full screen', 201: 'switches windows', 202: 'switches windows', 209: 'opens Siri', 210: 'opens the Dock', 211: 'opens Control Center', 212: 'opens Notification Center', 213: 'opens the menu bar', 214: 'opens your apps', 220: 'switches to the previous window', 234: 'minimises all windows' };
const STANDARD = [[64, 'Command+Space'], [65, 'Alt+Command+Space'], [60, 'Control+Space'], [61, 'Control+Alt+Space'], [32, 'Control+Up'], [33, 'Control+Down'], [79, 'Control+Left'], [81, 'Control+Right'], [36, 'F11'],
  [27, 'Command+Backquote'], [52, 'Alt+Command+D'], [28, 'Shift+Command+3'], [29, 'Control+Shift+Command+3'], [30, 'Shift+Command+4'], [31, 'Control+Shift+Command+4'], [184, 'Shift+Command+5'], [98, 'Shift+Command+Slash'], [7, 'Control+F2'], [8, 'Control+F3'], [9, 'Control+F4'], [10, 'Control+F5'], [11, 'Control+F6'], [12, 'Control+F1'], [13, 'Control+F7'], [57, 'Control+F8'],
  [159, 'Control+Return'], [59, 'Command+F5'], [162, 'Alt+Command+F5'], [53, 'F14'], [54, 'F15'], [233, 'Command+M'], [50, 'Control+Command+Space'], [70, 'Control+Command+D'], [1, 'Command+Tab'], [2, 'Shift+Command+Tab']];
const WINDOWS_KEYS = { 'Command+Space': 'switches your keyboard language', 'Control+Command+Space': 'switches your keyboard language', 'Shift+Command+S': 'takes a screenshot', 'Command+H': 'starts Windows voice typing', 'Command+V': 'opens the clipboard history', 'Command+D': 'shows the desktop', 'Command+E': 'opens File Explorer', 'Command+R': 'opens Run', 'Command+S': 'opens search', 'Command+Q': 'opens search', 'Command+I': 'opens Settings', 'Command+A': 'opens quick settings', 'Command+N': 'opens notifications', 'Command+X': 'opens the Start menu’s tools', 'Command+Tab': 'opens Task View', 'Command+C': 'opens Copilot', 'Command+G': 'opens the Game Bar', 'Command+K': 'opens Cast', 'Command+P': 'opens Project', 'Command+M': 'minimises all windows', 'Command+W': 'opens Widgets', 'Command+Z': 'opens snap layouts', 'Command+U': 'opens Accessibility settings', 'Command+Period': 'opens the emoji panel', 'Command+Semicolon': 'opens the emoji panel', 'Command+Left': 'snaps the window', 'Command+Right': 'snaps the window', 'Command+Up': 'snaps the window', 'Command+Down': 'snaps the window',
  'Control+Command+Left': 'switches desktops', 'Control+Command+Right': 'switches desktops', 'Control+Command+D': 'adds a desktop', 'Control+Command+F4': 'closes the desktop', 'Alt+Tab': 'switches between apps', 'Alt+F4': 'closes the window', 'Alt+Space': 'opens the window’s menu', 'Control+Shift+Escape': 'opens Task Manager', PrintScreen: 'takes a screenshot', 'Alt+PrintScreen': 'takes a screenshot', 'Command+PrintScreen': 'takes a screenshot', 'Alt+Command+K': 'mutes the microphone in Teams' };
const mapped = {};
for (const [section, rows] of Object.entries(NAMES)) for (const [name, ids] of Object.entries(rows)) for (const id of ids) mapped[id] = { section, name };

const readJson = file => new Promise(resolve => execFile('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file], { timeout: 3000, maxBuffer: 16e6 }, (error, stdout) => {
  try { resolve(error ? null : JSON.parse(stdout)); } catch { resolve(null); }
}));
function pickLanguage(table, wanted) {
  const [language, ...rest] = String(wanted || 'en').split('-');
  const script = rest.includes('Hant') ? (rest.includes('HK') ? 'HK' : 'TW') : rest.includes('Hans') || (language === 'zh' && !rest.length) ? 'CN' : null;
  return table[[language, script || rest.at(-1)].filter(Boolean).join('_')] || table[language] || (language === 'nb' || language === 'nn' ? table.no : null) || (language === 'pt' ? table.pt_BR : null) || table.en || {};
}
let own = null;
async function macNames(language, read = readJson) {
  const [rows, words, title, button, system] = await Promise.all([read(TABLE + 'en.lproj/DefaultShortcutsTable.xml'), read(TABLE + 'DefaultShortcutsTable.loctable'),
    read(TABLE + 'InfoPlist.loctable'), read(TABLE + 'Localizable.loctable'), read('/System/Applications/System Settings.app/Contents/Resources/InfoPlist.loctable')]);
  const path = [pickLanguage(system || {}, language)['System Settings'] || 'System Settings', pickLanguage(title || {}, language).CFBundleDisplayName || 'Keyboard', pickLanguage(button || {}, language)['Keyboard Shortcuts…'] || 'Keyboard Shortcuts…'];
  if (!Array.isArray(rows) || !words) return { names: mapped, path };
  const said = pickLanguage(words, language), names = { ...mapped };
  const plain = value => String(value || '').replace(/^DO_NOT_LOCALIZE: /, '');
  const walk = (list, section) => { for (const row of list) {
    const name = said[plain(row.name)], top = section || name;
    for (const field of ['sybmolichotkey', 'slow_sybmolichotkey', 'prefs_sybmolichotkey']) if (Number.isInteger(row[field]) && name && top) names[row[field]] = { section: top, name };
    if (Array.isArray(row.elements)) walk(row.elements, top);
  } };
  walk(rows, null);
  return { names, path };
}
async function describeOwner(found, options = {}) {
  const { says, app = 'Yap' } = options, owner = await whoHas(found, { app, ...options });
  return owner || !found.writes ? owner : { by: 'typing', title: says + ' writes ' + found.writes + ' on your keyboard',
    text: app + ' would start instead, and you couldn’t type ' + found.writes + ' that way any more. Press other keys.' };
}
async function whoHas(found, { says, language, windows, app, read }) {
  if (windows) {
    const does = WINDOWS_KEYS[found.value];
    if (does) return { by: 'system', title: 'Windows uses ' + says, text: 'It ' + does + ' with these keys, and has no setting to change that. Press other keys.' };
    if (found.taken && String(found.value).split('+').includes('Command')) return { by: 'system', title: 'Windows or another app uses ' + says, text: 'Most combinations with the Windows key belong to Windows itself. Press other keys.' };
    if (found.taken) return { by: 'app', waits: true, title: 'Another app uses ' + says, text: 'Windows doesn’t say which one. Look in the shortcut settings of the apps you have open (their icons are by the clock) and change it there, or quit that app. ' + app + ' takes ' + says + ' as soon as it is free. Or press other keys.' };
    return null;
  }
  let ids = Array.isArray(found.system) ? found.system : [];
  if (found.system === true) ids = STANDARD.filter(row => row[1] === found.value).map(row => row[0]);
  if (ids.length || found.system === true) {
    own ??= macNames(language, read);
    const { names, path } = await own.catch(() => ({ names: mapped, path: ['System Settings', 'Keyboard', 'Keyboard Shortcuts…'] }));
    const listed = ids.map(id => names[id]).filter((row, index, all) => row && all.findIndex(other => other?.name === row.name && other.section === row.section) === index);
    if (listed.length) {
      const where = listed.map(row => row.section + ' → “' + row.name + '”').join(' and ');
      return { by: 'system', waits: true, action: 'keyboard-shortcuts', title: 'macOS uses ' + says + ' for “' + listed[0].name + '”',
        text: 'Turn it off, or give it other keys, in ' + path.join(' → ') + ' → ' + where + '. ' + app + ' takes ' + says + ' as soon as it is free. Or press other keys.' };
    }
    const does = ids.map(id => FIXED[id]).find(Boolean);
    if (does) return { by: 'system', title: 'macOS uses ' + says, text: 'It ' + does + ' with these keys, and has no setting to change that. Press other keys.' };
    if (found.system === true) return { by: 'system', waits: true, action: 'keyboard-shortcuts', title: 'macOS uses ' + says,
      text: 'Find it in ' + path.join(' → ') + ' and turn it off there. ' + app + ' takes ' + says + ' as soon as it is free. Or press other keys.' };
  }
  if (found.app) return { by: 'app', waits: true, title: found.app + ' uses ' + says,
    text: 'Open ' + found.app + '’s settings and remove its shortcut or give it other keys. ' + app + ' takes ' + says + ' as soon as it is free. Or press other keys.' };
  return null;
}
module.exports = { describeOwner, macNames, pickLanguage, WINDOWS_KEYS };
