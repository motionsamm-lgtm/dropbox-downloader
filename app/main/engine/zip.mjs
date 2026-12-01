// Minimal store-only ZIP writer (ZIP64 when needed) and a verifier that
// re-reads every entry and checks its CRC-32. Footage is already
// compressed, so "store" keeps assembly as fast as a copy. Works the same on
// Windows and macOS (the 1.x Mac app used ditto/unzip).
import {crc32} from 'node:zlib';
import * as fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';

const U32 = 0xffffffff;
const dosTime = date => {
  const d = new Date(date);
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const day = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return {time, day};
};

// entries: [{name: 'a/b.mp4', file: absolutePath} | {name: 'dir/', directory: true}]
export async function writeZip(target, entries, {signal, onProgress = () => {}} = {}) {
  const out = await fs.open(target, 'wx');
  let offset = 0, written = 0;
  const central = [];
  const write = async (buffer, position = offset) => {
    await out.write(buffer, 0, buffer.length, position);
    if (position === offset) offset += buffer.length;
  };
  try {
    for (const entry of entries) {
      signal?.throwIfAborted();
      const name = Buffer.from(entry.name, 'utf8');
      const stat = entry.directory ? {size: 0, mtime: new Date()} : await fs.stat(entry.file);
      const size = stat.size;
      const zip64 = size >= U32 || offset >= U32;
      const {time, day} = dosTime(stat.mtime);
      const extra = zip64 ? Buffer.alloc(20) : Buffer.alloc(0);
      if (zip64) { extra.writeUInt16LE(1, 0); extra.writeUInt16LE(16, 2); extra.writeBigUInt64LE(BigInt(size), 4); extra.writeBigUInt64LE(BigInt(size), 12); }
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(zip64 ? 45 : 20, 4);
      local.writeUInt16LE(0x0800, 6);           // UTF-8 names
      local.writeUInt16LE(0, 8);                // stored
      local.writeUInt16LE(time, 10); local.writeUInt16LE(day, 12);
      local.writeUInt32LE(0, 14);               // CRC patched below
      local.writeUInt32LE(zip64 ? U32 : size, 18);
      local.writeUInt32LE(zip64 ? U32 : size, 22);
      local.writeUInt16LE(name.length, 26); local.writeUInt16LE(extra.length, 28);
      const headerAt = offset;
      await write(Buffer.concat([local, name, extra]));
      let crc = 0, copied = 0;
      if (!entry.directory) {
        for await (const chunk of createReadStream(entry.file, {signal, highWaterMark: 4 * 1024 * 1024})) {
          crc = crc32(chunk, crc);
          await write(chunk);
          copied += chunk.length;
          written += chunk.length;
          onProgress(written);
        }
        if (copied !== size) throw new Error('A file changed size while the ZIP was assembled.');
      }
      const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32LE(crc >>> 0, 0);
      await out.write(crcBuf, 0, 4, headerAt + 14);
      central.push({name, size, crc: crc >>> 0, time, day, headerAt, directory: Boolean(entry.directory)});
    }
    const cdStart = offset;
    for (const e of central) {
      const need64 = e.size >= U32 || e.headerAt >= U32;
      const extra = need64 ? Buffer.alloc(28) : Buffer.alloc(0);
      if (need64) {
        extra.writeUInt16LE(1, 0); extra.writeUInt16LE(24, 2);
        extra.writeBigUInt64LE(BigInt(e.size), 4); extra.writeBigUInt64LE(BigInt(e.size), 12); extra.writeBigUInt64LE(BigInt(e.headerAt), 20);
      }
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE((3 << 8) | 45, 4);        // made by: unix, 4.5
      h.writeUInt16LE(need64 ? 45 : 20, 6);
      h.writeUInt16LE(0x0800, 8); h.writeUInt16LE(0, 10);
      h.writeUInt16LE(e.time, 12); h.writeUInt16LE(e.day, 14);
      h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(need64 ? U32 : e.size, 20); h.writeUInt32LE(need64 ? U32 : e.size, 24);
      h.writeUInt16LE(e.name.length, 28); h.writeUInt16LE(extra.length, 30); h.writeUInt16LE(0, 32);
      h.writeUInt16LE(0, 34); h.writeUInt16LE(0, 36);
      h.writeUInt32LE(e.directory ? ((0o40755 << 16) | 0x10) >>> 0 : (0o100644 << 16) >>> 0, 38);
      h.writeUInt32LE(need64 ? U32 : e.headerAt, 42);
      await write(Buffer.concat([h, e.name, extra]));
    }
    const cdSize = offset - cdStart;
    const big = central.length >= 0xffff || cdStart >= U32 || cdSize >= U32 || central.some(e => e.size >= U32 || e.headerAt >= U32);
    if (big) {
      const z64At = offset;
      const r = Buffer.alloc(56);
      r.writeUInt32LE(0x06064b50, 0); r.writeBigUInt64LE(44n, 4);
      r.writeUInt16LE((3 << 8) | 45, 12); r.writeUInt16LE(45, 14);
      r.writeUInt32LE(0, 16); r.writeUInt32LE(0, 20);
      r.writeBigUInt64LE(BigInt(central.length), 24); r.writeBigUInt64LE(BigInt(central.length), 32);
      r.writeBigUInt64LE(BigInt(cdSize), 40); r.writeBigUInt64LE(BigInt(cdStart), 48);
      const loc = Buffer.alloc(20);
      loc.writeUInt32LE(0x07064b50, 0); loc.writeUInt32LE(0, 4); loc.writeBigUInt64LE(BigInt(z64At), 8); loc.writeUInt32LE(1, 16);
      await write(Buffer.concat([r, loc]));
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(big ? 0xffff : central.length, 8); end.writeUInt16LE(big ? 0xffff : central.length, 10);
    end.writeUInt32LE(big ? U32 : cdSize, 12); end.writeUInt32LE(big ? U32 : cdStart, 16);
    await write(end);
    await out.sync();
  } finally { await out.close(); }
}

async function readAt(fd, position, length) {
  const buffer = Buffer.alloc(length);
  const {bytesRead} = await fd.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

// Returns the list of entry names after checking every CRC; throws if the
// archive is damaged.
export async function verifyZip(file, {signal} = {}) {
  const fd = await fs.open(file, 'r');
  try {
    const {size} = await fd.stat();
    const tail = await readAt(fd, Math.max(0, size - 65557), Math.min(size, 65557));
    const at = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (at < 0) throw new Error('ZIP end record missing.');
    let count = tail.readUInt16LE(at + 10), cdSize = tail.readUInt32LE(at + 12), cdStart = tail.readUInt32LE(at + 16);
    if (count === 0xffff || cdSize === U32 || cdStart === U32) {
      const loc = tail.subarray(at - 20, at);
      if (loc.readUInt32LE(0) !== 0x07064b50) throw new Error('ZIP64 locator missing.');
      const rec = await readAt(fd, Number(loc.readBigUInt64LE(8)), 56);
      if (rec.readUInt32LE(0) !== 0x06064b50) throw new Error('ZIP64 end record missing.');
      count = Number(rec.readBigUInt64LE(32)); cdSize = Number(rec.readBigUInt64LE(40)); cdStart = Number(rec.readBigUInt64LE(48));
    }
    const cd = await readAt(fd, cdStart, cdSize);
    const names = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      signal?.throwIfAborted();
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP directory damaged.');
      const method = cd.readUInt16LE(p + 10), crc = cd.readUInt32LE(p + 16);
      let csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28), extraLen = cd.readUInt16LE(p + 30), commentLen = cd.readUInt16LE(p + 32);
      let local = cd.readUInt32LE(p + 42);
      const name = cd.subarray(p + 46, p + 46 + nameLen).toString('utf8');
      const extra = cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
      for (let e = 0; e + 4 <= extra.length;) {
        const id = extra.readUInt16LE(e), len = extra.readUInt16LE(e + 2);
        if (id === 1) {
          let q = e + 4;
          if (usize === U32) { usize = Number(extra.readBigUInt64LE(q)); q += 8; }
          if (csize === U32) { csize = Number(extra.readBigUInt64LE(q)); q += 8; }
          if (local === U32) { local = Number(extra.readBigUInt64LE(q)); q += 8; }
        }
        e += 4 + len;
      }
      if (method !== 0 || csize !== usize) throw new Error('Unexpected ZIP compression.');
      const lh = await readAt(fd, local, 30);
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error('ZIP entry header damaged.');
      const dataAt = local + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
      if (dataAt + csize > cdStart) throw new Error('ZIP entry runs past the directory.');
      let c = 0;
      if (csize) for await (const chunk of createReadStream(null, {fd: fd.fd, start: dataAt, end: dataAt + csize - 1, autoClose: false, signal, highWaterMark: 4 * 1024 * 1024})) c = crc32(chunk, c);
      if ((c >>> 0) !== crc) throw new Error(`ZIP entry failed its CRC check: ${path.basename(name)}`);
      names.push(name);
      p += 46 + nameLen + extraLen + commentLen;
    }
    return names;
  } finally { await fd.close(); }
}
