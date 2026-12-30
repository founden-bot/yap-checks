"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.releaseIsNewer = releaseIsNewer;
function releaseIsNewer(latest, current) {
    const pattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
    if (!pattern.test(latest) || !pattern.test(current))
        return false;
    const a = latest.split('.').map(Number), b = current.split('.').map(Number);
    if (![...a, ...b].every(Number.isSafeInteger))
        return false;
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i])
            return a[i] > b[i];
    }
    return false;
}
