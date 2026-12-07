// The Windows program (`npm run exe` builds dist/md11-sim-navdata.exe).
// Double-click it for a menu. With a command it runs bin/fetch.mjs, bin/build.mjs or bin/install.mjs with their
// options, e.g. md11-sim-navdata.exe fetch --airports EGLL | build | install --status
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { isSea } from 'node:sea';
import { fileURLToPath } from 'node:url';
import { cacheDir, workDir } from '../src/paths.mjs';
import { connect, atMainMenu } from '../src/sim.mjs';

const EXE = isSea();
globalThis.md11NavdataExe = EXE;                    // cacheDir(): %LOCALAPPDATA%\md11-sim-navdata
const COMMANDS = {
    fetch: () => import('../bin/fetch.mjs'),
    build: () => import('../bin/build.mjs'),
    install: () => import('../bin/install.mjs'),
};

// Each step runs as a child process: the bin scripts end with process.exit.
const self = EXE ? [process.execPath] : [process.execPath, fileURLToPath(import.meta.url)];
const run = (args, opts = { stdio: 'inherit' }) => spawnSync(self[0], [...self.slice(1), ...args], opts).status;
const output = args => (spawnSync(self[0], [...self.slice(1), ...args], { encoding: 'utf8' }).stdout || '').trim();
const json = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

function status() {
    const sim = path.join(cacheDir(), 'sim');
    const index = json(path.join(sim, 'airport-index.json'));
    const meta = json(path.join(sim, 'meta.json'));
    const vals = index ? Object.values(index) : [];
    console.log(`  installed:    ${output(['install', '--status']).replace(/^Nav-Primary: /, '') || '?'}`);
    console.log(`  fetched:      ${vals.length ? `${vals.filter(v => v.runways).length.toLocaleString()} airports with runways` +
        (meta?.fetchedAt ? `, last fetch ${new Date(meta.fetchedAt).toLocaleString()}` : ', not finished') : 'nothing yet'}`);
    console.log(`  data folder:  ${cacheDir()}`);
    console.log(`  MD-11 folder: ${workDir() ?? 'not found (load the MD-11 in the sim once)'}`);
}

// Ask the sim whether it's at the main menu: the MD-11's database is only replaced there. True also when the
// sim isn't running (nothing can be using the files).
async function simAtMenu() {
    let h;
    try { ({ handle: h } = await connect('MD11 navdata menu check')); } catch { return true; }
    try { return await atMainMenu(h); } finally { h.close(); }
}

// Answers from the console, one line each, queued (they may arrive before the question, e.g. from a file).
// null at the end of input: treated as "quit".
function lineReader() {
    const rl = createInterface({ input: process.stdin });
    const lines = [], waiting = [];
    let closed = false;
    rl.on('line', l => (waiting.length ? waiting.shift()(l) : lines.push(l)));
    rl.on('close', () => { closed = true; while (waiting.length) waiting.shift()(null); });
    return {
        ask(q) {
            process.stdout.write(q);
            if (lines.length) return Promise.resolve(lines.shift());
            return closed ? Promise.resolve(null) : new Promise(r => waiting.push(r));
        },
        close: () => rl.close(),
    };
}

async function whenAtMenu(rl, what) {
    for (;;) {
        if (await simAtMenu()) return true;
        const a = await rl.ask(`You're in a flight. Go back to the sim's main menu, then press Enter to ${what} (or type s to skip): `);
        if (a === null || a.trim().toLowerCase() === 's') return false;
    }
}

async function update(rl, refresh) {
    const sim = path.join(cacheDir(), 'sim');
    const skip = refresh ? [] : ['lists', 'navaids', 'routes'].filter(k => existsSync(path.join(sim, `${k}.json`)));
    console.log(refresh || !skip.length
        ? 'Fetching everything from the sim: about 25 minutes. Keep MSFS at the main menu.'
        : 'Fetching what is missing from the sim. Keep MSFS at the main menu.');
    const fetchArgs = ['fetch', '--airports', 'all', ...(skip.length ? ['--skip', skip.join(',')] : []), ...(refresh ? ['--refresh'] : [])];
    if (run(fetchArgs) !== 0) { console.log('\nThe fetch stopped. Is MSFS running? Choose 1 to carry on where it stopped.'); return; }
    console.log('\nBuilding the MD-11 database (on Windows a few minutes: about 95,000 small files)...');
    if (run(['build']) !== 0) { console.log('The build failed (see above).'); return; }
    if (!(await whenAtMenu(rl, 'install it'))) { console.log('Not installed. Choose 1 later to install the build.'); return; }
    run(['install']);
}

async function remove(rl) {
    if (await whenAtMenu(rl, 'remove it')) run(['install', '--remove']);
}

async function menu() {
    const rl = lineReader();
    for (;;) {
        console.log('\nMD-11 navigation database from MSFS 2024');
        console.log('Builds the MD-11 navigation database from the sim\'s own data.\n');
        status();
        console.log(`
  1  Build and install: fetch what is missing from the sim, build, install
     (the first time takes about 25 minutes; MSFS running, at the main menu)
  2  Fetch everything again (after a sim update), build, install
  3  Remove it: the MD-11 uses its own database again
  q  Quit`);
        const answer = await rl.ask('\nChoose: ');
        const choice = answer === null ? 'q' : answer.trim().toLowerCase();
        console.log();
        if (choice === '1') await update(rl, false);
        else if (choice === '2') await update(rl, true);
        else if (choice === '3') await remove(rl);
        else if (choice === 'q' || choice === '0' || choice === 'x') { rl.close(); return; }
    }
}

async function main() {
    const [cmd, ...rest] = process.argv.slice(2);
    if (!cmd) { await menu(); process.exit(0); }
    if (COMMANDS[cmd]) { process.argv = [process.argv[0], process.argv[1], ...rest]; return COMMANDS[cmd](); }
    console.error('usage: md11-sim-navdata [fetch|build|install] [options]   (no command: a menu)');
    process.exit(2);
}
main().catch(e => { console.error('md11-sim-navdata:', e.message || e); process.exit(1); });
