#!/usr/bin/env node
// Install the built database (cache/out/Nav) as the MD-11's Nav-Primary, or remove it again.
// The aircraft reads it when it loads, so do this at the main menu.
//   node bin/install.mjs            install: moves the build into place (copies it if the sim is on another drive)
//   node bin/install.mjs --copy     install a copy and keep the build
//   node bin/install.mjs --remove   remove it: the aircraft falls back to its package database
//   node bin/install.mjs --status
// The old database is renamed aside first (instant), then deleted, so the swap itself takes no time.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { copyDir, removeDir, renameRetry } from '../src/files.mjs';
import { cacheDir, workDir } from '../src/paths.mjs';

const MARK = 'MSFS sim navdata';                 // cycle.json "name" written by src/format.mjs
const src = path.join(cacheDir(), 'out', 'Nav');
const work = workDir();
if (!work || !existsSync(work)) {
    console.error('MD-11 work folder not found: load the MD-11 once, or set MD11_WORK_DIR (or MSFS_DATA_DIR)'); process.exit(1);
}
const dest = path.join(work, 'Nav-Primary');
const info = dir => { try { return { cycle: JSON.parse(readFileSync(path.join(dir, 'cycle.json'))), config: JSON.parse(readFileSync(path.join(dir, 'config.json'))) }; } catch { return null; } };
const ours = dir => info(dir)?.cycle?.name === MARK;
const describe = dir => { const i = info(dir); if (!i) return 'unreadable'; const c = Object.fromEntries(i.config.map(x => [x.key, x.val])); return `${i.cycle.name}, NAV${c.CycleName} ${c.CycleStartDate}-${c.CycleEndDate}`; };
const log = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);
const progress = what => k => log(`  ${k.toLocaleString('en-US')} files ${what}`);

// Folders an interrupted run left: Nav-Primary.new (incomplete) and Nav-Primary.old-* (replaced).
async function removeLeftovers() {
    for (const name of readdirSync(work)) {
        if (name !== 'Nav-Primary.new' && !name.startsWith('Nav-Primary.old-')) continue;
        log(`removing ${name}, left by an earlier run`);
        await removeDir(path.join(work, name), progress('removed'));
    }
}

async function install() {
    if (!ours(src)) throw new Error(`no build in ${src}; run bin/build.mjs first`);
    if (existsSync(dest) && !ours(dest)) throw new Error(`Nav-Primary exists and was not built by this project (${describe(dest)}); leaving it`);
    await removeLeftovers();
    const fresh = `${dest}.new`;
    let moved = false;
    if (!process.argv.includes('--copy')) {
        try { await renameRetry(src, fresh); moved = true; } catch (e) { if (e.code !== 'EXDEV') throw e; }
    }
    if (!moved) { log(`copying the build to ${fresh}`); await copyDir(src, fresh, progress('copied')); }
    const old = existsSync(dest) ? `${dest}.old-${Date.now()}` : null;
    try {
        if (old) await renameRetry(dest, old);
        await renameRetry(fresh, dest);
    } catch (e) {                                  // put things back as they were
        if (old && !existsSync(dest)) await renameRetry(old, dest).catch(() => {});
        if (moved && existsSync(fresh)) await renameRetry(fresh, src).catch(() => {});
        throw e;
    }
    log(`installed: Nav-Primary = ${describe(dest)}${moved ? ' (moved there from the build folder)' : ''}`);
    if (old) { log('deleting the previous database'); await removeDir(old, progress('removed')); log('done'); }
}

async function remove() {
    if (!existsSync(dest)) { console.log('nothing to remove'); return; }
    if (!ours(dest)) throw new Error(`Nav-Primary was not built by this project (${describe(dest)}); leaving it`);
    const old = `${dest}.old-${Date.now()}`;
    await renameRetry(dest, old);
    log('removed Nav-Primary; the aircraft uses its package database again. Deleting its files...');
    await removeDir(old, progress('removed'));
    await removeLeftovers();
    log('done');
}

async function main() {
    if (process.argv.includes('--status'))
        console.log(existsSync(dest) ? `Nav-Primary: ${describe(dest)}` : 'Nav-Primary: none (the aircraft uses its package database)');
    else if (process.argv.includes('--remove')) await remove();
    else await install();
}
main().catch(e => {
    // Windows won't delete or rename files that are open: the sim may hold the database while the MD-11 is loaded.
    if (['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(e.code))
        console.error(`${e.code}: ${e.path ?? ''}\nThe files are in use: go to the main menu (or quit the sim) and run this again.`);
    else console.error('install:', e.message || e);
    process.exit(1);
});
