// Many small files, fast on Windows too. There each new or deleted file waits for the virus scanner, so one at
// a time the ~95,000 procedure leg files take many minutes; with dozens in flight the waits overlap.
import { copyFile, mkdir, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Run tasks with at most `limit` in flight. add() waits while the pool is full; done() waits for the rest.
// The first error is thrown from the next add() or from done().
export function pool(limit = 64) {
    const running = new Set();
    let error = null;
    return {
        async add(task) {
            if (error) throw error;
            while (running.size >= limit) await Promise.race(running);
            const p = Promise.resolve().then(task).then(() => {}, e => { error ??= e; }).finally(() => running.delete(p));
            running.add(p);
        },
        async done() { await Promise.all(running); if (error) throw error; },
    };
}

export const writer = (limit = 64) => {
    const p = pool(limit);
    return { write: (file, data) => p.add(() => writeFile(file, data)), done: () => p.done() };
};

const every = (n, onProgress) => { let k = 0; return () => { if (onProgress && ++k % n === 0) onProgress(k); }; };

// Delete a folder and everything in it, files in parallel. Missing: nothing to do.
export async function removeDir(dir, onProgress) {
    const tick = every(10000, onProgress);
    const walk = async d => {
        let entries;
        try { entries = await readdir(d, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
        const p = pool(64);
        for (const e of entries) {
            const f = path.join(d, e.name);
            if (e.isDirectory()) await walk(f);
            else await p.add(async () => { await unlink(f); tick(); });
        }
        await p.done();
        await rmdir(d).catch(e => (e.code === 'ENOTEMPTY' || e.code === 'EPERM' ? rm(d, { recursive: true, force: true }) : Promise.reject(e)));
    };
    await walk(dir);
}

// Copy a folder tree, files in parallel.
export async function copyDir(src, dest, onProgress) {
    const tick = every(10000, onProgress);
    const walk = async (s, d) => {
        await mkdir(d, { recursive: true });
        const p = pool(64);
        for (const e of await readdir(s, { withFileTypes: true })) {
            if (e.isDirectory()) await walk(path.join(s, e.name), path.join(d, e.name));
            else await p.add(async () => { await copyFile(path.join(s, e.name), path.join(d, e.name)); tick(); });
        }
        await p.done();
    };
    await walk(src, dest);
}

// rename(), retried for up to `ms`: Windows refuses to rename a folder while a file in it is open, which the
// virus scanner does for a moment after a file is written.
export async function renameRetry(from, to, ms = 30000) {
    const t0 = Date.now();
    for (let wait = 100; ; wait = Math.min(wait * 2, 2000)) {
        try { return await rename(from, to); } catch (e) {
            if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code) || Date.now() - t0 > ms) throw e;
            await new Promise(r => setTimeout(r, wait));
        }
    }
}
