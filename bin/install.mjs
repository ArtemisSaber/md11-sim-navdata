#!/usr/bin/env node
// Install the built database (cache/out/Nav) as the MD-11's Nav-Primary, or remove it again.
// The aircraft reads it when it loads, so do this at the main menu.
//   node bin/install.mjs            install (replaces a Nav-Primary built by this project)
//   node bin/install.mjs --remove   remove it: the aircraft falls back to its package database
//   node bin/install.mjs --status
import { cpSync, existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { cacheDir, workDir } from '../src/paths.mjs';

const MARK = 'MSFS sim navdata';                 // cycle.json "name" written by src/format.mjs
const src = path.join(cacheDir(), 'out', 'Nav');
const work = workDir();
if (!work || !existsSync(work)) {
    console.error('MD-11 work folder not found: load the MD-11 once, or set MD11_WORK_DIR (or MSFS_DATA_DIR)'); process.exit(1);
}
const dest = path.join(work, 'Nav-Primary');
const info = dir => { try { return { cycle: JSON.parse(readFileSync(path.join(dir, 'cycle.json'))), config: JSON.parse(readFileSync(path.join(dir, 'config.json'))) }; } catch { return null; } };
// Windows won't delete or rename files that are open: the sim may hold the database while the MD-11 is loaded.
process.on('uncaughtException', e => {
    if (!['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e;
    console.error(`${e.code}: ${e.path ?? ''}\nThe files are in use: go to the main menu (or quit the sim) and run this again.`);
    process.exit(1);
});
const ours = dir => info(dir)?.cycle?.name === MARK;
const describe = dir => { const i = info(dir); if (!i) return 'unreadable'; const c = Object.fromEntries(i.config.map(x => [x.key, x.val])); return `${i.cycle.name}, NAV${c.CycleName} ${c.CycleStartDate}-${c.CycleEndDate}`; };

if (process.argv.includes('--status')) {
    console.log(existsSync(dest) ? `Nav-Primary: ${describe(dest)}` : 'Nav-Primary: none (the aircraft uses its package database)');
} else if (process.argv.includes('--remove')) {
    if (!existsSync(dest)) console.log('nothing to remove');
    else if (!ours(dest)) { console.error(`Nav-Primary was not built by this project (${describe(dest)}); leaving it`); process.exit(1); }
    else { rmSync(dest, { recursive: true }); console.log('removed Nav-Primary; the aircraft uses its package database again'); }
} else {
    if (!ours(src)) { console.error(`no build in ${src}; run bin/build.mjs first`); process.exit(1); }
    if (existsSync(dest) && !ours(dest)) { console.error(`Nav-Primary exists and was not built by this project (${describe(dest)}); leaving it`); process.exit(1); }
    rmSync(`${dest}.new`, { recursive: true, force: true });
    cpSync(src, `${dest}.new`, { recursive: true });
    if (existsSync(dest)) rmSync(dest, { recursive: true });
    renameSync(`${dest}.new`, dest);
    console.log(`installed: Nav-Primary = ${describe(dest)}`);
}
