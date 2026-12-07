// Airport details from the sim without procedure legs: runways (with their ILS), and the names of
// departures, arrivals and approaches with their transitions. Field layout per the SimConnect facility
// data reference; each message's data holds the fields requested for its type, in order.
import { FacilityDataType as T } from 'node-simconnect';
import { TreeReader } from './reader.mjs';

const PROC_FIELDS = ['NAME', 'N_RUNWAY_TRANSITIONS', 'N_ENROUTE_TRANSITIONS', 'N_APPROACH_LEGS',
    'OPEN RUNWAY_TRANSITION', 'RUNWAY_NUMBER', 'RUNWAY_DESIGNATOR', 'N_APPROACH_LEGS', 'CLOSE RUNWAY_TRANSITION',
    'OPEN ENROUTE_TRANSITION', 'NAME', 'N_APPROACH_LEGS', 'CLOSE ENROUTE_TRANSITION'];

export const AIRPORT_FIELDS = [
    'OPEN AIRPORT', 'ICAO', 'REGION', 'NAME64', 'LATITUDE', 'LONGITUDE', 'ALTITUDE', 'MAGVAR', 'TRANSITION_ALTITUDE',
    'N_RUNWAYS', 'N_DEPARTURES', 'N_ARRIVALS', 'N_APPROACHES',
    'OPEN RUNWAY', 'LATITUDE', 'LONGITUDE', 'ALTITUDE', 'HEADING', 'LENGTH', 'WIDTH', 'TRUE_SLOPE', 'SURFACE',
    'PRIMARY_NUMBER', 'PRIMARY_DESIGNATOR', 'PRIMARY_ILS_ICAO', 'PRIMARY_ILS_REGION',
    'SECONDARY_NUMBER', 'SECONDARY_DESIGNATOR', 'SECONDARY_ILS_ICAO', 'SECONDARY_ILS_REGION',
    'OPEN PRIMARY_THRESHOLD', 'LENGTH', 'CLOSE PRIMARY_THRESHOLD', 'OPEN SECONDARY_THRESHOLD', 'LENGTH', 'CLOSE SECONDARY_THRESHOLD',
    'CLOSE RUNWAY',
    'OPEN DEPARTURE', ...PROC_FIELDS, 'CLOSE DEPARTURE',
    'OPEN ARRIVAL', ...PROC_FIELDS, 'CLOSE ARRIVAL',
    'OPEN APPROACH', 'TYPE', 'SUFFIX', 'RUNWAY_NUMBER', 'RUNWAY_DESIGNATOR', 'N_TRANSITIONS', 'N_FINAL_APPROACH_LEGS', 'N_MISSED_APPROACH_LEGS',
    'OPEN APPROACH_TRANSITION', 'TYPE', 'IAF_ICAO', 'NAME', 'N_APPROACH_LEGS', 'CLOSE APPROACH_TRANSITION',
    'CLOSE APPROACH',
    'CLOSE AIRPORT',
];

const DESIGNATOR = ['', 'L', 'R', 'C', 'W', 'A', 'B'];
export const runwayIdent = (number, designator) =>
    (number >= 1 && number <= 36 ? String(number).padStart(2, '0') : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][number - 37] ?? '') +
    (DESIGNATOR[designator] ?? '');
const s = b => b.trim();

const DECODE = {
    [T.AIRPORT]: b => ({ icao: s(b.readString8()), region: s(b.readString8()), name: s(b.readString64()),
        lat: b.readFloat64(), lon: b.readFloat64(), altM: b.readFloat64(), magVar: b.readFloat32(), transAltM: b.readFloat32(),
        nRunways: b.readInt32(), nDepartures: b.readInt32(), nArrivals: b.readInt32(), nApproaches: b.readInt32(),
        runways: [], departures: [], arrivals: [], approaches: [] }),
    [T.RUNWAY]: b => ({ lat: b.readFloat64(), lon: b.readFloat64(), altM: b.readFloat64(), heading: b.readFloat32(),
        lengthM: b.readFloat32(), widthM: b.readFloat32(), slope: b.readFloat32(), surface: b.readInt32(),
        primary: runwayIdent(b.readInt32(), b.readInt32()), primaryIls: [s(b.readString8()), s(b.readString8())],
        secondary: runwayIdent(b.readInt32(), b.readInt32()), secondaryIls: [s(b.readString8()), s(b.readString8())], thresholds: [] }),
    // PRIMARY_THRESHOLD then SECONDARY_THRESHOLD: displaced threshold length in m
    [T.PAVEMENT]: b => b.readFloat32(),
    [T.DEPARTURE]: b => ({ name: s(b.readString8()), nRunwayTransitions: b.readInt32(), nEnrouteTransitions: b.readInt32(), nLegs: b.readInt32(), runwayTransitions: [], enrouteTransitions: [] }),
    [T.ARRIVAL]: b => ({ name: s(b.readString8()), nRunwayTransitions: b.readInt32(), nEnrouteTransitions: b.readInt32(), nLegs: b.readInt32(), runwayTransitions: [], enrouteTransitions: [] }),
    [T.RUNWAY_TRANSITION]: b => ({ runway: runwayIdent(b.readInt32(), b.readInt32()), nLegs: b.readInt32() }),
    [T.ENROUTE_TRANSITION]: b => ({ name: s(b.readString8()), nLegs: b.readInt32() }),
    [T.APPROACH]: b => ({ type: b.readInt32(), suffix: b.readInt32(), runway: runwayIdent(b.readInt32(), b.readInt32()),
        nTransitions: b.readInt32(), nFinalLegs: b.readInt32(), nMissedLegs: b.readInt32(), transitions: [] }),
    [T.APPROACH_TRANSITION]: b => ({ type: b.readInt32(), iaf: s(b.readString8()), name: s(b.readString8()), nLegs: b.readInt32() }),
};
const CHILD_LIST = {
    [T.RUNWAY]: 'runways', [T.PAVEMENT]: 'thresholds', [T.DEPARTURE]: 'departures', [T.ARRIVAL]: 'arrivals', [T.APPROACH]: 'approaches',
    [T.RUNWAY_TRANSITION]: 'runwayTransitions', [T.ENROUTE_TRANSITION]: 'enrouteTransitions', [T.APPROACH_TRANSITION]: 'transitions',
};

// Reads many airports over one connection, several requests in flight at once.
export class AirportReader {
    constructor(handle) { this.r = new TreeReader(handle, AIRPORT_FIELDS, DECODE, CHILD_LIST); }
    get exceptions() { return this.r.exceptions; }
    async read(icao, timeoutMs = 15000) {
        const res = await this.r.read(icao, '', '', timeoutMs);
        return { ...res, airport: res.root };
    }
}
