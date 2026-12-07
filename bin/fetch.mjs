#!/usr/bin/env node
// Fetch the sim's navigation data into cache/sim/ (works from the main menu):
//   lists.json       every airport, waypoint, VOR/ILS and NDB (bulk lists)
//   navaids.json     VOR/ILS and NDB details (name, type, TACAN/DME, localizer, glideslope)
//   routes.json      airway segments, per waypoint and per navaid
//   airports/X.json  airport details: runways, thresholds, ILS idents, procedure names
//   procedures/X.json  procedures with legs
//
//   airport-index.json  every airport asked, with its runway and procedure counts (resume point)
//
//   node bin/fetch.mjs [--airports all|EFHK,EGLL] [--skip lists,navaids,routes] [--refresh]
//   --airports all  every airport with a 3-4 character ident; skips those already in the index
//   --refresh       ignore the index and ask every airport again
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cacheDir } from '../src/paths.mjs';
import { connect, allFacilities } from '../src/sim.mjs';
import { pool } from '../src/reader.mjs';
import { vorReader, ndbReader } from '../src/navaid.mjs';
import { WaypointReader } from '../src/waypoint.mjs';
import { AirportReader } from '../src/airport.mjs';
import { ProcedureReader } from '../src/procedures.mjs';
import { navaidOfWaypoint } from '../src/match.mjs';

const arg = (name, def = '') => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const airports = arg('airports', 'EFHK,EGLL').split(',').filter(Boolean);
const skip = new Set(arg('skip').split(',').filter(Boolean));
const dir = pathToFileURL(path.join(cacheDir(), 'sim') + path.sep);
for (const d of ['', 'airports/', 'procedures/']) mkdirSync(new URL(d, dir), { recursive: true });
const save = (name, data) => writeFileSync(new URL(name, dir), JSON.stringify(data));
const load = name => JSON.parse(readFileSync(new URL(name, dir)));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const progress = what => (done, total) => log(`  ${what} ${done}/${total}`);

async function main() {
const { handle } = await connect('MD11 navdata fetch');
try {
    let lists;
    if (skip.has('lists') && existsSync(new URL('lists.json', dir))) lists = load('lists.json');
    else {
        lists = { fetchedAt: new Date().toISOString() };
        for (const kind of ['airport', 'waypoint', 'vor', 'ndb']) lists[kind] = await allFacilities(handle, kind);
        save('lists.json', lists);
    }
    log(`lists: ${lists.airport.length} airports, ${lists.waypoint.length} waypoints, ${lists.vor.length} VOR/ILS, ${lists.ndb.length} NDBs`);

    if (!skip.has('navaids')) {
        const vr = vorReader(handle), nr = ndbReader(handle);
        const vors = await pool(lists.vor, 128, async v => (await vr.read(v.icao, v.region, 'V', 3000)).root, progress('VOR'));
        const ndbs = await pool(lists.ndb, 128, async n => (await nr.read(n.icao, n.region, 'N', 3000)).root, progress('NDB'));
        save('navaids.json', { vor: vors, ndb: ndbs });
        log(`navaids: ${vors.filter(Boolean).length}/${vors.length} VOR details, ${ndbs.filter(Boolean).length}/${ndbs.length} NDB details; exceptions ${vr.exceptions.length + nr.exceptions.length}`);
    }

    if (!skip.has('routes')) {
        // Airways: ask every waypoint, and every VOR/NDB as its own type. Waypoint-list entries that are
        // a navaid's position are asked once, as the navaid.
        const nav = navaidOfWaypoint(lists);
        const wr = new WaypointReader(handle);
        const asks = [
            ...lists.waypoint.map((w, i) => nav[i] === undefined ? { kind: 'waypoint', i, icao: w.icao, region: w.region, type: 'W' } : null).filter(Boolean),
            ...lists.vor.map((v, i) => (v.flags & 2) ? null : { kind: 'vor', i, icao: v.icao, region: v.region, type: 'V' }).filter(Boolean),
            ...lists.ndb.map((n, i) => ({ kind: 'ndb', i, icao: n.icao, region: n.region, type: 'N' })),
        ];
        const t0 = Date.now();
        let unanswered = 0;
        const res = await pool(asks, 256, async a => {
            const r = await wr.read(a.icao, a.region, a.type, 2000);
            if (!r.wpt) { unanswered++; return null; }
            return r.wpt.routes.length ? { kind: a.kind, i: a.i, routes: r.wpt.routes } : null;
        }, progress('routes'));
        const withRoutes = res.filter(Boolean);
        save('routes.json', withRoutes);
        log(`routes: asked ${asks.length} in ${Math.round((Date.now() - t0) / 1000)} s; ${withRoutes.length} on an airway, ${unanswered} unanswered`);
    }

    // Airports: details (runways, ILS, procedure names), then procedures with legs where there are any.
    // airport-index.json records every airport asked, so an interrupted run resumes where it stopped.
    // airports/X.json is written only for airports with runways, procedures/X.json only with procedures.
    const indexFile = 'airport-index.json';
    const index = existsSync(new URL(indexFile, dir)) && !process.argv.includes('--refresh') ? load(indexFile) : {};
    const all = airports.length === 1 && airports[0] === 'all';
    // The FMC takes 4-character airport idents; the sim's longer ones (37,000 small fields) cannot be entered.
    const todo = all ? lists.airport.map(a => a.icao).filter(i => /^[A-Z0-9]{3,4}$/.test(i) && !index[i]) : airports;
    const ar = new AirportReader(handle), pr = new ProcedureReader(handle);
    const t0 = Date.now();
    let done = 0, failed = 0;
    await pool(todo, 64, async icao => {
        const a = await ar.read(icao, 15000);
        const x = a.airport;
        if (!x || a.timedOut) { failed++; return; }
        const nProcs = x.departures.length + x.arrivals.length + x.approaches.length;
        if (x.runways.length) save(`airports/${icao}.json`, x);
        if (x.runways.length && nProcs) {
            const p = await pr.read(icao, 30000);
            if (!p.airport || p.timedOut) { failed++; return; }
            save(`procedures/${icao}.json`, p.airport);
        }
        index[icao] = { runways: x.runways.length, procedures: nProcs, at: new Date().toISOString() };
        if (++done % 2000 === 0) { save(indexFile, index); log(`  airports ${done}/${todo.length}`); }
        if (!all) log(`airport ${icao}: ${x.runways.length} runways, ${x.departures.length} SIDs, ${x.arrivals.length} STARs, ${x.approaches.length} approaches`);
    });
    save(indexFile, index);
    const vals = Object.values(index);
    log(`airports: asked ${todo.length} in ${Math.round((Date.now() - t0) / 1000)} s, ${failed} unanswered; index has ${vals.length}, ${vals.filter(v => v.runways).length} with runways, ${vals.filter(v => v.runways && v.procedures).length} with procedures`);
    save('meta.json', { fetchedAt: new Date().toISOString(), airports: all ? 'all' : airports });
} finally { handle.close(); setTimeout(() => process.exit(), 200); }
}
main().catch(e => { console.error('fetch:', e.message || e); process.exit(1); });
