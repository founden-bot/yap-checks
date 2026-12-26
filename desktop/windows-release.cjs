const crypto = require('node:crypto');

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const ARCHES = ['x64', 'arm64'];
const installerName = (version, arch) => `Yap-${version}-win-${arch}.exe`;

function releaseMessage({ version, arch, filename, byteSize, sha256 }) {
  return ['Yap Windows release', version, arch, filename, String(byteSize), sha256].join('\n');
}
function sign(build, privateKeyPem) {
  return crypto.sign(null, Buffer.from(releaseMessage(build)), privateKeyPem).toString('base64');
}
function verifyRelease(release, { publicKey, arch }) {
  const build = {
    version: release?.name, arch: release?.arch, filename: release?.filename,
    byteSize: release?.size, sha256: release?.sha256,
  };
  let url = null;
  try { url = new URL(release?.url); } catch {}
  if (!VERSION.test(build.version || '') || build.arch !== arch || !ARCHES.includes(arch) ||
      build.filename !== installerName(build.version, arch) || !Number.isSafeInteger(build.byteSize) ||
      build.byteSize < 1_000_000 || build.byteSize > 1_000_000_000 || !/^[0-9a-f]{64}$/.test(build.sha256 || '') ||
      url?.protocol !== 'https:' || typeof release.signature !== 'string') {
    throw new Error('The update server offered an incomplete Windows release.');
  }
  if (!crypto.verify(null, Buffer.from(releaseMessage(build)), publicKey, Buffer.from(release.signature, 'base64'))) {
    throw new Error('The offered update is not signed by Yap. It was not downloaded.');
  }
  return { ...build, url: url.href, notes: typeof release.notes === 'string' ? release.notes : '' };
}
module.exports = { ARCHES, installerName, releaseMessage, sign, verifyRelease };
