const DRAG_THRESHOLD = 5;
const validPoint = point => point && [point.x, point.y].every(value => Number.isFinite(value) && Math.abs(value) <= 1000000);

function createOverlayPointer({ getBounds, displayAt, move, open }) {
  let press = null;
  return (phase, point) => {
    if (phase === 'cancel') { press = null; return true; }
    if (!['down', 'move', 'up'].includes(phase) || !validPoint(point)) return false;
    if (phase === 'down') {
      press = { point, bounds: getBounds(), dragging: false };
      return true;
    }
    if (!press) return false;
    const dx = point.x - press.point.x, dy = point.y - press.point.y;
    press.dragging ||= Math.hypot(dx, dy) >= DRAG_THRESHOLD;
    if (press.dragging) {
      const current = getBounds(), area = displayAt(point);
      const x = press.bounds.x + (press.bounds.width - current.width) / 2 + dx;
      const y = press.bounds.y + press.bounds.height - current.height + dy;
      move(
        Math.round(Math.max(area.x, Math.min(x, area.x + area.width - current.width))),
        Math.round(Math.max(area.y, Math.min(y, area.y + area.height - current.height))),
      );
    }
    if (phase === 'up') {
      const activate = !press.dragging;
      press = null;
      if (activate) open();
    }
    return true;
  };
}

module.exports = { createOverlayPointer };
