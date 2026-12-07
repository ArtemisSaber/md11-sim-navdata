// Waypoints with their airway segments (ROUTE children), per the SimConnect facility data reference.
// Each ROUTE names the airway and the next and previous fix along it.
import { FacilityDataType as T } from 'node-simconnect';
import { TreeReader } from './reader.mjs';

const END = ['ICAO', 'REGION', 'TYPE', 'LATITUDE', 'LONGITUDE', 'ALTITUDE'];
export const WAYPOINT_FIELDS = [
    'OPEN WAYPOINT', 'LATITUDE', 'LONGITUDE', 'ALTITUDE', 'TYPE', 'MAGVAR', 'N_ROUTES', 'ICAO', 'REGION', 'IS_TERMINAL_WPT',
    'OPEN ROUTE', 'NAME', 'TYPE', ...END.map(f => 'NEXT_' + f), ...END.map(f => 'PREV_' + f), 'CLOSE ROUTE',
    'CLOSE WAYPOINT',
];
export const ROUTE_LEVEL = ['', 'L', 'H', 'B'];   // NONE, VICTOR (low), JET (high), BOTH
const s = b => b.trim();
const end = b => ({ icao: s(b.readString8()), region: s(b.readString8()), type: String.fromCharCode(b.readInt32() || 32).trim(),
    lat: b.readFloat64(), lon: b.readFloat64(), minAltM: b.readFloat32() });

const DECODE = {
    [T.WAYPOINT]: b => ({ lat: b.readFloat64(), lon: b.readFloat64(), altM: b.readFloat64(), type: b.readInt32(), magVar: b.readFloat32(),
        nRoutes: b.readInt32(), icao: s(b.readString8()), region: s(b.readString8()), terminal: !!b.readInt32(), routes: [] }),
    [T.ROUTE]: b => ({ name: s(b.readString32()), level: ROUTE_LEVEL[b.readInt32()] ?? '', next: end(b), prev: end(b) }),
};

export class WaypointReader {
    constructor(handle) { this.r = new TreeReader(handle, WAYPOINT_FIELDS, DECODE, { [T.ROUTE]: 'routes' }); }
    get exceptions() { return this.r.exceptions; }
    // type: 'W' waypoint, 'V' VOR, 'N' NDB
    async read(icao, region, type = 'W', timeoutMs = 15000) {
        const res = await this.r.read(icao, region, type, timeoutMs);
        return { ...res, wpt: res.root };
    }
}
