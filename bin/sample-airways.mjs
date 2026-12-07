#!/usr/bin/env node
// Time waypoint airway (ROUTE) requests on a random sample of the sim's waypoints at several levels of
// parallelism, and estimate a full pass and an airway crawl.
//   PARALLEL=64,128,256 node bin/sample-airways.mjs [samplePerRun=1500]
import { readFileSync, writeFileSync } from 'node:fs';
import { connect } from '../src/sim.mjs';
import { WaypointReader } from '../src/waypoint.mjs';

const perRun = Number(process.argv[2]) || 1500;
const TIMEOUT = Number(process.env.TIMEOUT_MS) || 2000;
const all = JSON.parse(readFileSync(new URL('../cache/all-waypoint.json', import.meta.url)));
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
const pool = all.slice();
for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }

const { handle } = await connect('MD11 airway sample');
const reader = new WaypointReader(handle);
const rows = [], airways = new Set();
let withRoutes = 0, routes = 0, terminal = 0, fetched = 0;
try {
    let offset = 0;
    for (const parallel of (process.env.PARALLEL || '64,128,256').split(',').map(Number)) {
        const batch = pool.slice(offset, offset + perRun); offset += perRun;
        const t0 = Date.now(), results = [];
        let next = 0;
        await Promise.all(Array.from({ length: parallel }, async () => {
            while (next < batch.length) { const w = batch[next++]; const r = await reader.read(w.icao, w.region, 'W', TIMEOUT); r.doneAt = Date.now(); results.push(r); }
        }));
        const okDone = results.filter(r => r.wpt).map(r => r.doneAt);
        const ms = Math.max(...okDone) - t0;   // until the last answered request: unanswered ones only add their timeout
        for (const { wpt } of results) {
            if (!wpt) continue;
            fetched++;
            if (wpt.terminal) terminal++;
            if (wpt.routes.length) { withRoutes++; routes += wpt.routes.length; wpt.routes.forEach(r => airways.add(r.name)); }
        }
        const row = { parallel, waypoints: batch.length, seconds: +(ms / 1000).toFixed(1), perSecond: +(batch.length / (ms / 1000)).toFixed(1),
            timedOut: results.filter(r => r.timedOut).length, noData: results.filter(r => !r.wpt).length, slowestAnsweredMs: Math.max(...results.filter(r => r.wpt).map(r => r.ms)) };
        rows.push(row); console.log(JSON.stringify(row));
    }
    const best = Math.max(...rows.map(r => r.perSecond));
    const share = withRoutes / fetched;
    console.log(`sampled ${fetched}: ${(share * 100).toFixed(1)}% on an airway (avg ${(routes / Math.max(withRoutes, 1)).toFixed(1)} segments), ` +
        `${(terminal / fetched * 100).toFixed(1)}% terminal; ${airways.size} distinct airway names seen`);
    console.log(`estimate at ${best}/s: all ${all.length} waypoints ≈ ${Math.round(all.length / best / 60)} min; ` +
        `crawl of the ≈${Math.round(share * all.length)} airway waypoints (+ ${12773} VOR/NDB seeds) ≈ ${Math.round((share * all.length + 12773) / best / 60)} min`);
    console.log('SimConnect exceptions:', reader.exceptions.length);
    writeFileSync(new URL('../cache/sample-airways.json', import.meta.url), JSON.stringify({ rows, share, terminal: terminal / fetched }, null, 2));
} finally { handle.close(); setTimeout(() => process.exit(), 200); }
