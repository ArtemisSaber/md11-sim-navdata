// VOR (incl. ILS/LOC/DME/TACAN) and NDB details from the sim, per the SimConnect facility data reference.
import { FacilityDataType as T } from 'node-simconnect';
import { TreeReader, trim } from './reader.mjs';

export const VOR_FIELDS = ['OPEN VOR', 'VOR_LATITUDE', 'VOR_LONGITUDE', 'VOR_ALTITUDE', 'GS_LATITUDE', 'GS_LONGITUDE', 'GS_ALTITUDE',
    'IS_NAV', 'IS_DME', 'IS_TACAN', 'HAS_GLIDE_SLOPE', 'DME_AT_NAV', 'HAS_BACK_COURSE', 'FREQUENCY', 'TYPE', 'NAV_RANGE', 'MAGVAR',
    'LOCALIZER', 'LOCALIZER_WIDTH', 'GLIDE_SLOPE', 'NAME', 'CLOSE VOR'];
// VOR TYPE: 0 UNKNOWN, 1 TERMINAL, 2 LOW_ALTITUDE, 3 LOW_ALT, 4 HIGH_ALTITUDE, 5 HIGH_ALT, 6 ILS, 7 VOT
const vor = b => ({ lat: b.readFloat64(), lon: b.readFloat64(), altM: b.readFloat64(), gsLat: b.readFloat64(), gsLon: b.readFloat64(), gsAltM: b.readFloat64(),
    isNav: !!b.readInt32(), isDme: !!b.readInt32(), isTacan: !!b.readInt32(), hasGs: !!b.readInt32(), dmeAtNav: !!b.readInt32(), hasBackCourse: !!b.readInt32(),
    freq: b.readUint32(), type: b.readInt32(), rangeM: b.readFloat32(), magVar: b.readFloat32(), localizer: b.readFloat32(), locWidth: b.readFloat32(),
    gsAngle: b.readFloat32(), name: trim(b.readString64()) });

export const NDB_FIELDS = ['OPEN NDB', 'LATITUDE', 'LONGITUDE', 'ALTITUDE', 'FREQUENCY', 'TYPE', 'RANGE', 'MAGVAR', 'IS_TERMINAL_NDB', 'NAME', 'CLOSE NDB'];
// NDB TYPE: 0 compass locator, 1 medium homing, 2 homing, 3 high homing
const ndb = b => ({ lat: b.readFloat64(), lon: b.readFloat64(), altM: b.readFloat64(), freq: b.readUint32(), type: b.readInt32(), rangeM: b.readFloat32(),
    magVar: b.readFloat32(), terminal: !!b.readInt32(), name: trim(b.readString64()) });

export const vorReader = handle => new TreeReader(handle, VOR_FIELDS, { [T.VOR]: vor });
export const ndbReader = handle => new TreeReader(handle, NDB_FIELDS, { [T.NDB]: ndb });
