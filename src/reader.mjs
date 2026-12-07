// Generic SimConnect facility reader: one data definition, many requests in flight at once. Each answer
// is a tree of messages (parent/child by uniqueRequestId); `decode[type]` turns one message into an
// object and `list[type]` names the array on its parent that it is appended to.
import { newId } from './sim.mjs';

export class TreeReader {
    constructor(handle, fields, decode, list = {}) {
        Object.assign(this, { h: handle, decode, list, def: newId(), pending: new Map(), exceptions: [], misaligned: 0 });
        for (const f of fields) handle.addToFacilityDefinition(this.def, f);
        handle.on('exception', ex => this.exceptions.push(ex));
        handle.on('facilityData', d => {
            const p = this.pending.get(d.userRequestId);
            if (!p) return;
            const dec = decode[d.type];
            if (!dec) { p.unknown.add(d.type); return; }
            const item = dec(d.data);
            if (d.data.remaining() !== 0) { this.misaligned++; p.misaligned.push([d.type, d.data.remaining()]); }
            p.messages++;
            p.byId.set(d.uniqueRequestId, item);
            if (!p.root) p.root = item;
            else p.byId.get(d.parentUniqueRequestId)?.[list[d.type]]?.push(item);
        });
        handle.on('facilityDataEnd', d => {
            const p = this.pending.get(d.userRequestId);
            if (!p) return;
            this.pending.delete(d.userRequestId); clearTimeout(p.timer);
            p.resolve({ root: p.root, messages: p.messages, ms: Date.now() - p.t0, misaligned: p.misaligned, unknown: [...p.unknown] });
        });
    }

    // type: '' for airports, 'W' waypoint, 'V' VOR/ILS, 'N' NDB
    read(icao, region = '', type = '', timeoutMs = 15000) {
        const req = newId();
        return new Promise(resolve => {
            const p = { resolve, root: null, messages: 0, byId: new Map(), t0: Date.now(), misaligned: [], unknown: new Set() };
            p.timer = setTimeout(() => {
                this.pending.delete(req);
                resolve({ root: p.root, messages: p.messages, ms: Date.now() - p.t0, timedOut: true, misaligned: p.misaligned, unknown: [...p.unknown] });
            }, timeoutMs);
            this.pending.set(req, p);
            if (type) this.h.requestFacilityData(this.def, req, icao, region, type);
            else this.h.requestFacilityData(this.def, req, icao);
        });
    }
}

// Runs fn over items with `parallel` calls in flight; onProgress(done, total) every 1000.
export async function pool(items, parallel, fn, onProgress) {
    const out = new Array(items.length);
    let next = 0, done = 0;
    await Promise.all(Array.from({ length: Math.min(parallel, items.length) }, async () => {
        while (next < items.length) {
            const i = next++;
            out[i] = await fn(items[i], i);
            if (++done % 1000 === 0) onProgress?.(done, items.length);
        }
    }));
    return out;
}

export const trim = b => b.trim();
export const chr = n => (n > 32 && n < 127 ? String.fromCharCode(n) : '');
