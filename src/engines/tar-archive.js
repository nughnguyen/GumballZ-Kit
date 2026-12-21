import { gunzipSync } from 'fflate';
import { bytes, files, pick, text as textField } from './common.js';

const utf8 = new TextDecoder('utf-8', { fatal: false });
const ascii = new TextDecoder('latin1');

function readString(buf, start, length) {
  let end = start;
  const max = Math.min(buf.length, start + length);
  while (end < max && buf[end] !== 0) end++;
  return utf8.decode(buf.subarray(start, end));
}

function readOctal(buf, start, length) {
  // Handle GNU base-256 binary numeric extension if high bit set.
  if (buf[start] & 0x80) {
    let val = 0;
    for (let i = start + 1; i < start + length; i++) val = val * 256 + buf[i];
    return val;
  }
  const raw = ascii.decode(buf.subarray(start, start + length)).replace(/\0.*$/, '').trim();
  if (!raw) return 0;
  return Number.parseInt(raw, 8) || 0;
}

function parsePaxHeaders(buf) {
  const result = {};
  const str = utf8.decode(buf);
  let pos = 0;
  while (pos < str.length) {
    const sp = str.indexOf(' ', pos);
    if (sp === -1) break;
    const len = Number.parseInt(str.slice(pos, sp), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = str.slice(sp + 1, pos + len).replace(/\n$/, '');
    const eq = record.indexOf('=');
    if (eq !== -1) result[record.slice(0, eq)] = record.slice(eq + 1);
    pos += len;
  }
  return result;
}

function isZeroBlock(buf, offset) {
  for (let i = offset; i < offset + 512 && i < buf.length; i++) {
    if (buf[i] !== 0) return false;
  }
  return true;
}

export function isGzip(buf) {
  return buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

export function isLikelyTar(buf) {
  if (buf.length < 512) return false;
  const magic = ascii.decode(buf.subarray(257, 263));
  if (magic.startsWith('ustar')) return true;
  // Fallback: verify header checksum for pre-POSIX v7 tar.
  const stored = readOctal(buf, 148, 8);
  if (!stored) return false;
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : buf[i];
  return sum === stored;
}

export function parseTar(rawBytes) {
  const entries = [];
  let offset = 0;
  let nextLongName = null;
  let nextPax = null;
  let globalPax = {};

  while (offset + 512 <= rawBytes.length) {
    if (isZeroBlock(rawBytes, offset)) {
      offset += 512;
      if (offset + 512 <= rawBytes.length && isZeroBlock(rawBytes, offset)) break;
      continue;
    }

    const namePart = readString(rawBytes, offset, 100);
    const mode = readOctal(rawBytes, offset + 100, 8);
    let size = readOctal(rawBytes, offset + 124, 12);
    const mtime = readOctal(rawBytes, offset + 136, 12);
    const typeByte = rawBytes[offset + 156];
    const typeFlag = typeByte === 0 ? '0' : String.fromCharCode(typeByte);
    const prefix = readString(rawBytes, offset + 345, 155);

    const pax = { ...globalPax, ...(nextPax || {}) };
    if (pax.size) size = Number(pax.size) || size;

    const dataStart = offset + 512;
    const dataEnd = Math.min(rawBytes.length, dataStart + size);
    const data = rawBytes.subarray(dataStart, dataEnd);
    const blocks = Math.ceil(size / 512);
    offset = dataStart + blocks * 512;

    if (typeFlag === 'L') {
      nextLongName = utf8.decode(data).replace(/\0+$/, '');
      continue;
    }
    if (typeFlag === 'x') {
      nextPax = parsePaxHeaders(data);
      continue;
    }
    if (typeFlag === 'g') {
      globalPax = { ...globalPax, ...parsePaxHeaders(data) };
      continue;
    }

    const fullPath = pax.path || nextLongName || (prefix ? `${prefix}/${namePart}` : namePart);
    nextLongName = null;
    nextPax = null;

    if (!fullPath) continue;
    const isDir = typeFlag === '5' || fullPath.endsWith('/');
    entries.push({
      path: fullPath.replace(/^\.\//, ''),
      size,
      mode: mode.toString(8).padStart(4, '0'),
      mtime: mtime ? new Date(mtime * 1000).toISOString() : '',
      type: isDir ? 'directory' : typeFlag === '2' ? 'symlink' : 'file',
      data: isDir ? new Uint8Array(0) : data,
    });
  }
  return entries;
}

export function unpackTarOrGz(rawBytes, filename) {
  let working = rawBytes;
  let wasGzip = false;
  if (isGzip(working)) {
    wasGzip = true;
    working = gunzipSync(working);
  }
  if (isLikelyTar(working)) {
    return { kind: 'tar', wasGzip, entries: parseTar(working) };
  }
  if (wasGzip) {
    const outName = filename.replace(/\.gz$/i, '') || 'decompressed.bin';
    return {
      kind: 'gzip',
      wasGzip: true,
      entries: [{ path: outName, size: working.length, mode: '0644', mtime: '', type: 'file', data: working }],
    };
  }
  throw new Error('This file is not a valid TAR or GZIP archive.');
}

function safeFileName(path) {
  const base = path.split('/').filter(Boolean).pop() || 'file';
  return base.replace(/[\\/\u0000-\u001f]/g, '_');
}

export const tarBrowserTool = {
  fields: [
    files('files', 'Choose TAR, TAR.GZ, TGZ or GZ archive', '.tar,.tgz,.gz,.tar.gz,application/x-tar,application/gzip'),
    pick('action', 'Action', [
      'List contents',
      'Preview text file',
      'Extract matching files',
      'Convert archive to ZIP',
    ]),
    textField('filter', 'Path filter (substring, optional)', ''),
  ],
  async run({ files: inputFiles, action, filter }) {
    const file = inputFiles?.[0];
    if (!file) throw new Error('Choose a local TAR, TAR.GZ, TGZ or GZ archive.');
    const raw = new Uint8Array(await file.arrayBuffer());
    const unpacked = unpackTarOrGz(raw, file.name);
    const needle = (filter || '').trim().toLowerCase();
    const matched = unpacked.entries.filter((e) => !needle || e.path.toLowerCase().includes(needle));
    const fileEntries = matched.filter((e) => e.type === 'file');
    const totalSize = fileEntries.reduce((sum, e) => sum + e.size, 0);
    const kindLabel = unpacked.kind === 'gzip' ? 'GZIP' : unpacked.wasGzip ? 'TAR.GZ' : 'TAR';

    if (action === 'List contents') {
      const header = [
        `${file.name} (${kindLabel})`,
        `Entries: ${matched.length} (${fileEntries.length} files · ${bytes(totalSize)} uncompressed)`,
        '',
        ...matched.slice(0, 500).map(
          (e) => `${e.type === 'directory' ? 'd' : '-'} ${e.mode}  ${bytes(e.size).padStart(10)}  ${e.path}`,
        ),
        ...(matched.length > 500 ? [`... and ${matched.length - 500} more entries`] : []),
      ].join('\n');
      return header;
    }

    if (action === 'Preview text file') {
      const target = fileEntries[0];
      if (!target) throw new Error('No matching file found to preview.');
      const previewSlice = target.data.subarray(0, 128 * 1024);
      const content = utf8.decode(previewSlice);
      const note = target.data.length > previewSlice.length ? '\n\n[Preview truncated at 128 KiB]' : '';
      return `=== ${target.path} (${bytes(target.size)}) ===\n\n${content}${note}`;
    }

    if (action === 'Convert archive to ZIP') {
      if (!fileEntries.length) throw new Error('No matching files to pack into ZIP.');
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      for (const entry of fileEntries) {
        const cleanPath = entry.path.replace(/^\/+/, '').replace(/\.\.\//g, '');
        if (cleanPath) zip.file(cleanPath, entry.data);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      const stem = file.name.replace(/\.(tar\.gz|tgz|tar|gz)$/i, '') || 'archive';
      return [{
        name: `${stem}.zip`,
        blob: zipBlob,
        text: `Converted ${fileEntries.length} files (${bytes(totalSize)}) from ${kindLabel} to ZIP (${bytes(zipBlob.size)}).`,
      }];
    }

    // Extract matching files
    if (!fileEntries.length) throw new Error('No matching files found in the archive.');
    const limit = 25;
    const picked = fileEntries.slice(0, limit);
    const results = picked.map((entry) => ({
      name: safeFileName(entry.path),
      blob: new Blob([entry.data], { type: 'application/octet-stream' }),
      text: `${entry.path} · ${bytes(entry.size)}`,
    }));
    if (fileEntries.length > limit) {
      results[0].text += `\n(Showing first ${limit} of ${fileEntries.length} files. Narrow Path filter or choose "Convert archive to ZIP" to download all.)`;
    }
    return results;
  },
};
