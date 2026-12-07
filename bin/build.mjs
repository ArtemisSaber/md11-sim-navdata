#!/usr/bin/env node
// Build the MD-11 database tables from the fetched sim data (cache/sim/) into cache/out/Nav/.
//   node bin/build.mjs [--airports all|EFHK,EGLL] [--out DIR]   (default: all fetched airports)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from '../src/format.mjs';
import { cacheDir } from '../src/paths.mjs';

const arg = (name, def = '') => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const cache = cacheDir();
const t0 = Date.now();
const res = build({
    simDir: pathToFileURL(path.join(cache, 'sim') + path.sep),
    outDir: arg('out', path.join(cache, 'out', 'Nav')),
    idsFile: path.join(cache, 'ids.json'),
    airports: arg('airports', 'all').split(',').filter(Boolean),
});
console.log(JSON.stringify(res, null, 1), `\n${Date.now() - t0} ms`);
