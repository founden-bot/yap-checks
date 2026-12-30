const fs = require('node:fs'), path = require('node:path');
const { build, check } = require('./vendor-speech.cjs');
const vendor = path.join(__dirname, '../vendor'), expected = fs.readFileSync(path.join(vendor, 'manifest.json'), 'utf8').replace(/\r\n/g, '\n');
build(vendor);
if (fs.readFileSync(path.join(vendor, 'manifest.json'), 'utf8') !== expected) throw new Error('npm delivered other files than the ones the app ships');
check(vendor);
console.log('The speech library matches the app\'s own checksums.');
