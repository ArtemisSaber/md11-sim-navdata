// SimConnect access for reading the sim's navigation data.
import { open, Protocol, FacilityListType, SimConnectDataType, SimConnectPeriod } from 'node-simconnect';
import { simConnectPort } from './paths.mjs';

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Where SimConnect is: MSFS_SIMCONNECT=host:port; on Windows, whatever node-simconnect finds (the sim's named
// pipe, or the port it writes to the registry); elsewhere the static IPv4 port in the sim's SimConnect.xml.
export function simConnectAddress(env = process.env, platform = process.platform) {
    if (env.MSFS_SIMCONNECT) {
        const m = env.MSFS_SIMCONNECT.match(/^\[?([^\]]*?)\]?(?::(\d+))?$/);
        return { host: m[1] || '127.0.0.1', port: Number(m[2]) || 500 };
    }
    if (platform === 'win32') return null;
    return { host: '127.0.0.1', port: simConnectPort() ?? 50500 };
}

export async function connect(appName = 'MD11 sim navdata') {
    const addr = simConnectAddress();
    const where = addr ? `${addr.host}:${addr.port}` : 'the local sim (named pipe, or the port in the registry)';
    try {
        return await Promise.race([
            open(appName, Protocol.SunRise, addr ? { remote: addr } : undefined),
            sleep(8000).then(() => { throw new Error('timed out'); }),
        ]);
    } catch (e) {
        const why = e.errors?.[0]?.code || e.code || e.message || String(e);   // refused localhost: AggregateError
        throw new Error(`can't reach SimConnect at ${where} (${why}); is MSFS running?`);
    }
}

let nextId = 7000;
export const newId = () => nextId++;

// System state: 'Sim' (1 = in a flight, 0 = menus), 'AircraftLoaded', 'FlightLoaded', ...
export function systemState(handle, name, timeoutMs = 3000) {
    const id = newId();
    return new Promise(resolve => {
        const t = setTimeout(() => { handle.removeListener('systemState', on); resolve(null); }, timeoutMs);
        const on = s => {
            if (s.requestID !== id) return;
            clearTimeout(t); handle.removeListener('systemState', on);
            resolve({ int: s.dataInteger, float: s.dataFloat, str: s.dataString });
        };
        handle.on('systemState', on);
        handle.requestSystemState(id, name);
    });
}

export const LIST_TYPES = { airport: FacilityListType.AIRPORT, waypoint: FacilityListType.WAYPOINT, vor: FacilityListType.VOR, ndb: FacilityListType.NDB };

// Every facility of one type in the sim's database (worldwide), as plain objects:
//   airport  { icao, region, lat, lon, alt }
//   waypoint { icao, region, lat, lon, alt, magVar }
//   ndb      { ... waypoint, freq }
//   vor      { ... ndb, flags, localizer, glideLat, glideLon, glideAlt, glideAngle }   (ILS localizers included)
// The sim answers SimConnect_RequestAllFacilities with the same list messages as RequestFacilitiesList.
const LIST_EVENT = { airport: ['airportList', 'airports'], waypoint: ['waypointList', 'waypoints'], vor: ['vorList', 'vors'], ndb: ['ndbList', 'ndbs'] };
const plain = (kind, f) => {
    const o = { icao: f.icao, region: f.region, lat: f.latitude, lon: f.longitude, alt: f.altitude };
    if (kind !== 'airport') o.magVar = f.magVar;
    if (kind === 'ndb' || kind === 'vor') o.freq = f.frequency;
    if (kind === 'vor') Object.assign(o, { flags: f.flags, localizer: f.localizer, glideLat: f.glideLat, glideLon: f.glideLon, glideAlt: f.glideAlt, glideAngle: f.glideSlipeAngle });
    return o;
};
export function allFacilities(handle, kind, { timeoutMs = 120000, onProgress } = {}) {
    const id = newId();
    const [event, field] = LIST_EVENT[kind];
    const out = [];
    return new Promise((resolve, reject) => {
        let timer, sendId;
        const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(new Error(`no ${kind} list data for ${timeoutMs / 1000} s`)), timeoutMs); };
        const finish = err => {
            clearTimeout(timer);
            handle.removeListener(event, on);
            handle.removeListener('exception', onEx);
            err ? reject(err) : resolve(out);
        };
        const on = msg => {
            if (msg.requestID !== id) return;
            for (const f of msg[field]) out.push(plain(kind, f));
            onProgress?.(msg.entryNumber + 1, msg.outOf);
            if (msg.entryNumber + 1 >= msg.outOf) finish(); else arm();
        };
        const onEx = ex => { if (ex.sendId === sendId) finish(new Error(`SimConnect exception ${ex.exceptionName || ex.exception}`)); };
        handle.on(event, on);
        handle.on('exception', onEx);
        arm();
        // node-simconnect 4.2.1 writes (requestId, type), but SimConnect_RequestAllFacilities takes
        // (type, requestId): pass them swapped so the packet comes out in the sim's order.
        sendId = handle.requestAllFacilities(LIST_TYPES[kind], id);
    });
}

// One facility with a flat list of fields; reader(buffer) decodes them. Resolves null if not found.
export function facility(handle, fields, reader, { icao, region = '', type, timeoutMs = 5000 }) {
    const def = newId(), req = newId();
    for (const f of fields) handle.addToFacilityDefinition(def, f);
    return new Promise(resolve => {
        let result = null;
        const t = setTimeout(() => done(), timeoutMs);
        const done = () => { clearTimeout(t); handle.removeListener('facilityData', on); handle.removeListener('facilityDataEnd', end); resolve(result); };
        const on = d => { if (d.userRequestId === req && result === null) result = reader(d.data); };
        const end = d => { if (d.userRequestId === req) done(); };
        handle.on('facilityData', on);
        handle.on('facilityDataEnd', end);
        if (type) handle.requestFacilityData(def, req, icao, region, type);
        else handle.requestFacilityData(def, req, icao);
    });
}

// Is the sim at its main menu (no aircraft flying)? CAMERA STATE is 32 there; otherwise the 'Sim' system state
// (0 in the menus). False in a flight, also when unsure: the MD-11's database is only replaced at the menu.
export async function atMainMenu(handle) {
    const def = newId(), req = newId();
    handle.addToDataDefinition(def, 'CAMERA STATE', 'number', SimConnectDataType.INT32);
    const camera = await new Promise(resolve => {
        const t = setTimeout(() => { handle.removeListener('simObjectData', on); resolve(null); }, 3000);
        const on = d => { if (d.requestID !== req) return; clearTimeout(t); handle.removeListener('simObjectData', on); resolve(d.data.readInt32()); };
        handle.on('simObjectData', on);
        handle.requestDataOnSimObject(req, def, 0, SimConnectPeriod.ONCE);
    });
    if (camera === 32) return true;
    return (await systemState(handle, 'Sim'))?.int === 0;
}
