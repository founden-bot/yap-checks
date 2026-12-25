"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SISTER_APPS = exports.SISTER_APP_INBOUND_SURFACES = exports.SISTER_APP_SURFACES = exports.SISTER_APP_EDITIONS = void 0;
exports.sisterAppBySlug = sisterAppBySlug;
exports.sisterAppsFor = sisterAppsFor;
exports.normalizeSisterEdition = normalizeSisterEdition;
exports.normalizeSisterSurface = normalizeSisterSurface;
exports.normalizeInboundSisterSurface = normalizeInboundSisterSurface;
exports.sisterAppHandoffUrl = sisterAppHandoffUrl;
exports.resolveSisterAppTarget = resolveSisterAppTarget;
exports.SISTER_APP_EDITIONS = ['direct', 'setapp', 'web'];
exports.SISTER_APP_SURFACES = ['mac-tray', 'mac-settings', 'email'];
exports.SISTER_APP_INBOUND_SURFACES = [
    'mac-menu',
    'mac-tray',
    'mac-settings',
    'email',
    'web',
];
exports.SISTER_APPS = [
    {
        slug: 'slashtype',
        name: 'Slashtype',
        menuLabel: 'Slashtype: Text Expander for Mac',
        description: 'Type /keyword in any app and it becomes your saved text, on every Mac you use.',
        directUrl: 'https://slashtype.co/from/yap',
        setappUrl: 'https://setapp.com/apps/slashtype',
        platforms: ['darwin'],
    },
    {
        slug: 'snapapp',
        name: 'SnapApp',
        menuLabel: 'SnapApp: Snipping Tool for Mac',
        description: 'Native Mac snipping tool for Windows switchers: instant capture, arrows, blur, solid redaction, and offline OCR (free core app, on Setapp).',
        directUrl: 'https://snapapp.im/from/yap',
        setappUrl: 'https://setapp.com/apps/snapapp',
        iconUrl: 'https://snapapp.im/brand/icon.svg',
        forwardSurface: true,
        platforms: ['darwin'],
    },
];
function sisterAppBySlug(slug) {
    const key = String(slug || '').trim().toLowerCase();
    return exports.SISTER_APPS.find(app => app.slug === key) ?? null;
}
function sisterAppsFor({ platform, appStore = false, setapp: _setapp = false, }) {
    if (appStore)
        return [];
    return exports.SISTER_APPS.filter(app => app.platforms.includes(platform));
}
function normalizeSisterEdition(value) {
    const raw = String(value || '').trim().toLowerCase();
    return exports.SISTER_APP_EDITIONS.includes(raw) ? raw : 'direct';
}
function normalizeSisterSurface(value) {
    const raw = String(value || '').trim().toLowerCase();
    return exports.SISTER_APP_SURFACES.includes(raw) ? raw : 'mac-tray';
}
function normalizeInboundSisterSurface(value) {
    const raw = String(value || '').trim().toLowerCase();
    return exports.SISTER_APP_INBOUND_SURFACES.includes(raw)
        ? raw
        : 'sister-app';
}
function sisterAppHandoffUrl(origin, slug, { edition = 'direct', surface = 'mac-tray' } = {}) {
    const url = new URL(`/api/sister-apps/${encodeURIComponent(slug)}`, origin);
    url.searchParams.set('edition', normalizeSisterEdition(edition));
    url.searchParams.set('surface', normalizeSisterSurface(surface));
    return url.href;
}
function resolveSisterAppTarget(slug, edition = 'direct', surface) {
    const app = sisterAppBySlug(slug);
    if (!app)
        return null;
    if (edition === 'setapp')
        return app.setappUrl;
    if (!app.forwardSurface || !surface)
        return app.directUrl;
    const url = new URL(app.directUrl);
    url.searchParams.set('surface', normalizeSisterSurface(surface));
    return url.href;
}
