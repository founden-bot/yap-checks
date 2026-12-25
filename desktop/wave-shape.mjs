export const VOICE_WAVE = {
    viewBox: "0 0 78 32",
    profile: [0.28, 0.58, 0.38, 0.56, 1, 0.72, 0.32, 0.68, 0.46],
    attackMs: 85,
    releaseMs: 260,
    settleMs: 380,
    loadingCycleMs: 1600,
    frameMs: 1000 / 30,
    levelExponent: 0.65,
    levelGain: 2.5,
};
export function voiceBarPath(index, level) {
    const height = 6 + Math.max(0, Math.min(1, level)) * 26;
    const x = index * 9, y = (32 - height) / 2, bottom = y + height;
    return `M${x} ${y + 2.5}L${x + 2.5} ${y}H${x + 6}V${bottom - 2.5}L${x + 3.5} ${bottom}H${x}Z`;
}
export function smoothVoiceLevel(current, target, elapsedMs) {
    const duration = target > current ? VOICE_WAVE.attackMs : VOICE_WAVE.releaseMs;
    return current + (target - current) * (1 - Math.exp(-Math.min(64, elapsedMs) / duration));
}
export function voiceLevel(samples) {
    let energy = 0;
    for (const value of samples)
        energy += value * value;
    return Math.min(1, Math.pow(Math.sqrt(energy / Math.max(1, samples.length)), VOICE_WAVE.levelExponent) * VOICE_WAVE.levelGain);
}
export function createVoiceWave(svg, decorative = false) {
    const existing = Array.from(svg.querySelectorAll("path"));
    const bars = VOICE_WAVE.profile.map((_, index) => {
        const bar = existing[index] ?? document.createElementNS("http://www.w3.org/2000/svg", "path");
        if (!existing[index])
            svg.append(bar);
        return bar;
    });
    svg.setAttribute("viewBox", VOICE_WAVE.viewBox);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let target = 0, mode = "idle", frame = 0, last = 0, loadingStarted = 0;
    const levels = VOICE_WAVE.profile.map(weight => weight * (decorative ? 0.72 : 0));
    let settling = null;
    let settleTimer;
    const paths = [];
    const paint = () => bars.forEach((bar, index) => {
        const path = voiceBarPath(index, Math.round(levels[index] * 1000) / 1000);
        if (paths[index] !== path) {
            paths[index] = path;
            bar.setAttribute("d", path);
        }
    });
    const finishSettling = () => {
        clearTimeout(settleTimer);
        const done = settling;
        settling = null;
        done?.resolve();
    };
    const draw = (now) => {
        frame = 0;
        if (last && now - last < VOICE_WAVE.frameMs) {
            frame = requestAnimationFrame(draw);
            return;
        }
        if (settling) {
            const fraction = Math.min(1, (now - settling.start) / VOICE_WAVE.settleMs);
            levels.forEach((_, index) => { levels[index] = settling.from[index] * Math.pow(1 - fraction, 3); });
            if (fraction === 1)
                finishSettling();
        }
        else if (mode !== "idle") {
            const crest = ((now - loadingStarted) % VOICE_WAVE.loadingCycleMs) / VOICE_WAVE.loadingCycleMs * (bars.length + 5) - 2.5;
            levels.forEach((current, index) => {
                const next = reduced.matches ? VOICE_WAVE.profile[index] * 0.6 : mode === "loading"
                    ? 0.08 + 0.78 * Math.exp(-Math.pow((index - crest) / 1.6, 2))
                    : VOICE_WAVE.profile[index] * target;
                levels[index] = reduced.matches ? next : smoothVoiceLevel(current, next, last ? now - last : 16);
            });
        }
        last = now;
        paint();
        if (settling || (mode !== "idle" && !reduced.matches))
            frame = requestAnimationFrame(draw);
    };
    const schedule = () => { if (!frame)
        frame = requestAnimationFrame(draw); };
    const stop = () => {
        mode = "idle";
        target = 0;
        if (settling)
            return settling.promise;
        if (reduced.matches || levels.every(level => level < 0.001)) {
            levels.fill(0);
            cancelAnimationFrame(frame);
            frame = 0;
            paint();
            return Promise.resolve();
        }
        let resolve;
        const promise = new Promise(done => { resolve = done; });
        settling = { start: performance.now(), from: [...levels], resolve, promise };
        settleTimer = setTimeout(() => {
            cancelAnimationFrame(frame);
            frame = 0;
            levels.fill(0);
            paint();
            finishSettling();
        }, VOICE_WAVE.settleMs + 100);
        schedule();
        return promise;
    };
    paint();
    return {
        start() {
            if (mode === "voice")
                return;
            finishSettling();
            mode = "voice";
            target = 0;
            last = 0;
            schedule();
        },
        load() {
            if (mode === "loading")
                return;
            finishSettling();
            mode = "loading";
            loadingStarted = performance.now();
            last = 0;
            schedule();
        },
        sample(samples) { target = voiceLevel(samples); },
        setLevel(value) { target = Math.max(0, Math.min(1, value)); },
        stop,
        dispose() { mode = "idle"; cancelAnimationFrame(frame); frame = 0; finishSettling(); },
    };
}
