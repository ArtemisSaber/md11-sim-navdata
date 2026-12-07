// Where the sim and the MD-11 keep their files on this machine: MSFS 2024 from Steam under Proton (Linux), or
// from Steam or the Microsoft Store on Windows. MSFS_DATA_DIR overrides the sim's data folder, MD11_WORK_DIR the
// aircraft's work folder.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Fetched and built data: cache/ in this folder, or %LOCALAPPDATA%\md11-sim-navdata for the Windows .exe
// (exe/main.mjs). MD11_NAVDATA_CACHE overrides.
export function cacheDir() {
    if (process.env.MD11_NAVDATA_CACHE) return process.env.MD11_NAVDATA_CACHE;
    if (globalThis.md11NavdataExe) return path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'md11-sim-navdata');
    return fileURLToPath(new URL('../cache/', import.meta.url));
}

const SIM = 'Microsoft Flight Simulator 2024';
const STEAM_APP_ID = '2537590';
const STORE_PACKAGE = 'Microsoft.Limitless_8wekyb3d8bbwe';
const AIRCRAFT = 'tfdidesign-aircraft-md11';     // the aircraft's package; its work folder is WASM/MSFS2024/<package>/work

// Folders where the sim keeps MISSIONS/, SimConnect.xml, UserCfg.opt and WASM/, most likely first.
export function simDataDirs(env = process.env, platform = process.platform, home = homedir()) {
    if (env.MSFS_DATA_DIR) return [env.MSFS_DATA_DIR];
    if (platform === 'win32') {
        const appData = env.APPDATA || path.win32.join(home, 'AppData', 'Roaming');
        const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local');
        return [path.win32.join(appData, SIM), path.win32.join(local, 'Packages', STORE_PACKAGE, 'LocalState')];
    }
    return steamLibraries(home).map(lib => path.posix.join(lib, 'steamapps', 'compatdata', STEAM_APP_ID, 'pfx', 'drive_c',
        'users', 'steamuser', 'AppData', 'Roaming', SIM));
}

// Linux Steam libraries: the default one, then those listed in libraryfolders.vdf.
function steamLibraries(home) {
    const roots = [path.join(home, '.local', 'share', 'Steam'), path.join(home, '.steam', 'steam')];
    const libs = [];
    for (const root of roots) {
        if (existsSync(root) && !libs.includes(root)) libs.push(root);
        try {
            const vdf = readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
            for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) if (!libs.includes(m[1])) libs.push(m[1]);
        } catch { }
    }
    return libs;
}

export function simDataDir() {
    return simDataDirs().find(d => existsSync(d)) ?? null;
}

// The aircraft's work folder, where Nav-Primary / Nav-Secondary are read from.
export function workDir() {
    if (process.env.MD11_WORK_DIR) return process.env.MD11_WORK_DIR;
    const cands = simDataDirs().map(d => path.join(d, 'WASM', 'MSFS2024', AIRCRAFT, 'work'));
    return cands.find(d => existsSync(d)) ?? null;
}

// The static IPv4 port in the sim's SimConnect.xml, or null. (Under Proton the sim has no named pipe a Linux
// program can use, so a TCP port must be set up there.)
export function simConnectPort() {
    for (const d of simDataDirs()) {
        let xml;
        try { xml = readFileSync(path.join(d, 'SimConnect.xml'), 'latin1'); } catch { continue; }
        for (const m of xml.matchAll(/<SimConnect\.Comm>([\s\S]*?)<\/SimConnect\.Comm>/g)) {
            const field = n => (m[1].match(new RegExp(`<${n}>\\s*([^<]*?)\\s*</${n}>`, 'i')) || [])[1];
            if ((field('Protocol') || '').toUpperCase() !== 'IPV4') continue;
            const port = Number(field('Port'));
            if (port > 0) return port;
        }
    }
    return null;
}
