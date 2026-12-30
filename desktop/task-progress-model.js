(function(){const exports = {};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROGRESS_LABELS_EN = void 0;
exports.speechProgress = speechProgress;
exports.readSpeechPreparation = readSpeechPreparation;
exports.PROGRESS_LABELS_EN = {
    ready: "Speech model ready",
    readyDetail: "You can start dictating.",
    readyMetric: "Ready",
    mbLoaded: "{mb} MB loaded",
    mbOf: "{mb} of {total} MB",
    warming: "Preparing on device",
    loadingModel: "Loading model",
    loadingSoftware: "Loading software",
    warmingDetail: "Getting the model ready on your device…",
    modelDetail: "Loading saved model files and downloading what’s needed…",
    libraryDetail: "Loading the speech library…",
};
function speechProgress(preparation, title = "Preparing speech recognition", labels = exports.PROGRESS_LABELS_EN) {
    const stage = preparation?.stage || "library";
    if (stage === "ready")
        return { title: labels.ready, detail: labels.readyDetail, metric: labels.readyMetric, state: "complete" };
    const loaded = preparation?.loaded;
    const metric = stage === "model" && typeof loaded === "number" && loaded > 0
        ? preparation?.total && labels.mbOf
            ? labels.mbOf.replace("{mb}", String(Math.round(loaded / 1_000_000))).replace("{total}", String(Math.round(preparation.total / 1_000_000)))
            : labels.mbLoaded.replace("{mb}", new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(loaded / 1_000_000))
        : stage === "warming" ? labels.warming : stage === "model" ? labels.loadingModel : labels.loadingSoftware;
    return {
        title,
        detail: stage === "warming" ? labels.warmingDetail : stage === "model" ? labels.modelDetail : labels.libraryDetail,
        metric,
        state: "working",
    };
}
function readSpeechPreparation(value) {
    if (!value || typeof value !== "object")
        return null;
    const input = value;
    if (typeof input.stage !== "string" || !["library", "model", "warming"].includes(input.stage) || typeof input.language !== "string" || !/^(?:auto|[a-z]{2,3})$/.test(input.language))
        return null;
    if (input.loaded !== undefined && (typeof input.loaded !== "number" || !Number.isSafeInteger(input.loaded) || input.loaded < 0 || input.loaded > 10_000_000_000))
        return null;
    return { stage: input.stage, language: input.language, ...(typeof input.loaded === "number" ? { loaded: input.loaded } : {}) };
}

window.taskProgressModel = exports;})();
