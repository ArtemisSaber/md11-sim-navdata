#!/usr/bin/env node
// Time airport detail requests (runways, ILS, procedure names; no legs) on a random sample of the sim's
// airports, at several levels of parallelism, and estimate a full first build.
//   node bin/sample-airports.mjs [samplePerRun=150]
import { readFileSync, writeFileSync } from 'node:fs';
import { connect } from '../src/sim.mjs';
import { AirportReader } from '../src/airport.mjs';

const perRun = Number(process.argv[2]) || 150;
const all = JSON.parse(readFileSync(new URL('../cache/all-airport.json', import.meta.url)));
const HUBS = ['KJFK', 'KLAX', 'KORD', 'KATL', 'KDFW', 'EGLL', 'EDDF', 'LFPG', 'EHAM', 'LEMD', 'LIRF', 'LSZH', 'EKCH',
    'ESSA', 'ENGM', 'UUEE', 'OMDB', 'VHHH', 'RJTT', 'RKSI', 'ZBAA', 'WSSS', 'YSSY', 'SBGR', 'FAOR'];

// Deterministic shuffle so reruns pick the same airports.
let seed = 42;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
const pool = all.map(a => a.icao).filter(i => !HUBS.includes(i));
for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }

async function run(reader, icaos, parallel) {
    const t0 = Date.now(), results = [];
    let next = 0;
    await Promise.all(Array.from({ length: parallel }, async () => {
        while (next < icaos.length) { const icao = icaos[next++]; results.push({ icao, ...(await reader.read(icao)) }); }
    }));
    return { ms: Date.now() - t0, results };
}

const { handle } = await connect('MD11 airport sample');
const reader = new AirportReader(handle);
const summary = [];
try {
    let offset = Number(process.env.OFFSET) || 0;
    for (const parallel of (process.env.PARALLEL || "1,8,32").split(",").map(Number)) {
        const icaos = pool.slice(offset, offset + perRun); offset += perRun;
        const { ms, results } = await run(reader, icaos, parallel);
        const ok = results.filter(r => r.airport), timedOut = results.filter(r => r.timedOut).length;
        const withProcs = ok.filter(r => r.airport.departures.length + r.airport.arrivals.length + r.airport.approaches.length > 0).length;
        const withRunways = ok.filter(r => r.airport.runways.length > 0).length;
        const row = { parallel, airports: icaos.length, seconds: +(ms / 1000).toFixed(1), perSecond: +(icaos.length / (ms / 1000)).toFixed(1),
            timedOut, withRunways, withProcedures: withProcs, slowestMs: Math.max(...results.map(r => r.ms)) };
        summary.push(row); console.log(JSON.stringify(row));
    }
    const best = Math.max(...summary.map(r => r.perSecond));
    const hubs = await run(reader, HUBS, 8);
    const hubRow = { hubs: HUBS.length, seconds: +(hubs.ms / 1000).toFixed(1), messages: hubs.results.reduce((s, r) => s + r.messages, 0),
        slowest: hubs.results.sort((a, b) => b.ms - a.ms).slice(0, 3).map(r => `${r.icao} ${r.ms} ms`),
        procedures: hubs.results.reduce((s, r) => s + (r.airport ? r.airport.departures.length + r.airport.arrivals.length + r.airport.approaches.length : 0), 0) };
    console.log(JSON.stringify(hubRow));
    const procShare = summary.reduce((s, r) => s + r.withProcedures, 0) / summary.reduce((s, r) => s + r.airports, 0);
    console.log(`estimate: all ${all.length} airports ≈ ${Math.round(all.length / best / 60)} min at ${best}/s; ` +
        `${Math.round(procShare * 100)}% of the sample have procedures (≈ ${Math.round(procShare * all.length)} airports)`);
    console.log('SimConnect exceptions:', reader.exceptions.length);
    writeFileSync(new URL('../cache/sample-airports.json', import.meta.url), JSON.stringify({ summary, hubRow }, null, 2));
} finally { handle.close(); setTimeout(() => process.exit(), 200); }
