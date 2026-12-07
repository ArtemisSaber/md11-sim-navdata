// An airport's procedures with all their legs, from the sim: departures and arrivals (common route,
// runway transitions, enroute transitions) and approaches (transitions, final, missed). Field layout per
// the SimConnect facility data reference. Every decoder checks that it consumed its message exactly.
import { FacilityDataType as T } from 'node-simconnect';
import { TreeReader } from './reader.mjs';
import { runwayIdent } from './airport.mjs';

export const LEG_FIELDS = ['TYPE', 'FIX_ICAO', 'FIX_REGION', 'FIX_TYPE', 'FIX_LATITUDE', 'FIX_LONGITUDE', 'FIX_ALTITUDE',
    'FLY_OVER', 'DISTANCE_MINUTE', 'TRUE_DEGREE', 'TURN_DIRECTION',
    'ORIGIN_ICAO', 'ORIGIN_REGION', 'ORIGIN_TYPE', 'ORIGIN_LATITUDE', 'ORIGIN_LONGITUDE', 'ORIGIN_ALTITUDE',
    'THETA', 'RHO', 'COURSE', 'ROUTE_DISTANCE', 'APPROACH_ALT_DESC', 'ALTITUDE1', 'ALTITUDE2', 'SPEED_LIMIT', 'VERTICAL_ANGLE',
    'ARC_CENTER_FIX_ICAO', 'ARC_CENTER_FIX_REGION', 'ARC_CENTER_FIX_TYPE', 'ARC_CENTER_FIX_LATITUDE', 'ARC_CENTER_FIX_LONGITUDE', 'ARC_CENTER_FIX_ALTITUDE',
    'IS_IAF', 'IS_IF', 'IS_FAF', 'IS_MAP'];
const legs = kind => [`OPEN ${kind}`, ...LEG_FIELDS, `CLOSE ${kind}`];
const PROC = kind => [`OPEN ${kind}`, 'NAME',
    'OPEN RUNWAY_TRANSITION', 'RUNWAY_NUMBER', 'RUNWAY_DESIGNATOR', ...legs('APPROACH_LEG'), 'CLOSE RUNWAY_TRANSITION',
    'OPEN ENROUTE_TRANSITION', 'NAME', ...legs('APPROACH_LEG'), 'CLOSE ENROUTE_TRANSITION',
    ...legs('APPROACH_LEG'), `CLOSE ${kind}`];

export const PROCEDURE_FIELDS = ['OPEN AIRPORT', 'ICAO',
    ...PROC('DEPARTURE'), ...PROC('ARRIVAL'),
    'OPEN APPROACH', 'TYPE', 'SUFFIX', 'RUNWAY_NUMBER', 'RUNWAY_DESIGNATOR', 'FAF_ICAO', 'FAF_REGION', 'MISSED_ALTITUDE',
    'OPEN APPROACH_TRANSITION', 'TYPE', 'IAF_ICAO', 'NAME', ...legs('APPROACH_LEG'), 'CLOSE APPROACH_TRANSITION',
    ...legs('FINAL_APPROACH_LEG'), ...legs('MISSED_APPROACH_LEG'),
    'CLOSE APPROACH',
    'CLOSE AIRPORT'];

const s = b => b.trim();
const chr = n => (n > 32 && n < 127 ? String.fromCharCode(n) : '');
const fix = (b, withAlt = true) => {
    const f = { icao: s(b.readString8()), region: s(b.readString8()), type: chr(b.readInt32()), lat: b.readFloat64(), lon: b.readFloat64() };
    const altM = b.readFloat64(); if (withAlt) f.altM = altM;
    return f;
};
const leg = b => {
    const l = { type: b.readInt32(), fix: fix(b) };
    Object.assign(l, { flyOver: !!b.readInt32(), distanceMinutes: !!b.readInt32(), trueDegree: !!b.readInt32(), turn: b.readInt32(), origin: fix(b),
        theta: b.readFloat32(), rhoM: b.readFloat32(), course: b.readFloat32(), distance: b.readFloat32(),
        altDesc: b.readInt32(), alt1M: b.readFloat32(), alt2M: b.readFloat32(), speed: b.readFloat32(), vAngle: b.readFloat32(),
        arcCenter: fix(b), isIAF: !!b.readInt32(), isIF: !!b.readInt32(), isFAF: !!b.readInt32(), isMAP: !!b.readInt32() });
    return l;
};
const proc = b => ({ name: s(b.readString8()), runwayTransitions: [], enrouteTransitions: [], legs: [] });

const DECODE = {
    [T.AIRPORT]: b => ({ icao: s(b.readString8()), departures: [], arrivals: [], approaches: [] }),
    [T.DEPARTURE]: proc,
    [T.ARRIVAL]: proc,
    [T.RUNWAY_TRANSITION]: b => ({ runway: runwayIdent(b.readInt32(), b.readInt32()), legs: [] }),
    [T.ENROUTE_TRANSITION]: b => ({ name: s(b.readString8()), legs: [] }),
    [T.APPROACH]: b => ({ type: b.readInt32(), suffix: chr(b.readInt32()), runway: runwayIdent(b.readInt32(), b.readInt32()),
        faf: s(b.readString8()), fafRegion: s(b.readString8()), missedAltM: b.readFloat32(), transitions: [], finalLegs: [], missedLegs: [] }),
    [T.APPROACH_TRANSITION]: b => ({ type: b.readInt32(), iaf: s(b.readString8()), name: s(b.readString8()), legs: [] }),
    [T.APPROACH_LEG]: leg,
    [T.FINAL_APPROACH_LEG]: leg,
    [T.MISSED_APPROACH_LEG]: leg,
};
const LIST = {
    [T.DEPARTURE]: 'departures', [T.ARRIVAL]: 'arrivals', [T.APPROACH]: 'approaches', [T.RUNWAY_TRANSITION]: 'runwayTransitions',
    [T.ENROUTE_TRANSITION]: 'enrouteTransitions', [T.APPROACH_TRANSITION]: 'transitions', [T.APPROACH_LEG]: 'legs',
    [T.FINAL_APPROACH_LEG]: 'finalLegs', [T.MISSED_APPROACH_LEG]: 'missedLegs',
};

export class ProcedureReader {
    constructor(handle) { this.r = new TreeReader(handle, PROCEDURE_FIELDS, DECODE, LIST); }
    get exceptions() { return this.r.exceptions; }
    async read(icao, timeoutMs = 30000) {
        const res = await this.r.read(icao, '', '', timeoutMs);
        return { ...res, airport: res.root };
    }
}
