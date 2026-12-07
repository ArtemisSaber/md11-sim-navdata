// Matching between the sim's lists: which waypoint-list entries are really a VOR's or NDB's position.
const near = (a, b, deg = 0.01) => Math.abs(a.lat - b.lat) < deg && Math.abs(a.lon - b.lon) < deg;

// For each waypoint-list index that coincides with a VOR (non-ILS) or NDB of the same ident and region:
// { kind: 'vor' | 'ndb', i } (index into lists.vor / lists.ndb).
export function navaidOfWaypoint(lists) {
    const byKey = new Map();
    const add = (kind, f, i) => {
        const k = `${f.icao}|${f.region}`;
        if (!byKey.has(k)) byKey.set(k, []);
        byKey.get(k).push({ kind, i, f });
    };
    lists.vor.forEach((v, i) => { if (!(v.flags & 2)) add('vor', v, i); });
    lists.ndb.forEach((n, i) => add('ndb', n, i));
    const out = {};
    lists.waypoint.forEach((w, i) => {
        const hit = byKey.get(`${w.icao}|${w.region}`)?.find(c => near(c.f, w));
        if (hit) out[i] = { kind: hit.kind, i: hit.i };
    });
    return out;
}
