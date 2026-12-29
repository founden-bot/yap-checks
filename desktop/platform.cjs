const path = require('node:path');

const WINDOWS = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const WINDOWS_STORE = WINDOWS && process.windowsStore === true;
const SETAPP = MAC && require('./package.json').edition === 'setapp';

function helper(root, name, { appStore = false } = {}) {
  if (WINDOWS) return path.join(root, 'native', 'bin', `win32-${process.arch}`, `${name}.exe`);
  return path.join(root, 'native', 'bin', appStore && name === 'hotkeys' ? 'hotkeys-mas' : name);
}

function helperEnded(code, signal) {
  if (['SIGSEGV', 'SIGBUS', 'SIGILL', 'SIGABRT', 'SIGFPE', 'SIGTRAP'].includes(signal)) return 'crashed';
  return WINDOWS && Number.isInteger(code) && code >= 0xC0000000 ? 'crashed' : 'stopped';
}

const settings = WINDOWS ? {
  microphone: 'ms-settings:privacy-microphone',
  sound: 'ms-settings:sound',
  notifications: 'ms-settings:notifications',
  startup: 'ms-settings:startupapps',
} : {
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  sound: 'x-apple.systempreferences:com.apple.Sound-Settings.extension?input',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  notifications: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
  keyboard: 'x-apple.systempreferences:com.apple.Keyboard-Settings.extension',
  keyboardShortcuts: 'x-apple.systempreferences:com.apple.Keyboard-Settings.extension?Shortcuts',
};

module.exports = { WINDOWS, MAC, WINDOWS_STORE, SETAPP, helper, helperEnded, settings };
