// Convert the sim's navigation data (cache/sim/) into the MD-11 database format (docs/FORMAT.md).
// The sim is the only source of navigation data. Fields the
// sim has no data for get fixed defaults: ILS category 3 with a glideslope (0 without), crossing height 50 ft.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { removeDir, writer } from './files.mjs';
import { navaidOfWaypoint } from './match.mjs';
import * as codes from './codes.mjs';

export const FT = 3.28084, NM = 1852;
const r8 = x => Math.round(x * 1e8) / 1e8;
const r3 = x => Math.round(x * 1e3) / 1e3;
const r1 = x => Math.round(x * 10) / 10;
const ft = m => Math.round(m * FT);
const bcd = n => parseInt(String(n), 16);
export const freqVor = hz => bcd(Math.round(hz / 1e4)) * 256;    // 114.20 MHz -> 0x11420 << 8
export const freqNdb = hz => bcd(Math.round(hz / 10)) * 256;     // 346 kHz -> 0x34600 << 8
const upper = s => (s || '').toUpperCase();

// ---- IDs: stable across builds (cache/ids.json), never reused -------------------------------------
export class Ids {
    constructor(file) {
        this.file = file;
        this.t = existsSync(file) ? JSON.parse(readFileSync(file)) : {};
    }
    get(table, key) {
        const t = this.t[table] ??= { next: 1, map: {} };
        return t.map[key] ??= t.next++;
    }
    save() { writeFileSync(this.file, JSON.stringify(this.t)); }
}

// ---- small spatial lookups ---------------------------------------------------------------------------
class Index {
    constructor() { this.m = new Map(); }
    add(key, lat, lon, value) { if (!this.m.has(key)) this.m.set(key, []); this.m.get(key).push({ lat, lon, value }); }
    // Nearest entry with this key; maxDeg limits how far it may be.
    find(key, lat, lon, maxDeg = 1.5) {
        let best = null, bd = Infinity;
        for (const c of this.m.get(key) ?? []) {
            const d = (c.lat - lat) ** 2 + ((c.lon - lon) * Math.cos(lat * Math.PI / 180)) ** 2;
            if (d < bd) { bd = d; best = c; }
        }
        return best && (lat === undefined || Math.sqrt(bd) <= maxDeg) ? best.value : null;
    }
}

// destination point: from (lat, lon) go dist metres on true bearing brg
function move(lat, lon, brg, dist) {
    const R = 6371008.8, d = dist / R, b = brg * Math.PI / 180, p1 = lat * Math.PI / 180, l1 = lon * Math.PI / 180;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
    const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    return [p2 * 180 / Math.PI, ((l2 * 180 / Math.PI) + 540) % 360 - 180];
}

function bearingDist(a, b) {
    const r = Math.PI / 180, p1 = a.lat * r, p2 = b.lat * r, dl = (b.lon - a.lon) * r;
    const brg = (Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / r + 360) % 360;
    const d = 2 * Math.asin(Math.sqrt(Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2)) * 6371008.8;
    return [brg, d];
}

// ---- AIRAC cycle for a date (cycle 2501 began 23 JAN 2025; 28-day cycles) ---------------------------
export function airac(date = new Date()) {
    const day = 86400000, epoch = Date.UTC(2025, 0, 23);
    const n = Math.floor((date - epoch) / day / 28);
    const start = new Date(epoch + n * 28 * day), end = new Date(start.getTime() + 27 * day);
    const yStart = new Date(Date.UTC(start.getUTCFullYear(), 0, 1));
    const first = Math.ceil((yStart - epoch) / day / 28);   // first cycle starting in that year
    const name = `${String(start.getUTCFullYear()).slice(2)}${String(n - first + 1).padStart(2, '0')}`;
    const fmt = d => `${String(d.getUTCDate()).padStart(2, '0')}${'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC'.substr(d.getUTCMonth() * 3, 3)}${String(d.getUTCFullYear()).slice(2)}`;
    return { name, start: fmt(start), end: fmt(end) };
}

// ARINC 424 five-character lat/lon grid points (region XX), e.g. 5020N = 50N 020W, 50N20 = 50N 120W.
export function gridPoints() {
    const out = [];
    for (let lat = 0; lat <= 89; lat++) for (let lon = 0; lon <= 180; lon++) {
        for (const [q, sl, so] of [['N', 1, -1], ['S', -1, 1], ['W', -1, -1], ['E', 1, 1]]) {
            const la = String(lat).padStart(2, '0');
            const ident = lon < 100 ? `${la}${String(lon).padStart(2, '0')}${q}` : `${la}${q}${String(lon - 100).padStart(2, '0')}`;
            out.push({ ident, lat: sl * lat, lon: so * lon });
        }
    }
    return out;
}

const SURFACE = s => ([0, 4, 15, 17, 18, 19, 23, 32].includes(s) ? 'ASP' : [2, 26, 27, 28, 29, 30, 31].includes(s) ? 'WAT' : s >= 254 ? 'U' : 'GRE');
// The sim's VOR TYPE is its service class (by range: 1 terminal ~40 nm, 2 low ~60 nm, 3 high ~195 nm).
const VOR_USAGE = t => ({ 1: 'T', 2: 'L', 3: 'H' })[t] ?? 'B';
const APPROACH = { 1: ['P', 'GPS'], 2: ['V', 'VOR'], 3: ['N', 'NDB'], 4: ['I', 'ILS'], 5: ['L', 'LOC'], 6: ['U', 'SDF'], 7: ['X', 'LDA'],
    8: ['D', 'VORDME'], 9: ['Q', 'NDBDME'], 10: ['R', 'RNAV'], 11: ['B', 'LOCDME'] };
const nearestVorVar = (vors, lat, lon) => {
    let best = null, bd = Infinity;
    for (const v of vors) {
        if (v.flags & 2) continue;
        const d = (v.lat - lat) ** 2 + ((v.lon - lon) * Math.cos(lat * Math.PI / 180)) ** 2;
        if (d < bd) { bd = d; best = v; }
    }
    return best && bd < 9 ? best.magVar : 0;   // within ~180 nm
};
// The sim's glideslope altitude is sometimes far off (RJTT 16L: -50 ft for a runway at 31 ft); then the
// threshold elevation, which the glidepath is referenced to, is used.
const gsElevation = (gsFt, rwyFt) => (Math.abs(gsFt - rwyFt) > 50 ? rwyFt : gsFt);
// Circling approaches (no runway) are written once per runway, named the way the format does: V09-A, "VORA  CTL 09".
const CIRCLING = { 1: 'GPS', 2: 'VOR', 3: 'NDB', 4: 'ILS', 5: 'LOC', 6: 'SDF', 7: 'LDA', 8: 'VDM', 9: 'NDM', 10: 'RNV', 11: 'LDM' };
export const TRACK = ['', 'AF', 'CA', 'CD', 'CF', 'CI', 'CR', 'DF', 'FA', 'FC', 'FD', 'FM', 'HA', 'HF', 'HM', 'IF', 'PI', 'RF', 'TF', 'VA', 'VD', 'VI', 'VM', 'VR'];
// Legs that end at a DME distance or radial from their navaid, or turn about it: they need the navaid even
// when the sim gives no bearing/distance of a fix from it (VHHX SIKOU RW31: CD 023 to 50 DME CH).
const NAVAID_LEGS = new Set(['AF', 'CD', 'CI', 'CR', 'FC', 'FD', 'PI', 'VD', 'VI', 'VR']);
const COURSE_LEGS = new Set(['AF', 'CA', 'CD', 'CF', 'CI', 'CR', 'FA', 'FC', 'FD', 'FM', 'HA', 'HF', 'HM', 'PI', 'VA', 'VD', 'VI', 'VM', 'VR']);

export function altCode(l) {
    const a = n => String(Math.round(n * FT)).padStart(5, '0');
    switch (l.altDesc) {
        case 1: return a(l.alt1M);
        case 2: return a(l.alt1M) + 'A';
        case 3: return a(l.alt1M) + 'B';
        case 4: return a(Math.max(l.alt1M, l.alt2M)) + 'B' + a(Math.min(l.alt1M, l.alt2M)) + 'A';
        default: return '';
    }
}

// ---- the build ---------------------------------------------------------------------------------------
// airports: a list of idents, or 'all' for every fetched airport (cache/sim/airports/).
// onProgress({ airports, of, procedureFiles }) is called every 2,000 airports.
export async function build({ simDir, outDir, idsFile, airports, onProgress = () => {} }) {
    const read = name => JSON.parse(readFileSync(new URL(name, simDir)));
    const only = airports === 'all' || airports?.[0] === 'all'
        ? readdirSync(new URL('airports/', simDir)).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort()
        : airports;
    // Leg files are written per airport as it is built; start from an empty folder so none are left over.
    await removeDir(outDir + '/procedurelegs');
    mkdirSync(outDir + '/procedurelegs', { recursive: true });
    const legFiles = writer(64);
    let procedureFiles = 0, airportsDone = 0;
    const lists = read('lists.json'), navs = read('navaids.json'), routes = read('routes.json');
    const ids = new Ids(idsFile);
    const T = { airports: [], airportlookup: [], runways: [], ilses: [], navaids: [], navaidlookup: [], waypoints: [], waypointlookup: [], airways: [], airwaylegs: [], terminals: [] };
    const stats = {};

    // Navaids, each also a waypoint (Collocated). ILS localizers go to ilses (and, with DME, to navaids as ILS-DME).
    const navIdx = new Index();       // 'V|EG|LAM' / 'N|EG|EPM' -> { navId, wptId }
    const ilsIdx = new Index();       // 'EG|IAA' -> list entry
    const navaidWpt = { vor: {}, ndb: {} };
    const keyCount = new Map();
    const addNavaid = (kind, i, f, type, name, freq, usage) => {
        const key = `${kind === 'ndb' ? 'N' : 'V'}|${f.region}|${f.icao}|${f.lat.toFixed(3)}|${f.lon.toFixed(3)}`;
        const ID = ids.get('navaids', key);
        T.navaids.push({ ID, Ident: f.icao, Type: type, Name: upper(name) || f.icao, Freq: freq, Channel: '', Usage: usage,
            Latitude: r8(f.lat), Longitude: r8(f.lon), Elevation: ft(f.alt), SlavedVar: 0 });
        const lk = `${f.icao}|${type}|${f.region}`;
        keyCount.set(lk, (keyCount.get(lk) ?? 0) + 1);
        T.navaidlookup.push({ Ident: f.icao, Type: type, Country: f.region, NavKeyCode: keyCount.get(lk), ID });
        const wptId = ids.get('waypoints', 'nav:' + key);
        T.waypoints.push({ ID: wptId, Ident: f.icao, Name: upper(name) || f.icao, Latitude: r8(f.lat), NavaidID: ID, Longitude: r8(f.lon), Collocated: 1 });
        T.waypointlookup.push({ Ident: f.icao, Country: f.region, ID: wptId });
        navIdx.add(`${kind === 'ndb' ? 'N' : 'V'}|${f.region}|${f.icao}`, f.lat, f.lon, { navId: ID, wptId, ils: type === 8 });
        if (kind !== 'ils') navaidWpt[kind][i] = wptId;
        return ID;
    };
    // A detail request is by ident + region only, so with duplicates it may describe another station.
    const own = (d, f) => d && Math.abs(d.lat - f.lat) < 0.02 && Math.abs(d.lon - f.lon) < 0.02 ? d : null;
    let foreign = 0;
    lists.vor.forEach((v, i) => {
        const d = own(navs.vor[i], v);
        if (navs.vor[i] && !d) foreign++;
        if (v.flags & 2) {                         // localizer
            ilsIdx.add(`${v.region}|${v.icao}`, v.lat, v.lon, { ...v, detail: d });
            if (v.flags & 8) addNavaid('ils', i, v, 8, d?.name, freqVor(v.freq), 'H');
            return;
        }
        const nav = v.flags & 1, dme = v.flags & 8, tacan = d?.isTacan;
        const type = nav ? (tacan ? 2 : dme ? 4 : 1) : (tacan ? 3 : dme ? 9 : 0);
        if (!type) return;
        addNavaid('vor', i, v, type, d?.name, freqVor(v.freq), VOR_USAGE(d?.type));
    });
    lists.ndb.forEach((n, i) => {
        const d = own(navs.ndb[i], n);
        if (navs.ndb[i] && !d) foreign++;
        addNavaid('ndb', i, n, 5, d?.name, freqNdb(n.freq), d?.terminal ? 'T' : d?.type === 3 ? 'H' : 'L');
    });
    stats.navaidDetailsOfAnotherStation = foreign;

    // Waypoints (the list includes navaid positions: those become the navaid's waypoint).
    const wptIdx = new Index();       // 'W|EG|BIG26' -> wptId
    const onNav = navaidOfWaypoint(lists);
    const wptIdOf = {};
    lists.waypoint.forEach((w, i) => {
        if (onNav[i]) { wptIdOf[i] = navaidWpt[onNav[i].kind][onNav[i].i]; return; }
        const ID = ids.get('waypoints', `W|${w.region}|${w.icao}|${w.lat.toFixed(4)}|${w.lon.toFixed(4)}`);
        wptIdOf[i] = ID;
        T.waypoints.push({ ID, Ident: w.icao, Name: w.icao, Latitude: r8(w.lat), NavaidID: null, Longitude: r8(w.lon), Collocated: 0 });
        T.waypointlookup.push({ Ident: w.icao, Country: w.region, ID });
        wptIdx.add(`W|${w.region}|${w.icao}`, w.lat, w.lon, ID);
    });
    for (const g of gridPoints()) {
        const ID = ids.get('waypoints', 'XX|' + g.ident);
        T.waypoints.push({ ID, Ident: g.ident, Name: g.ident, Latitude: g.lat, NavaidID: null, Longitude: g.lon, Collocated: 0 });
        T.waypointlookup.push({ Ident: g.ident, Country: 'XX', ID });
    }
    const identOfWpt = new Map(T.waypoints.map(w => [w.ID, w.Ident]));
    // A fix as the sim names it (ident, region, type V/N/W, position) -> waypoints.json ID
    const fixId = f => {
        if (!f?.icao) return null;
        const order = f.type === 'V' ? ['V', 'N', 'W'] : f.type === 'N' ? ['N', 'V', 'W'] : ['W', 'V', 'N'];
        for (const t of order) {
            const hit = t === 'W' ? wptIdx.find(`W|${f.region}|${f.icao}`, f.lat, f.lon) : navIdx.find(`${t}|${f.region}|${f.icao}`, f.lat, f.lon);
            if (hit) return typeof hit === 'number' ? hit : hit.wptId;
        }
        return null;
    };

    // Airways: segments from every waypoint's ROUTE entries, chained per airway ident, both directions.
    const LEVEL = { L: 'L', H: 'H', B: 'B' };
    const edges = new Map();          // ident -> Map('a>b' -> level)
    let unresolved = 0;
    for (const e of routes) {
        const src = e.kind === 'waypoint' ? wptIdOf[e.i] : navaidWpt[e.kind][e.i];
        if (!src) continue;
        for (const r of e.routes) {
            if (!edges.has(r.name)) edges.set(r.name, new Map());
            const m = edges.get(r.name), lvl = LEVEL[r.level] ?? 'B';
            if (r.next.icao) { const n = fixId(r.next); n ? m.set(`${src}>${n}`, lvl) : unresolved++; }
            if (r.prev.icao) { const p = fixId(r.prev); p ? m.set(`${p}>${src}`, lvl) : unresolved++; }
        }
    }
    stats.airwayEndpointsUnresolved = unresolved;
    for (const [ident, m] of [...edges].sort((a, b) => a[0].localeCompare(b[0]))) {
        const AirwayID = ids.get('airways', ident);
        T.airways.push({ ID: AirwayID, Ident: ident });
        const next = new Map(), indeg = new Map();
        for (const k of m.keys()) {
            const [a, b] = k.split('>').map(Number);
            if (!next.has(a)) next.set(a, []);
            next.get(a).push(b);
            indeg.set(b, (indeg.get(b) ?? 0) + 1);
        }
        const used = new Set(), chains = [];
        const walk = start => {
            const chain = [start];
            let cur = start;
            for (;;) {
                const n = (next.get(cur) ?? []).find(b => !used.has(`${cur}>${b}`));
                if (n === undefined) break;
                used.add(`${cur}>${n}`); chain.push(n); cur = n;
            }
            if (chain.length > 1) chains.push(chain);
        };
        for (const a of next.keys()) if (!indeg.get(a)) while ((next.get(a) ?? []).some(b => !used.has(`${a}>${b}`))) walk(a);
        for (const k of m.keys()) if (!used.has(k)) walk(Number(k.split('>')[0]));
        for (const c of chains) for (const chain of [c, [...c].reverse()]) {
            chain.slice(1).forEach((b, j) => {
                const a = chain[j];
                T.airwaylegs.push({ ID: 0, AirwayID, Level: m.get(`${a}>${b}`) ?? m.get(`${b}>${a}`), Waypoint1ID: a, Waypoint2ID: b,
                    IsStart: j === 0 ? 1 : 0, IsEnd: j === chain.length - 2 ? 1 : 0, Waypoint1: identOfWpt.get(a), Waypoint2: identOfWpt.get(b) });
            });
        }
    }
    T.airwaylegs.forEach((l, i) => { l.ID = i + 1; });

    // Airports, runways, ILS, terminals and procedure legs.
    const listAirport = new Map(lists.airport.map(a => [a.icao, a]));
    for (const icao of only) {
        if (++airportsDone % 2000 === 0) onProgress({ airports: airportsDone, of: only.length, procedureFiles });
        const file = new URL(`airports/${icao}.json`, simDir);
        if (!existsSync(file)) continue;
        const a = JSON.parse(readFileSync(file));
        const procs = existsSync(new URL(`procedures/${icao}.json`, simDir)) ? read(`procedures/${icao}.json`) : null;
        const AirportID = ids.get('airports', icao);
        T.airports.push({ ID: AirportID, Name: upper(a.name), ICAO: icao, PrimaryID: null, Latitude: r8(a.lat), Longitude: r8(a.lon),
            Elevation: ft(listAirport.get(icao)?.alt ?? a.altM), TransAlt: a.transAltM > 0 ? Math.round(a.transAltM * FT / 10) * 10 : 18000 });
        T.airportlookup.push({ extID: a.region + icao, ID: AirportID });
        const rwy = {};                   // ident -> runway record
        const magVarOf = {};              // runway ident -> sim magVar (360 - east variation): its ILS's, else the airport's
        for (const w of a.runways) {
            const [dispP = 0, dispS = 0] = w.thresholds;
            const ends = [
                { ident: w.primary, hdg: w.heading, rise: -1, ils: w.primaryIls, at: move(...move(w.lat, w.lon, w.heading + 180, w.lengthM / 2), w.heading, dispP) },
                { ident: w.secondary, hdg: (w.heading + 180) % 360, rise: 1, ils: w.secondaryIls, at: move(...move(w.lat, w.lon, w.heading, w.lengthM / 2), w.heading + 180, dispS) },
            ];
            for (const e of ends) {
                if (!e.ident) continue;
                const ID = ids.get('runways', `${icao}|${e.ident}`);
                const rec = { ID, AirportID, Ident: e.ident, TrueHeading: r3(e.hdg), Length: ft(w.lengthM), Width: ft(w.widthM), Surface: SURFACE(w.surface),
                    Latitude: r8(e.at[0]), Longitude: r8(e.at[1]), Elevation: ft(w.altM + e.rise * (w.lengthM / 2) * Math.tan((w.slope || 0) * Math.PI / 180)) };
                T.runways.push(rec); rwy[e.ident] = rec;
                const [ilsIdent, ilsRegion] = e.ils;
                const loc = ilsIdent && ilsIdx.find(`${ilsRegion}|${ilsIdent}`, w.lat, w.lon, 0.3);
                magVarOf[e.ident] = loc ? loc.magVar : a.magVar;
                if (!loc) continue;
                T.ilses.push({ ID: ids.get('ilses', `${icao}|${e.ident}`), RunwayID: ID, Freq: freqVor(loc.freq), GsAngle: r1(loc.glideAngle) || 3,
                    Latitude: r8(loc.lat), Longitude: r8(loc.lon), Category: loc.flags & 4 ? 3 : 0, Ident: ilsIdent, LocCourse: Math.round(loc.localizer) % 360,
                    CrossingHeight: 50, Elevation: gsElevation(ft(loc.glideAlt || loc.alt), rec.Elevation), HasDme: loc.flags & 8 ? 1 : 0 });
            }
        }
        if (!procs) continue;
        const legsByTerminal = {};
        // Variation for converting true courses: the airport's, or where it is 0 (the VHHX add-on) the
        // nearest VOR's. Polar airports' VORs are true-referenced (0) as well, so their courses stay true.
        let trueVar;
        const varForTrue = () => (trueVar ??= a.magVar || nearestVorVar(lists.vor, a.lat, a.lon));
        const navOf = f => {
            if (!f?.icao || (f.type !== 'V' && f.type !== 'N')) return null;
            const hit = navIdx.find(`${f.type}|${f.region}|${f.icao}`, f.lat, f.lon);
            return hit && !hit.ils ? hit.navId : null;
        };
        // A leg to the runway threshold (no waypoint) is written the way the format does: a course to the
        // threshold with its distance from the previous fix. Without them the FMC draws a floating (TF) point.
        const leg = (TerminalID, Type, Transition, l, prev) => {
            let code = TRACK[l.type] || '';
            let rwyCourse = null, rwyDist = null;
            // The sim's runway fix lies down the runway (EGLL RW09L: 1.6 km past the threshold), though its DME
            // distance is the threshold's. Use the threshold from the runway geometry instead.
            const thr = l.fix.type === 'R' ? rwy[l.fix.icao.replace(/^RW/, '')] : null;
            if (thr) l = { ...l, fix: { ...l.fix, lat: thr.Latitude, lon: thr.Longitude } };
            if (l.fix.type === 'R' && (code === 'TF' || code === 'CF') && prev?.fix?.icao) {
                const pf = prev.fix.type === 'R' && rwy[prev.fix.icao.replace(/^RW/, '')];
                const [brg, d] = bearingDist(pf ? { lat: pf.Latitude, lon: pf.Longitude } : prev.fix, l.fix);
                const mv = magVarOf[l.fix.icao.replace(/^RW/, '')] ?? a.magVar;
                code = 'CF'; rwyCourse = Math.round((brg + mv) % 360) || 360; rwyDist = r1(d / NM);
            }
            const isRwy = l.fix.type === 'R', hasFix = !!l.fix.icao;
            const WptID = hasFix && !isRwy && l.fix.type !== 'A' ? fixId(l.fix) : null;
            const hasBrg = !!l.origin.icao && (l.rhoM > 0 || l.theta > 0);
            const hasOrigin = hasBrg || (!!l.origin.icao && NAVAID_LEGS.has(code) && (l.origin.lat !== 0 || l.origin.lon !== 0));
            // The sim marks some courses true (northern Canada; the VHHX add-on); the format's are magnetic.
            const course = l.trueDegree ? (l.course + varForTrue()) % 360 : l.course;
            const center = l.arcCenter?.icao ? l.arcCenter : null;
            return { ID: 0, TerminalID, Type, Transition, TrackCode: code,
                WptID, WptLat: hasFix ? r8(l.fix.lat) : null, WptLon: hasFix ? r8(l.fix.lon) : null,
                TurnDir: l.turn === 1 ? 'L' : l.turn === 2 ? 'R' : '',
                NavID: hasOrigin ? navOf(l.origin) : null, NavLat: hasOrigin ? r8(l.origin.lat) : null, NavLon: hasOrigin ? r8(l.origin.lon) : null,
                NavBear: hasBrg ? r1(l.theta) : null, NavDist: hasBrg ? r1(l.rhoM / NM) : null,
                Course: rwyCourse ?? (COURSE_LEGS.has(code) ? r1(course) : null),
                Distance: rwyDist ?? (l.distance > 0 ? r1(l.distanceMinutes ? l.distance : l.distance / NM) : null),
                Alt: l.isMAP ? 'MAP' : altCode(l), Vnav: l.vAngle ? r1(l.vAngle > 180 ? 360 - l.vAngle : l.vAngle) : null,
                CenterID: center ? fixId(center) : null, CenterLat: center ? r8(center.lat) : null, CenterLon: center ? r8(center.lon) : null,
                IsFlyOver: l.flyOver ? -1 : 0, SpeedLimit: l.speed > 0 ? Math.round(l.speed) : null, IsFAF: l.isFAF ? -1 : 0, IsMAP: l.isMAP ? -1 : 0 };
        };
        // The sim lists some procedures twice (12V: two VOR/DME-A); the first is kept. null for a repeat.
        const seen = new Set();
        const terminal = (Proc, name, fullName, rwyIdent, key) => {
            const ID = ids.get('terminals', `${icao}|${Proc}|${key}`);
            if (seen.has(ID)) { stats.duplicateProcedures = (stats.duplicateProcedures ?? 0) + 1; return null; }
            seen.add(ID);
            T.terminals.push({ ID, AirportID, Proc, ICAO: icao, FullName: fullName, Name: name, Rwy: rwyIdent, RwyID: rwy[rwyIdent]?.ID ?? null });
            return ID;
        };
        // SIDs: runway transitions (1), common route (2), enroute transitions (3).
        // STARs: enroute transitions (1), common route (2), runway transitions (3).
        for (const [Proc, list] of [[2, procs.departures], [1, procs.arrivals]]) {
            for (const p of list) {
                const rts = p.runwayTransitions.filter(t => t.runway);
                const single = rts.length === 1 ? rts[0] : null;
                const tid = terminal(Proc, p.name, p.name, single?.runway ?? '', p.name);
                if (tid === null) continue;
                const out = [];
                const rwLegs = () => {
                    if (single && !p.legs.length) return single.legs.map((l, i, arr) => leg(tid, '2', Proc === 2 ? 'ALL' : 'RW' + single.runway, l, arr[i - 1]));
                    return rts.flatMap(t => t.legs.map((l, i, arr) => leg(tid, Proc === 2 ? '1' : '3', 'RW' + t.runway, l, arr[i - 1])));
                };
                const common = p.legs.map((l, i, arr) => leg(tid, '2', 'ALL', l, arr[i - 1]));
                const enroute = p.enrouteTransitions.flatMap(t => t.legs.map((l, i, arr) => leg(tid, Proc === 2 ? '3' : '1', t.name, l, arr[i - 1])));
                if (Proc === 2) out.push(...rwLegs(), ...common, ...enroute);
                else out.push(...enroute, ...common, ...rwLegs());
                legsByTerminal[tid] = out;
            }
        }
        for (const ap of procs.approaches) {
            const [letter, word] = APPROACH[ap.type] ?? [];
            if (!letter) { stats.skippedApproachTypes = [...new Set([...(stats.skippedApproachTypes ?? []), ap.type])]; continue; }
            const suffix = /^[A-Z1-9]$/.test(ap.suffix) ? ap.suffix : '';   // '0': none
            // A circling approach goes to the runway its final segment ends at, else to every runway end.
            const circling = !ap.runway;
            const endRwy = circling && [...ap.finalLegs].reverse().map(l => l.fix.type === 'R' && l.fix.icao.replace(/^RW/, '')).find(r => r && rwy[r]);
            const runways = !circling ? [ap.runway] : endRwy ? [endRwy] : Object.keys(rwy);
            if (circling) stats.circlingApproaches = (stats.circlingApproaches ?? 0) + 1;
            for (const r of runways) {
                const name = letter + r + (suffix ? (r.length === 2 ? '-' : '') + suffix : '');   // V04-A, V16LA
                const tid = terminal(3, name, circling ? `${CIRCLING[ap.type]}${suffix}  CTL ${r}` : `${name} ${word} ${r}`, r, name);
                if (tid === null) continue;
                legsByTerminal[tid] = [
                    ...ap.transitions.flatMap(t => t.legs.map((l, i, arr) => leg(tid, 'A', t.name || t.iaf, l, arr[i - 1]))),
                    ...ap.finalLegs.map((l, i, arr) => leg(tid, letter, '', l, arr[i - 1])),
                    ...ap.missedLegs.map((l, i, arr) => leg(tid, letter, '', l, arr[i - 1])),
                ];
            }
        }
        for (const [tid, legs] of Object.entries(legsByTerminal)) {
            legs.forEach((l, i) => { l.ID = Number(tid) * 1000 + i; });
            await legFiles.write(`${outDir}/procedurelegs/termid_${tid}.json`, JSON.stringify(legs));
            procedureFiles++;
        }
    }

    await legFiles.done();
    onProgress({ airports: only.length, of: only.length, procedureFiles });

    // Write.
    const cyc = airac();
    for (const [name, rows] of Object.entries(T)) writeFileSync(`${outDir}/${name}.json`, JSON.stringify(rows));
    writeFileSync(`${outDir}/config.json`, JSON.stringify([{ key: 'CycleEndDate', val: cyc.end }, { key: 'CycleName', val: cyc.name }, { key: 'CycleStartDate', val: cyc.start }]));
    writeFileSync(`${outDir}/cycle.json`, JSON.stringify({ cycle: cyc.name, revision: '1', name: 'MSFS sim navdata' }));
    writeFileSync(`${outDir}/cycle_info.txt`, `Built from the MSFS 2024 navigation data on ${new Date().toISOString().slice(0, 10)} (sim lists fetched ${lists.fetchedAt}).\n`);
    for (const f of ['navaidtypes', 'surfacetypes', 'trmlegtypes']) writeFileSync(`${outDir}/${f}.json`, JSON.stringify(codes[f]));
    ids.save();
    return { counts: Object.fromEntries(Object.entries(T).map(([k, v]) => [k, v.length])), procedureFiles, cycle: cyc, stats };
}
