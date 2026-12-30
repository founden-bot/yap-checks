const SETTLE_MS = 500;
const FOLLOW_MS = 1000;

function createDesktops({ native, screen, onDesktopChange, activate = () => {}, setTimer = setTimeout }) {
  const alive = window => !!window && !window.isDestroyed();
  let waiting = null, watched = null, looking = null;
  const fullScreen = () => { try { return native.fullScreenDesktop(); } catch { return false; } };
  function look() {
    if (looking) return;
    looking = setTimer(() => {
      looking = null;
      if (alive(watched) && watched.isVisible()) { try { if (native.leftBehind(watched.getNativeWindowHandle())) watched.hide(); } catch { /* it stays */ } }
      if (waiting && !fullScreen()) { const open = waiting; waiting = null; open(); }
    }, SETTLE_MS);
    looking.unref?.();
  }
  onDesktopChange(look);
  return {
    fullScreen,
    place(width, height) {
      if (screen.getAllDisplays().length < 2) return {};
      const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
      return { x: Math.round(area.x + Math.max(0, area.width - width) / 2), y: Math.round(area.y + Math.max(0, area.height - height) / 2) };
    },
    bring(window, { asked = true } = {}) {
      const follow = on => { if (alive(window)) native.followDesktop(window.getNativeWindowHandle(), on); };
      if (!window.isFullScreen()) { follow(true); setTimer(() => follow(false), FOLLOW_MS); }
      if (asked) activate();
      window.show(); window.focus();
    },
    front: activate,
    watch(window) { watched = window; window.on('blur', look); },
    whenOrdinary(open) { if (fullScreen()) waiting = open; else open(); },
  };
}

function windowAtStart({ atLogin, update, ready, fullScreen }) {
  if (update) return update.window === true && !ready ? 'ordinary' : null;
  if (atLogin || (ready && fullScreen)) return null;
  return 'now';
}

module.exports = { createDesktops, windowAtStart };
