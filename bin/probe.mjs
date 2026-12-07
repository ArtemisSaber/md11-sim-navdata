#!/usr/bin/env node
// probe: can the sim's navigation data be read right now (main menu or in flight), and how fast?
//   node bin/probe.mjs          state + a few single lookups
//   node bin/probe.mjs --lists  also the worldwide airport/waypoint/VOR/NDB lists, timed, saved to cache/
import { mkdirSync, writeFileSync } from 'node:fs';
import { connect, systemState, allFacilities, facility } from '../src/sim.mjs';

const withLists = process.argv.includes('--lists');
const ms = t0 => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
const latLon = b => ({ lat: +b.readFloat64().toFixed(5), lon: +b.readFloat64().toFixed(5) });

const { handle } = await connect('MD11 navdata probe');
try {
    const sim = await systemState(handle, 'Sim');
    const flight = await systemState(handle, 'FlightLoaded');
    const aircraft = await systemState(handle, 'AircraftLoaded');
    console.log(`state: Sim=${sim?.int} (${sim?.int ? 'in a flight' : 'menus'})  flight=${flight?.str || '-'}  aircraft=${aircraft?.str || '-'}`);

    const lookups = [
        ['airport EFHK', ['OPEN AIRPORT', 'LATITUDE', 'LONGITUDE', 'CLOSE AIRPORT'], { icao: 'EFHK' }],
        ['airport VHHX (Kai Tak add-on)', ['OPEN AIRPORT', 'LATITUDE', 'LONGITUDE', 'CLOSE AIRPORT'], { icao: 'VHHX' }],
        ['waypoint XENAS', ['OPEN WAYPOINT', 'LATITUDE', 'LONGITUDE', 'CLOSE WAYPOINT'], { icao: 'XENAS', region: 'ES', type: 'W' }],
        ['VOR HEL', ['OPEN VOR', 'VOR_LATITUDE', 'VOR_LONGITUDE', 'CLOSE VOR'], { icao: 'HEL', region: 'EF', type: 'V' }],
    ];
    for (const [label, fields, key] of lookups) {
        const t0 = Date.now();
        const r = await facility(handle, fields, latLon, key);
        console.log(`${label.padEnd(30)} ${r ? JSON.stringify(r) : 'NO DATA'}  (${ms(t0)})`);
    }

    if (withLists) {
        mkdirSync(new URL('../cache/', import.meta.url), { recursive: true });
        for (const kind of ['airport', 'vor', 'ndb', 'waypoint']) {
            const t0 = Date.now();
            let last = 0;
            const list = await allFacilities(handle, kind, {
                onProgress: (n, of) => { if (Date.now() - last > 2000) { last = Date.now(); process.stdout.write(`  ${kind}: ${n}/${of} messages\r`); } },
            });
            console.log(`all ${kind}s: ${list.length} in ${ms(t0)}${' '.repeat(20)}`);
            writeFileSync(new URL(`../cache/all-${kind}.json`, import.meta.url), JSON.stringify(list));
        }
    }
} catch (e) {
    console.error('probe:', e.message || e);
    process.exitCode = 1;
} finally {
    handle.close();
    setTimeout(() => process.exit(), 200);
}
