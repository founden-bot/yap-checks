"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.signPayload = signPayload;
exports.verifyPayload = verifyPayload;
const node_crypto_1 = require("node:crypto");
const audience = 'desktop-license-v1';
function signPayload(payload, privateKey) {
    const body = Buffer.from(JSON.stringify({ ...payload, audience })).toString('base64url');
    return body + '.' + (0, node_crypto_1.sign)(null, Buffer.from(body), privateKey).toString('base64url');
}
function verifyPayload(token, publicKey, now = Date.now()) {
    try {
        if (typeof token !== 'string' || token.length > 4096)
            return null;
        const parts = token.split('.');
        if (parts.length !== 2 || !(0, node_crypto_1.verify)(null, Buffer.from(parts[0]), publicKey, Buffer.from(parts[1], 'base64url')))
            return null;
        const p = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
        if (p.audience !== audience || !Number.isFinite(p.expiresAt) || !Number.isFinite(p.issuedAt) || p.issuedAt > now + 60000 || p.expiresAt <= now || p.expiresAt <= p.issuedAt)
            return null;
        if (p.kind !== 'lease')
            return null;
        if (!/^[0-9a-f-]{36}$/.test(p.device) || typeof p.allowed !== 'boolean' || typeof p.state !== 'string' || (p.allowed && (!Number.isFinite(p.until) || p.until < p.expiresAt)) || p.expiresAt - p.issuedAt > 86400000)
            return null;
        return p;
    }
    catch {
        return null;
    }
}
