const EDGE_GAP = 6;
const SIZES = {
  compact: { width: 84, height: 24 },
  recording: { width: 180, height: 70 },
  extend: { width: 292, height: 70 },
  long: { width: 224, height: 70 },
  expanded: { width: 340, height: 76 },
};

function initialBounds(screen, size = SIZES.compact) {
  return {
    ...size,
    x: Math.round(screen.x + (screen.width - size.width) / 2),
    y: Math.round(screen.y + screen.height - size.height - EDGE_GAP),
  };
}

function resizedBounds(bounds, size, screen) {
  return {
    ...size,
    x: Math.round(Math.max(screen.x, Math.min(bounds.x + (bounds.width - size.width) / 2, screen.x + screen.width - size.width))),
    y: Math.round(Math.max(screen.y, Math.min(bounds.y + bounds.height - size.height, screen.y + screen.height - size.height - EDGE_GAP))),
  };
}

module.exports = { EDGE_GAP, SIZES, initialBounds, resizedBounds };
