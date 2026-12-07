#!/usr/bin/env node
// Build dist/md11-sim-navdata.exe: exe/main.mjs and the Windows node.exe in one file (a Node.js "single
// executable application"), so no Node.js is needed on the PC. Runs on Linux, macOS or Windows:
//   npm install && npm run exe
// The first run downloads node.exe for the Node.js version running this script (checked against the release's
// SHASUMS256.txt): the bundle must be made by the same Node.js version as the node.exe it goes into.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { inject } from 'postject';

const NAME = 'md11-sim-navdata';
const root = fileURLToPath(new URL('..', import.meta.url));
const work = path.join(root, 'dist', 'build');
const out = path.join(root, 'dist', `${NAME}.exe`);
mkdirSync(work, { recursive: true });
const sha256 = buf => createHash('sha256').update(buf).digest('hex');

// 1. One CommonJS file: single executables run CommonJS only. import.meta is empty in it; the code that
//    reads import.meta.url doesn't run in the .exe.
await build({
    entryPoints: [path.join(root, 'exe', 'main.mjs')], outfile: path.join(work, 'main.cjs'),
    bundle: true, platform: 'node', format: 'cjs', target: `node${process.versions.node.split('.')[0]}`,
    logLevel: 'warning', logOverride: { 'empty-import-meta': 'silent' },
    // debug (node-simconnect's logger) tries require('supports-color'), which isn't installed: give it an empty
    // module, or the .exe warns that it can only require built-in modules.
    plugins: [{ name: 'optional-modules', setup(b) {
        b.onResolve({ filter: /^supports-color$/ }, a => ({ path: a.path, namespace: 'empty' }));
        b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: 'module.exports = {};' }));
    } }],
});

// 2. The Windows node.exe of this Node.js version.
const nodeExe = path.join(work, `node-${process.version}-win-x64.exe`);
if (!existsSync(nodeExe)) {
    const base = `https://nodejs.org/dist/${process.version}`;
    const get = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
    const sums = (await get(`${base}/SHASUMS256.txt`)).toString();
    const want = sums.match(/^([0-9a-f]{64})\s+win-x64\/node\.exe$/m)?.[1];
    if (!want) throw new Error(`no win-x64/node.exe in ${base}/SHASUMS256.txt`);
    console.log(`downloading ${base}/win-x64/node.exe`);
    const exe = await get(`${base}/win-x64/node.exe`);
    if (sha256(exe) !== want) throw new Error('node.exe does not match SHASUMS256.txt');
    writeFileSync(nodeExe, exe);
}

// 3. The bundle as a single-executable blob.
const config = path.join(work, 'sea-config.json'), blob = path.join(work, 'sea-prep.blob');
writeFileSync(config, JSON.stringify({ main: path.join(work, 'main.cjs'), output: blob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false }));
execFileSync(process.execPath, ['--experimental-sea-config', config], { stdio: 'inherit' });

// 4. node.exe without its Authenticode signature (the injection would break it, and Windows trusts an unsigned
//    program more than one with a broken signature), then the blob injected.
writeFileSync(out, stripSignature(readFileSync(nodeExe)));
await inject(out, 'NODE_SEA_BLOB', readFileSync(blob), { sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2' });
const exe = readFileSync(out);
console.log(`${out}\n  ${(exe.length / 1048576).toFixed(1)} MB, Node.js ${process.version}, sha256 ${sha256(exe)}`);

// Remove the PE certificate table (what `signtool remove /s` does): clear the security data directory and cut
// the table off the end of the file. The checksum is optional for programs; 0 means "not set".
function stripSignature(buf) {
    const pe = buf.readUInt32LE(0x3c);
    if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('node.exe is not a PE file');
    const opt = pe + 24, plus = buf.readUInt16LE(opt) === 0x20b;
    const dir = opt + (plus ? 112 : 96) + 4 * 8;            // data directory 4: IMAGE_DIRECTORY_ENTRY_SECURITY
    const off = buf.readUInt32LE(dir), size = buf.readUInt32LE(dir + 4);
    if (!off) return buf;
    if (off + size < buf.length - 8) throw new Error('the signature is not at the end of node.exe');
    const copy = Buffer.from(buf.subarray(0, off));
    copy.writeUInt32LE(0, dir); copy.writeUInt32LE(0, dir + 4); copy.writeUInt32LE(0, opt + 64);
    return copy;
}
