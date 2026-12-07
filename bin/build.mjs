#!/usr/bin/env node
// Build the MD-11 database tables from the fetched sim data (cache/sim/) into cache/out/Nav/.
//   node bin/build.mjs [--airports all|EFHK,EGLL] [--out DIR] [--json]   (default: all fetched airports)
//   --json  print the full counts and statistics at the end
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from '../src/format.mjs';
import { cacheDir } from '../src/paths.mjs';

const arg = (name, def = '') => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const log = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);
const n = x => x.toLocaleString('en-US');

async function main() {
    const cache = cacheDir();
    const t0 = Date.now();
    const outDir = arg('out', path.join(cache, 'out', 'Nav'));
    log(`building into ${outDir}`);
    const res = await build({
        simDir: pathToFileURL(path.join(cache, 'sim') + path.sep),
        outDir,
        idsFile: path.join(cache, 'ids.json'),
        airports: arg('airports', 'all').split(',').filter(Boolean),
        onProgress: p => log(`  airports ${n(p.airports)}/${n(p.of)}, ${n(p.procedureFiles)} procedure files`),
    });
    if (process.argv.includes('--json')) console.log(JSON.stringify(res, null, 1));
    const c = res.counts;
    log(`built NAV${res.cycle.name} in ${((Date.now() - t0) / 1000).toFixed(0)} s: ${n(c.airports)} airports, ${n(c.runways)} runways, ` +
        `${n(c.ilses)} ILS, ${n(c.waypoints)} waypoints, ${n(c.airways)} airways, ${n(c.terminals)} procedures`);
}
main().catch(e => { console.error('build:', e.message || e); process.exit(1); });
