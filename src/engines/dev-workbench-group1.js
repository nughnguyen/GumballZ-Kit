import { deflateSync, inflateSync, gzipSync, gunzipSync } from 'fflate';
import YAML from 'yaml';
import * as TOML from 'smol-toml';
import { area, text, pick, flag, files, pretty, utf, fromUtf, hex, b64, fromB64, bytes } from './common.js';

// ============================================================================
// 1. Multi-Encoding & Binary Recipe Workbench (CyberChef-style pipeline)
// ============================================================================
const BASE58_ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE62_ALPHA = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE32_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const NATO = {
  A: 'Alfa', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel',
  I: 'India', J: 'Juliett', K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar', P: 'Papa',
  Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey',
  X: 'X-ray', Y: 'Yankee', Z: 'Zulu', 0: 'Zero', 1: 'One', 2: 'Two', 3: 'Three', 4: 'Four',
  5: 'Five', 6: 'Six', 7: 'Seven', 8: 'Eight', 9: 'Nine',
};

function encodeBaseN(bytesArr, alpha) {
  if (!bytesArr.length) return '';
  const base = BigInt(alpha.length);
  let num = 0n;
  for (const b of bytesArr) num = (num << 8n) | BigInt(b);
  let out = '';
  while (num > 0n) {
    out = alpha[Number(num % base)] + out;
    num /= base;
  }
  for (const b of bytesArr) {
    if (b === 0) out = alpha[0] + out;
    else break;
  }
  return out || alpha[0];
}

function decodeBaseN(str, alpha) {
  const s = str.trim();
  if (!s) return new Uint8Array(0);
  const base = BigInt(alpha.length);
  let num = 0n;
  for (const ch of s) {
    const idx = alpha.indexOf(ch);
    if (idx === -1) throw new Error(`Invalid character "${ch}" for base-${alpha.length}.`);
    num = num * base + BigInt(idx);
  }
  const bytesList = [];
  while (num > 0n) {
    bytesList.push(Number(num & 0xffn));
    num >>= 8n;
  }
  bytesList.reverse();
  let leadingZeros = 0;
  for (const ch of s) {
    if (ch === alpha[0]) leadingZeros++;
    else break;
  }
  const out = new Uint8Array(leadingZeros + bytesList.length);
  out.set(bytesList, leadingZeros);
  return out;
}

function encodeBase32(bytesArr) {
  let bits = 0, value = 0, out = '';
  for (const b of bytesArr) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHA[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHA[(value << (5 - bits)) & 31];
  while (out.length % 8) out += '=';
  return out;
}

function decodeBase32(str) {
  const clean = str.toUpperCase().replace(/=+$/g, '').replace(/\s+/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHA.indexOf(ch);
    if (idx === -1) throw new Error(`Invalid Base32 char "${ch}".`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

function encodeAscii85(bytesArr) {
  let out = '';
  for (let i = 0; i < bytesArr.length; i += 4) {
    const rem = Math.min(4, bytesArr.length - i);
    let val = 0;
    for (let j = 0; j < 4; j++) val = (val * 256) + (j < rem ? bytesArr[i + j] : 0);
    if (rem === 4 && val === 0) { out += 'z'; continue; }
    const chars = new Array(5);
    for (let j = 4; j >= 0; j--) {
      chars[j] = String.fromCharCode((val % 85) + 33);
      val = Math.floor(val / 85);
    }
    out += chars.slice(0, rem + 1).join('');
  }
  return out;
}

function decodeAscii85(str) {
  const clean = str.trim().replace(/^<~|~>$/g, '').replace(/\s+/g, '');
  const out = [];
  let i = 0;
  while (i < clean.length) {
    if (clean[i] === 'z') { out.push(0, 0, 0, 0); i++; continue; }
    const chunk = clean.slice(i, i + 5);
    if (chunk.length === 1) throw new Error(`Invalid Ascii85: trailing single character "${chunk}".`);
    if (chunk.includes('z')) throw new Error('Invalid Ascii85: "z" is not valid inside a 5-character group.');
    i += chunk.length;
    const padded = chunk.padEnd(5, 'u');
    let val = 0;
    for (let j = 0; j < 5; j++) {
      const c = padded.charCodeAt(j) - 33;
      if (c < 0 || c > 84) throw new Error(`Invalid Ascii85 character "${padded[j]}".`);
      val = val * 85 + c;
    }
    if (val > 0xffffffff) throw new Error(`Invalid Ascii85 tuple "${chunk}": value exceeds 32-bit unsigned range.`);
    const take = chunk.length - 1;
    for (let j = 3; j >= 4 - take; j--) out.push((val >>> (j * 8)) & 0xff);
  }
  return new Uint8Array(out);
}

// RFC 3492 Punycode encode/decode for IDN hostnames
function punycodeEncodeLabel(input) {
  const cp = [...input].map((c) => c.codePointAt(0));
  if (cp.every((c) => c < 128)) return input;
  let out = cp.filter((c) => c < 128).map((c) => String.fromCharCode(c)).join('');
  let h = out.length, b = h;
  if (b > 0) out += '-';
  let n = 128, delta = 0, bias = 72;
  const adapt = (d, numPoints, first) => {
    d = first ? Math.floor(d / 700) : d >> 1;
    d += Math.floor(d / numPoints);
    let k = 0;
    while (d > 455) { d = Math.floor(d / 35); k += 36; }
    return k + Math.floor((36 * d) / (d + 38));
  };
  const digit = (d) => String.fromCharCode(d < 26 ? d + 97 : d + 22);
  while (h < cp.length) {
    const m = Math.min(...cp.filter((c) => c >= n));
    delta += (m - n) * (h + 1);
    n = m;
    for (const c of cp) {
      if (c < n) delta++;
      else if (c === n) {
        let q = delta;
        for (let k = 36; ; k += 36) {
          const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
          if (q < t) break;
          out += digit(t + ((q - t) % (36 - t)));
          q = Math.floor((q - t) / (36 - t));
        }
        out += digit(q);
        bias = adapt(delta, h + 1, h === b);
        delta = 0;
        h++;
      }
    }
    delta++;
    n++;
  }
  return 'xn--' + out;
}

function punycodeDecodeLabel(label) {
  if (!label.toLowerCase().startsWith('xn--')) return label;
  const input = label.slice(4);
  const sep = input.lastIndexOf('-');
  const out = sep > 0 ? [...input.slice(0, sep)].map((c) => c.codePointAt(0)) : [];
  let i = 0, n = 128, bias = 72;
  const adapt = (d, numPoints, first) => {
    d = first ? Math.floor(d / 700) : d >> 1;
    d += Math.floor(d / numPoints);
    let k = 0;
    while (d > 455) { d = Math.floor(d / 35); k += 36; }
    return k + Math.floor((36 * d) / (d + 38));
  };
  let idx = sep > 0 ? sep + 1 : 0;
  while (idx < input.length) {
    const oldi = i;
    let w = 1;
    for (let k = 36; ; k += 36) {
      const code = input.charCodeAt(idx++);
      const d = code >= 97 && code <= 122 ? code - 97 : code >= 65 && code <= 90 ? code - 65 : code - 22;
      i += d * w;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (d < t) break;
      w *= 36 - t;
    }
    bias = adapt(i - oldi, out.length + 1, oldi === 0);
    n += Math.floor(i / (out.length + 1));
    i %= out.length + 1;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

// Compact MessagePack encode/decode
function msgpackEncode(val) {
  const chunks = [];
  const push = (...b) => chunks.push(...b);
  const enc = (v) => {
    if (v === null || v === undefined) { push(0xc0); return; }
    if (typeof v === 'boolean') { push(v ? 0xc3 : 0xc2); return; }
    if (typeof v === 'number') {
      if (Number.isInteger(v) && v >= 0 && v < 128) { push(v); return; }
      if (Number.isInteger(v) && v < 0 && v >= -32) { push(v & 0xff); return; }
      if (Number.isInteger(v) && v >= 0 && v <= 0xffffffff) {
        if (v <= 0xff) push(0xcc, v);
        else if (v <= 0xffff) push(0xcd, v >> 8, v & 0xff);
        else push(0xce, (v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
        return;
      }
      const buf = new ArrayBuffer(9);
      const dv = new DataView(buf);
      dv.setUint8(0, 0xcb);
      dv.setFloat64(1, v, false);
      push(...new Uint8Array(buf));
      return;
    }
    if (typeof v === 'string') {
      const b = utf(v);
      if (b.length < 32) push(0xa0 | b.length);
      else if (b.length < 256) push(0xd9, b.length);
      else push(0xda, b.length >> 8, b.length & 0xff);
      push(...b);
      return;
    }
    if (Array.isArray(v)) {
      if (v.length < 16) push(0x90 | v.length);
      else push(0xdc, v.length >> 8, v.length & 0xff);
      v.forEach(enc);
      return;
    }
    const entries = Object.entries(v);
    if (entries.length < 16) push(0x80 | entries.length);
    else push(0xde, entries.length >> 8, entries.length & 0xff);
    for (const [k, vv] of entries) { enc(k); enc(vv); }
  };
  enc(val);
  return new Uint8Array(chunks);
}

function msgpackDecode(bytesArr) {
  if (!bytesArr.length) throw new Error('Empty MessagePack input.');
  const dv = new DataView(bytesArr.buffer, bytesArr.byteOffset, bytesArr.byteLength);
  let i = 0;
  const ensure = (n) => {
    if (i + n > bytesArr.length) throw new Error(`Truncated MessagePack data: needed ${n} bytes at offset ${i}, only ${bytesArr.length - i} available.`);
  };
  const readStr = (n) => {
    ensure(n);
    const s = fromUtf(bytesArr.slice(i, i + n));
    i += n;
    return s;
  };
  const dec = () => {
    ensure(1);
    const b = bytesArr[i++];
    if (b < 0x80) return b;
    if (b >= 0xe0) return b - 256;
    if ((b & 0xf0) === 0x80) { const n = b & 0x0f; const o = {}; for (let k = 0; k < n; k++) o[dec()] = dec(); return o; }
    if ((b & 0xf0) === 0x90) { const n = b & 0x0f; const a = []; for (let k = 0; k < n; k++) a.push(dec()); return a; }
    if ((b & 0xe0) === 0xa0) return readStr(b & 0x1f);
    if (b === 0xc0) return null;
    if (b === 0xc2) return false;
    if (b === 0xc3) return true;
    if (b === 0xca) { ensure(4); const v = dv.getFloat32(i, false); i += 4; return v; }
    if (b === 0xcb) { ensure(8); const v = dv.getFloat64(i, false); i += 8; return v; }
    if (b === 0xcc) { ensure(1); return bytesArr[i++]; }
    if (b === 0xcd) { ensure(2); const v = dv.getUint16(i, false); i += 2; return v; }
    if (b === 0xce) { ensure(4); const v = dv.getUint32(i, false); i += 4; return v; }
    if (b === 0xd0) { ensure(1); return dv.getInt8(i++); }
    if (b === 0xd1) { ensure(2); const v = dv.getInt16(i, false); i += 2; return v; }
    if (b === 0xd2) { ensure(4); const v = dv.getInt32(i, false); i += 4; return v; }
    if (b === 0xd9) { ensure(1); return readStr(bytesArr[i++]); }
    if (b === 0xda) { ensure(2); const n = dv.getUint16(i, false); i += 2; return readStr(n); }
    if (b === 0xdc) { ensure(2); const n = dv.getUint16(i, false); i += 2; const a = []; for (let k = 0; k < n; k++) a.push(dec()); return a; }
    if (b === 0xde) { ensure(2); const n = dv.getUint16(i, false); i += 2; const o = {}; for (let k = 0; k < n; k++) o[dec()] = dec(); return o; }
    throw new Error(`Unsupported MessagePack byte 0x${b.toString(16)}`);
  };
  const value = dec();
  if (i !== bytesArr.length) throw new Error(`Trailing MessagePack bytes (${bytesArr.length - i} unread byte(s)).`);
  return value;
}

// Compact CBOR encode/decode
function cborEncode(val) {
  const out = [];
  const writeTypeLen = (major, len) => {
    const m = major << 5;
    if (len < 24) out.push(m | len);
    else if (len < 256) out.push(m | 24, len);
    else if (len < 65536) out.push(m | 25, len >> 8, len & 0xff);
    else out.push(m | 26, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff);
  };
  const enc = (v) => {
    if (v === null || v === undefined) { out.push(0xf6); return; }
    if (v === false) { out.push(0xf4); return; }
    if (v === true) { out.push(0xf5); return; }
    if (typeof v === 'number') {
      if (Number.isInteger(v) && v >= 0 && v <= 0xffffffff) { writeTypeLen(0, v); return; }
      if (Number.isInteger(v) && v < 0 && v >= -0xffffffff) { writeTypeLen(1, -1 - v); return; }
      const buf = new ArrayBuffer(9);
      const dv = new DataView(buf);
      dv.setUint8(0, 0xfb);
      dv.setFloat64(1, v, false);
      out.push(...new Uint8Array(buf));
      return;
    }
    if (typeof v === 'string') { const b = utf(v); writeTypeLen(3, b.length); out.push(...b); return; }
    if (Array.isArray(v)) { writeTypeLen(4, v.length); v.forEach(enc); return; }
    const entries = Object.entries(v);
    writeTypeLen(5, entries.length);
    for (const [k, vv] of entries) { enc(k); enc(vv); }
  };
  enc(val);
  return new Uint8Array(out);
}

function cborDecode(bytesArr) {
  if (!bytesArr.length) throw new Error('Empty CBOR input.');
  const dv = new DataView(bytesArr.buffer, bytesArr.byteOffset, bytesArr.byteLength);
  let i = 0;
  const ensure = (n) => {
    if (i + n > bytesArr.length) throw new Error(`Truncated CBOR data: needed ${n} bytes at offset ${i}, only ${bytesArr.length - i} available.`);
  };
  const readLen = (add) => {
    if (add < 24) return add;
    if (add === 24) { ensure(1); return bytesArr[i++]; }
    if (add === 25) { ensure(2); const v = dv.getUint16(i, false); i += 2; return v; }
    if (add === 26) { ensure(4); const v = dv.getUint32(i, false); i += 4; return v; }
    throw new Error(`Unsupported CBOR additional info ${add}`);
  };
  const dec = () => {
    ensure(1);
    const hdr = bytesArr[i++];
    const major = hdr >> 5, add = hdr & 31;
    if (major === 0) return readLen(add);
    if (major === 1) return -1 - readLen(add);
    if (major === 2) { const n = readLen(add); ensure(n); const b = bytesArr.slice(i, i + n); i += n; return hex(b); }
    if (major === 3) { const n = readLen(add); ensure(n); const s = fromUtf(bytesArr.slice(i, i + n)); i += n; return s; }
    if (major === 4) { const n = readLen(add); const a = []; for (let k = 0; k < n; k++) a.push(dec()); return a; }
    if (major === 5) { const n = readLen(add); const o = {}; for (let k = 0; k < n; k++) o[dec()] = dec(); return o; }
    if (major === 7) {
      if (add === 20) return false;
      if (add === 21) return true;
      if (add === 22 || add === 23) return null;
      if (add === 26) { ensure(4); const v = dv.getFloat32(i, false); i += 4; return v; }
      if (add === 27) { ensure(8); const v = dv.getFloat64(i, false); i += 8; return v; }
    }
    throw new Error(`Unsupported CBOR byte 0x${hdr.toString(16)}`);
  };
  const value = dec();
  if (i !== bytesArr.length) throw new Error(`Trailing CBOR bytes (${bytesArr.length - i} unread byte(s)).`);
  return value;
}

// Schema-less Protobuf wire-format decoder
function decodeProtobufWire(bytesArr) {
  let i = 0;
  const fields = [];
  const readVarint = () => {
    let res = 0n, shift = 0n;
    while (i < bytesArr.length) {
      const b = bytesArr[i++];
      res |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return res;
      shift += 7n;
      if (shift > 63n) throw new Error('Protobuf varint exceeds 64 bits.');
    }
    throw new Error('Truncated Protobuf varint.');
  };
  while (i < bytesArr.length) {
    const tagBig = readVarint();
    const fieldNumber = Number(tagBig >> 3n);
    const wireType = Number(tagBig & 7n);
    if (!Number.isSafeInteger(fieldNumber) || fieldNumber <= 0) {
      throw new Error(`Invalid Protobuf field number ${fieldNumber} at byte ${i}.`);
    }
    if (wireType === 0) {
      fields.push({ field: fieldNumber, wireType: 'varint', value: readVarint().toString() });
    } else if (wireType === 1) {
      if (i + 8 > bytesArr.length) throw new Error(`Truncated Protobuf fixed64 field ${fieldNumber}.`);
      const slice = bytesArr.slice(i, i + 8); i += 8;
      fields.push({ field: fieldNumber, wireType: 'fixed64', hex: hex(slice) });
    } else if (wireType === 2) {
      const lenBig = readVarint();
      const len = Number(lenBig);
      if (!Number.isSafeInteger(len) || len < 0 || i + len > bytesArr.length) {
        throw new Error(`Truncated Protobuf length-delimited field ${fieldNumber}: declared ${lenBig} bytes, only ${bytesArr.length - i} available.`);
      }
      const slice = bytesArr.slice(i, i + len); i += len;
      let textCandidate = null;
      try { textCandidate = new TextDecoder('utf-8', { fatal: true }).decode(slice); } catch {}
      const printable = textCandidate !== null && /^[\x20-\x7e\r\n\t]+$/.test(textCandidate);
      fields.push({ field: fieldNumber, wireType: 'length-delimited', length: len, ...(printable ? { utf8: textCandidate } : { hex: hex(slice) }) });
    } else if (wireType === 5) {
      if (i + 4 > bytesArr.length) throw new Error(`Truncated Protobuf fixed32 field ${fieldNumber}.`);
      const slice = bytesArr.slice(i, i + 4); i += 4;
      fields.push({ field: fieldNumber, wireType: 'fixed32', hex: hex(slice) });
    } else {
      throw new Error(`Unsupported Protobuf wire type ${wireType} at byte ${i}.`);
    }
  }
  return fields;
}

function hexToBytes(str) {
  const clean = str.trim().replace(/^0x/i, '').replace(/[\s:_-]+/g, '');
  if (/[^0-9a-fA-F]/.test(clean)) throw new Error('Hex input contains invalid non-hex characters.');
  if (clean.length % 2 !== 0) throw new Error('Hex input must have an even number of hex digits.');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toHexdump(bytesArr) {
  const lines = [];
  for (let i = 0; i < bytesArr.length; i += 16) {
    const slice = bytesArr.slice(i, i + 16);
    const hexPart = [...slice].map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47, ' ');
    const asciiPart = [...slice].map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${i.toString(16).padStart(8, '0')}  ${hexPart}  |${asciiPart}|`);
  }
  return lines.join('\n');
}

function runSingleOp(opRaw, data, paramKey) {
  const op = opRaw.trim().toLowerCase();
  const str = () => fromUtf(data);
  if (op === 'to base64') return utf(b64(data));
  if (op === 'from base64') return fromB64(str().replace(/\s+/g, '').replaceAll('-', '+').replaceAll('_', '/'));
  if (op === 'to base32') return utf(encodeBase32(data));
  if (op === 'from base32') return decodeBase32(str());
  if (op === 'to base58') return utf(encodeBaseN(data, BASE58_ALPHA));
  if (op === 'from base58') return decodeBaseN(str(), BASE58_ALPHA);
  if (op === 'to base62') return utf(encodeBaseN(data, BASE62_ALPHA));
  if (op === 'from base62') return decodeBaseN(str(), BASE62_ALPHA);
  if (op === 'to base85' || op === 'to ascii85') return utf(encodeAscii85(data));
  if (op === 'from base85' || op === 'from ascii85') return decodeAscii85(str());
  if (op === 'to hex') return utf(hex(data));
  if (op === 'from hex') return hexToBytes(str());
  if (op === 'to hexdump') return utf(toHexdump(data));
  if (op === 'to binary') return utf([...data].map((b) => b.toString(2).padStart(8, '0')).join(' '));
  if (op === 'from binary') {
    const bits = str().replace(/[^01]/g, '');
    const out = [];
    for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).padEnd(8, '0'), 2));
    return new Uint8Array(out);
  }
  if (op === 'url encode') return utf(encodeURIComponent(str()));
  if (op === 'url decode') return utf(decodeURIComponent(str()));
  if (op === 'to punycode') return utf(str().split('.').map(punycodeEncodeLabel).join('.'));
  if (op === 'from punycode') return utf(str().split('.').map(punycodeDecodeLabel).join('.'));
  if (op === 'to quoted-printable') {
    return utf([...data].map((b) => (b >= 33 && b <= 126 && b !== 61 ? String.fromCharCode(b) : '=' + b.toString(16).toUpperCase().padStart(2, '0'))).join(''));
  }
  if (op === 'from quoted-printable') {
    const s = str().replace(/=\r?\n/g, '');
    const out = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '=' && /^[0-9a-fA-F]{2}/.test(s.slice(i + 1, i + 3))) {
        out.push(parseInt(s.slice(i + 1, i + 3), 16));
        i += 2;
      } else out.push(s.charCodeAt(i));
    }
    return new Uint8Array(out);
  }
  if (op === 'rot13') return utf(str().replace(/[a-zA-Z]/g, (c) => String.fromCharCode((c <= 'Z' ? 90 : 122) >= (c = c.charCodeAt(0) + 13) ? c : c - 26)));
  if (op === 'rot47') return utf(str().replace(/[!-~]/g, (c) => String.fromCharCode(33 + ((c.charCodeAt(0) - 33 + 47) % 94))));
  if (op === 'atbash') return utf(str().replace(/[a-zA-Z]/g, (c) => String.fromCharCode((c <= 'Z' ? 155 : 219) - c.charCodeAt(0))));
  if (op === 'xor') {
    const keyBytes = utf(paramKey || '\x42');
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data[i] ^ keyBytes[i % keyBytes.length];
    return out;
  }
  if (op === 'to nato') return utf([...str().toUpperCase()].map((c) => NATO[c] || c).join(' '));
  if (op === 'defang') return utf(str().replaceAll('http://', 'hxxp://').replaceAll('https://', 'hxxps://').replace(/\./g, '[.]'));
  if (op === 'fang') return utf(str().replaceAll('hxxp://', 'http://').replaceAll('hxxps://', 'https://').replaceAll('[.]', '.'));
  if (op === 'gzip') return gzipSync(data);
  if (op === 'gunzip') return gunzipSync(data);
  if (op === 'deflate') return deflateSync(data);
  if (op === 'inflate') return inflateSync(data);
  if (op === 'json to msgpack') return msgpackEncode(JSON.parse(str()));
  if (op === 'msgpack to json') return utf(pretty(msgpackDecode(data)));
  if (op === 'json to cbor') return cborEncode(JSON.parse(str()));
  if (op === 'cbor to json') return utf(pretty(cborDecode(data)));
  if (op === 'protobuf decode') return utf(pretty(decodeProtobufWire(data)));
  if (op === 'magic') {
    let cur = data;
    const steps = [];
    const maxRounds = 6;
    const tryNextLayer = (buf) => {
      if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
        return { next: gunzipSync(buf), step: 'Gunzip' };
      }
      let s;
      try { s = new TextDecoder('utf-8', { fatal: true }).decode(buf).trim(); } catch { return null; }
      if (/^[0-9a-fA-F\s]+$/.test(s) && s.replace(/\s+/g, '').length >= 8 && s.replace(/\s+/g, '').length % 2 === 0) {
        return { next: hexToBytes(s), step: 'From Hex' };
      }
      if (/%[0-9a-fA-F]{2}/.test(s)) {
        try {
          const dec = decodeURIComponent(s);
          if (dec !== s) return { next: utf(dec), step: 'URL Decode' };
        } catch {}
      }
      if (/^[A-Za-z0-9+/=\-_]{8,}$/.test(s) && s.length % 4 === 0) {
        try {
          const dec = fromB64(s.replaceAll('-', '+').replaceAll('_', '/'));
          let asTxt = null;
          try { asTxt = new TextDecoder('utf-8', { fatal: true }).decode(dec); } catch {}
          if ((dec[0] === 0x1f && dec[1] === 0x8b) || (asTxt !== null && /^[\x09\x0a\x0d\x20-\x7e]+$/.test(asTxt))) {
            return { next: dec, step: 'From Base64' };
          }
        } catch {}
      }
      return null;
    };
    for (let round = 0; round < maxRounds; round++) {
      const res = tryNextLayer(cur);
      if (!res) break;
      cur = res.next;
      steps.push(res.step);
    }
    const moreLayersDetected = steps.length === maxRounds && Boolean(tryNextLayer(cur));
    let decodedText = null;
    try {
      const candidate = new TextDecoder('utf-8', { fatal: true }).decode(cur);
      if (/^[\x09\x0a\x0d\x20-\x7e\u00a0-\uffff]*$/.test(candidate)) decodedText = candidate;
    } catch {}
    return utf(pretty({
      detectedSteps: steps.length ? steps : ['No nested encoding detected'],
      ...(moreLayersDetected ? { depthLimitReached: true, warning: `Stopped after ${maxRounds} nested layers; additional encoded data remains.` } : {}),
      ...(decodedText !== null ? { output: decodedText } : { outputFormat: 'binary-hex', byteLength: cur.length, outputHex: hex(cur) }),
    }));
  }
  throw new Error(`Unknown recipe operation "${opRaw}". Available: To/From Base64, Base32, Base58, Base62, Base85, Hex, Binary, To Hexdump, URL Encode/Decode, To/From Punycode, To/From Quoted-Printable, ROT13, ROT47, Atbash, XOR, To NATO, Defang, Fang, Gzip, Gunzip, Deflate, Inflate, JSON to MsgPack, MsgPack to JSON, JSON to CBOR, CBOR to JSON, Protobuf Decode, Magic.`);
}

const encodingRecipeWorkbench = {
  fields: [
    area('input', 'Input text (or Hex/Base64 bytes)', 'Hello, GumballZ!'),
    text('recipe', 'Chained operations (separated by ->)', 'Gzip -> To Base64'),
    text('key', 'Optional key (used by XOR)', 'secret'),
  ],
  run({ input, recipe, key }) {
    const ops = (recipe || 'Magic').split(/\s*->\s*|\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!ops.length) throw new Error('Specify at least one operation (e.g. "To Base58" or "Gzip -> To Base64" or "Magic").');
    let cur = utf(input ?? '');
    for (const op of ops) cur = runSingleOp(op, cur, key);
    let asText = null;
    try {
      const candidate = new TextDecoder('utf-8', { fatal: true }).decode(cur);
      if (/^[\x09\x0a\x0d\x20-\x7e\u00a0-\uffff]*$/.test(candidate)) asText = candidate;
    } catch {}
    return asText !== null ? asText : `[Binary ${cur.length} bytes — Hex]\n${hex(cur)}`;
  },
};

// ============================================================================
// 2. Docker Run <-> Docker Compose Converter
// ============================================================================
function splitShellArgs(cmd) {
  const cleaned = cmd.replace(/\\\r?\n/g, ' ').trim();
  const tokens = [];
  let cur = '', quote = null, hasToken = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"' && i + 1 < cleaned.length) cur += cleaned[++i];
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
    } else if (/\s/.test(ch)) {
      if (hasToken) { tokens.push(cur); cur = ''; hasToken = false; }
    } else if (ch === '\\' && i + 1 < cleaned.length) {
      cur += cleaned[++i];
      hasToken = true;
    } else {
      cur += ch;
      hasToken = true;
    }
  }
  if (hasToken) tokens.push(cur);
  return tokens;
}

function shellQuoteArg(arg) {
  const s = String(arg);
  if (s === '') return '""';
  return /^[-a-zA-Z0-9_./:@%+]+$/.test(s) ? s : JSON.stringify(s);
}

function serializeComposePort(p) {
  if (typeof p === 'string' || typeof p === 'number') return String(p);
  if (p && typeof p === 'object' && !Array.isArray(p) && p.target != null) {
    const hostPrefix = p.host_ip ? `${p.host_ip}:` : '';
    const pubPrefix = p.published != null ? `${p.published}:` : '';
    const protoSuffix = p.protocol && p.protocol !== 'tcp' ? `/${p.protocol}` : '';
    return `${hostPrefix}${pubPrefix}${p.target}${protoSuffix}`;
  }
  throw new Error(`Unsupported Compose port entry: ${JSON.stringify(p)}`);
}

function serializeComposeVolume(v) {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && !Array.isArray(v) && v.target) {
    if (v.type && v.type !== 'bind' && v.type !== 'volume') {
      throw new Error(`Unsupported Compose volume type "${v.type}" for docker run -v.`);
    }
    const src = v.source ? `${v.source}:` : '';
    const opts = v.read_only ? ':ro' : '';
    return `${src}${v.target}${opts}`;
  }
  throw new Error(`Unsupported Compose volume entry: ${JSON.stringify(v)}`);
}

const dockerRunToCompose = {
  fields: [
    pick('direction', 'Direction', ['docker run -> compose.yaml', 'compose.yaml -> docker run']),
    area('input', 'docker run command or compose.yaml', 'docker run -d --name api -p 8080:80 -e NODE_ENV=production -v app_data:/data --restart unless-stopped nginx:alpine'),
  ],
  run({ direction, input }) {
    if (!input?.trim()) throw new Error('Paste a docker run command or compose.yaml file.');
    if (direction === 'compose.yaml -> docker run') {
      const doc = YAML.parse(input);
      if (!doc?.services || typeof doc.services !== 'object') throw new Error('Expected a YAML object with a "services" key.');
      const cmds = [];
      for (const [name, svc] of Object.entries(doc.services)) {
        const parts = ['docker run -d', `--name ${shellQuoteArg(svc.container_name || name)}`];
        if (svc.restart) parts.push(`--restart ${shellQuoteArg(svc.restart)}`);
        for (const p of svc.ports || []) parts.push(`-p ${shellQuoteArg(serializeComposePort(p))}`);
        for (const v of svc.volumes || []) parts.push(`-v ${shellQuoteArg(serializeComposeVolume(v))}`);
        if (Array.isArray(svc.environment)) {
          for (const e of svc.environment) parts.push(`-e ${shellQuoteArg(e)}`);
        } else if (svc.environment && typeof svc.environment === 'object') {
          for (const [k, v] of Object.entries(svc.environment)) {
            if (v === null || v === undefined) parts.push(`-e ${shellQuoteArg(k)}`);
            else parts.push(`-e ${k}=${shellQuoteArg(v)}`);
          }
        }
        if (svc.working_dir) parts.push(`-w ${shellQuoteArg(svc.working_dir)}`);
        if (svc.user) parts.push(`-u ${shellQuoteArg(svc.user)}`);
        if (svc.privileged) parts.push('--privileged');
        parts.push(shellQuoteArg(svc.image || 'IMAGE_REQUIRED'));
        if (svc.command) {
          parts.push(Array.isArray(svc.command) ? svc.command.map(shellQuoteArg).join(' ') : String(svc.command));
        }
        cmds.push(parts.join(' \\\n  '));
      }
      return cmds.join('\n\n');
    }

    const tokens = splitShellArgs(input);
    let idx = 0;
    if (tokens[idx] === 'sudo') idx++;
    if (tokens[idx] === 'docker') idx++;
    if (tokens[idx] === 'container') idx++;
    if (tokens[idx] === 'run') idx++;

    const svc = {};
    const namedVolumes = {};
    const namedNetworks = {};
    let serviceName = 'app';
    let image = '';
    const cmdArgs = [];
    const pushArr = (k, val) => { (svc[k] ||= []).push(val); };

    while (idx < tokens.length) {
      const t = tokens[idx++];
      if (image) { cmdArgs.push(t); continue; }
      if (!t.startsWith('-')) { image = t; continue; }
      const eq = t.indexOf('=');
      const flagName = eq > -1 ? t.slice(0, eq) : t;
      const nextVal = () => (eq > -1 ? t.slice(eq + 1) : tokens[idx++] || '');

      if (flagName === '-d' || flagName === '--detach' || flagName === '--rm') continue;
      if (flagName === '-i' || flagName === '--interactive') { svc.stdin_open = true; continue; }
      if (flagName === '-t' || flagName === '--tty') { svc.tty = true; continue; }
      if (flagName === '-it' || flagName === '-ti') { svc.stdin_open = true; svc.tty = true; continue; }
      if (flagName === '--privileged') { svc.privileged = true; continue; }
      if (flagName === '--name') { serviceName = nextVal(); svc.container_name = serviceName; continue; }
      if (flagName === '-p' || flagName === '--publish') { pushArr('ports', nextVal()); continue; }
      if (flagName === '-v' || flagName === '--volume') {
        const v = nextVal();
        pushArr('volumes', v);
        const src = v.split(':')[0];
        if (src && !src.startsWith('/') && !src.startsWith('.') && !src.startsWith('~')) namedVolumes[src] = null;
        continue;
      }
      if (flagName === '-e' || flagName === '--env') { pushArr('environment', nextVal()); continue; }
      if (flagName === '--env-file') { pushArr('env_file', nextVal()); continue; }
      if (flagName === '--restart') { svc.restart = nextVal(); continue; }
      if (flagName === '-w' || flagName === '--workdir') { svc.working_dir = nextVal(); continue; }
      if (flagName === '-u' || flagName === '--user') { svc.user = nextVal(); continue; }
      if (flagName === '-l' || flagName === '--label') { pushArr('labels', nextVal()); continue; }
      if (flagName === '--network' || flagName === '--net') {
        const net = nextVal();
        if (net === 'host' || net === 'none') svc.network_mode = net;
        else { pushArr('networks', net); namedNetworks[net] = { external: true }; }
        continue;
      }
      if (flagName === '--cap-add') { pushArr('cap_add', nextVal()); continue; }
      if (flagName === '--device') { pushArr('devices', nextVal()); continue; }
      if (flagName === '--entrypoint') { svc.entrypoint = nextVal(); continue; }
      if (flagName === '-m' || flagName === '--memory') { svc.mem_limit = nextVal(); continue; }
      if (flagName === '--cpus') { svc.cpus = Number(nextVal()); continue; }
    }
    if (!image) throw new Error('Could not find a container image name in the docker run command.');
    const commandValue = cmdArgs.length
      ? (cmdArgs.some((a) => a === '' || /[\s"'\\]/.test(a)) ? cmdArgs : cmdArgs.join(' '))
      : undefined;
    const ordered = { image, ...svc, ...(commandValue !== undefined ? { command: commandValue } : {}) };
    const compose = {
      services: { [serviceName]: ordered },
      ...(Object.keys(namedVolumes).length ? { volumes: namedVolumes } : {}),
      ...(Object.keys(namedNetworks).length ? { networks: namedNetworks } : {}),
    };
    return YAML.stringify(compose);
  },
};

// ============================================================================
// 3. jq & JMESPath Local JSON Query Playground
// ============================================================================
function splitTopLevel(expr, delim) {
  const parts = [];
  let cur = '', depth = 0, quote = null;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < expr.length) cur += expr[++i];
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      cur += ch;
    } else if ('([{'.includes(ch)) { depth++; cur += ch; }
    else if (')]}'.includes(ch)) { depth--; cur += ch; }
    else if (depth === 0 && expr.startsWith(delim, i)) {
      parts.push(cur.trim());
      cur = '';
      i += delim.length - 1;
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function evalJqExpr(expr, data) {
  const stages = splitTopLevel(expr.trim(), '|');
  let cur = data;
  for (const stage of stages) {
    cur = evalJqStage(stage, cur);
  }
  return cur;
}

function evalJqPredicate(pred, item) {
  for (const op of ['==', '!=', '>=', '<=', '>', '<']) {
    const parts = splitTopLevel(pred, op);
    if (parts.length === 2) {
      const l = evalJqExpr(parts[0], item);
      const r = evalJqExpr(parts[1], item);
      if (op === '==') return JSON.stringify(l) === JSON.stringify(r);
      if (op === '!=') return JSON.stringify(l) !== JSON.stringify(r);
      if (op === '>=') return l >= r;
      if (op === '<=') return l <= r;
      if (op === '>') return l > r;
      if (op === '<') return l < r;
    }
  }
  return Boolean(evalJqExpr(pred, item));
}

function evalJqStage(stage, val) {
  const s = stage.trim();
  if (!s || s === '.') return val;
  if (s === 'keys') return Array.isArray(val) ? val.map((_, i) => i) : Object.keys(val || {}).sort();
  if (s === 'values') return Array.isArray(val) ? val : Object.values(val || {});
  if (s === 'length') return Array.isArray(val) || typeof val === 'string' ? val.length : val && typeof val === 'object' ? Object.keys(val).length : 0;
  if (s === 'type') return val === null ? 'null' : Array.isArray(val) ? 'array' : typeof val;
  if (s === 'reverse') return Array.isArray(val) ? [...val].reverse() : typeof val === 'string' ? [...val].reverse().join('') : val;
  if (s === 'sort') return Array.isArray(val) ? [...val].sort((a, b) => (a > b ? 1 : a < b ? -1 : 0)) : val;
  if (s === 'unique') return Array.isArray(val) ? [...new Map(val.map((x) => [JSON.stringify(x), x])).values()] : val;
  if (s === 'flatten') return Array.isArray(val) ? val.flat(Infinity) : val;
  if (s === 'add') return Array.isArray(val) ? (val.length ? val.reduce((a, b) => a + b) : null) : val;
  if (s === 'min') return Array.isArray(val) ? (val.length ? val.reduce((a, b) => (b < a ? b : a)) : null) : val;
  if (s === 'max') return Array.isArray(val) ? (val.length ? val.reduce((a, b) => (b > a ? b : a)) : null) : val;
  if (s === 'to_entries') return Object.entries(val || {}).map(([key, value]) => ({ key, value }));
  if (s === 'from_entries') return Object.fromEntries((val || []).map((e) => [e.key ?? e.name, e.value]));
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);

  const fnMatch = /^([a-z_]+)\(([\s\S]+)\)$/.exec(s);
  if (fnMatch) {
    const [, fn, arg] = fnMatch;
    if (fn === 'map') return (Array.isArray(val) ? val : []).map((x) => evalJqExpr(arg, x)).filter((x) => x !== undefined);
    if (fn === 'select') return evalJqPredicate(arg, val) ? val : undefined;
    if (fn === 'sort_by') return [...(Array.isArray(val) ? val : [])].sort((a, b) => {
      const ka = evalJqExpr(arg, a), kb = evalJqExpr(arg, b);
      return ka > kb ? 1 : ka < kb ? -1 : 0;
    });
    if (fn === 'group_by') {
      const groups = new Map();
      for (const item of (Array.isArray(val) ? val : [])) {
        const k = JSON.stringify(evalJqExpr(arg, item));
        (groups.get(k) || groups.set(k, []).get(k)).push(item);
      }
      return [...groups.values()];
    }
    if (fn === 'has') {
      const key = evalJqExpr(arg, val);
      return Boolean(val && typeof val === 'object' && Object.hasOwn(val, key));
    }
    if (fn === 'contains') {
      const needle = evalJqExpr(arg, val);
      return typeof val === 'string' ? val.includes(String(needle)) : Array.isArray(val) ? val.includes(needle) : false;
    }
  }

  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ',').map((p) => evalJqExpr(p, val));
  }
  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    const out = {};
    for (const entry of splitTopLevel(inner, ',')) {
      const col = entry.indexOf(':');
      if (col > -1) {
        const k = entry.slice(0, col).trim().replace(/^["']|["']$/g, '');
        out[k] = evalJqExpr(entry.slice(col + 1), val);
      } else {
        const k = entry.trim().replace(/^\./, '');
        out[k] = val?.[k];
      }
    }
    return out;
  }

  // Path expression starting with .
  if (s.startsWith('.')) {
    const steps = [];
    const re = /\.([a-zA-Z0-9_-]+)|\[(\d*:\d*|\d+|"[^"]*"|'[^']*'|)\]/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      if (m[1] !== undefined) steps.push({ type: 'prop', key: m[1] });
      else if (m[2] === '') steps.push({ type: 'iter' });
      else if (m[2].includes(':')) steps.push({ type: 'slice', spec: m[2] });
      else if (/^\d+$/.test(m[2])) steps.push({ type: 'index', idx: Number(m[2]) });
      else steps.push({ type: 'prop', key: m[2].slice(1, -1) });
    }
    let cur = val;
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      if (st.type === 'iter') {
        const rest = steps.slice(i + 1);
        const arr = Array.isArray(cur) ? cur : cur && typeof cur === 'object' ? Object.values(cur) : [];
        return arr.map((item) => {
          let x = item;
          for (const r of rest) {
            if (r.type === 'prop') x = x?.[r.key];
            else if (r.type === 'index') x = x?.[r.idx];
          }
          return x;
        });
      }
      if (st.type === 'prop') cur = cur?.[st.key];
      else if (st.type === 'index') cur = cur?.[st.idx];
      else if (st.type === 'slice') {
        const [a, b] = st.spec.split(':').map((n) => (n === '' ? undefined : Number(n)));
        cur = Array.isArray(cur) || typeof cur === 'string' ? cur.slice(a, b) : cur;
      }
    }
    return cur;
  }
  throw new Error(`Unsupported jq expression segment: "${s}"`);
}

function evalJmesPath(expr, data) {
  const s = expr.trim();
  if (!s || s === '@') return data;
  // Pipe
  const pipes = splitTopLevel(s, '|');
  if (pipes.length > 1) return pipes.reduce((acc, part) => evalJmesPath(part, acc), data);
  // Function call
  const fm = /^([a-z_]+)\(([\s\S]+)\)$/.exec(s);
  if (fm) {
    const [, fn, rawArgs] = fm;
    const args = splitTopLevel(rawArgs, ',');
    const evalArg = (a) => a.startsWith('&') ? (x) => evalJmesPath(a.slice(1), x) : evalJmesPath(a, data);
    if (fn === 'length') { const v = evalArg(args[0]); return Array.isArray(v) || typeof v === 'string' ? v.length : Object.keys(v || {}).length; }
    if (fn === 'keys') return Object.keys(evalArg(args[0]) || {});
    if (fn === 'values') return Object.values(evalArg(args[0]) || {});
    if (fn === 'sort') return [...(evalArg(args[0]) || [])].sort();
    if (fn === 'sort_by') { const arr = [...evalArg(args[0])]; const keyFn = evalArg(args[1]); return arr.sort((a, b) => (keyFn(a) > keyFn(b) ? 1 : -1)); }
    if (fn === 'max_by') { const arr = evalArg(args[0]); const keyFn = evalArg(args[1]); return arr.reduce((a, b) => (keyFn(b) > keyFn(a) ? b : a)); }
    if (fn === 'min_by') { const arr = evalArg(args[0]); const keyFn = evalArg(args[1]); return arr.reduce((a, b) => (keyFn(b) < keyFn(a) ? b : a)); }
    if (fn === 'join') return (evalArg(args[1]) || []).join(evalArg(args[0]));
    if (fn === 'contains') { const subj = evalArg(args[0]), needle = evalArg(args[1]); return typeof subj === 'string' ? subj.includes(needle) : Array.isArray(subj) ? subj.includes(needle) : false; }
    if (fn === 'to_string') return String(evalArg(args[0]));
    if (fn === 'to_number') return Number(evalArg(args[0]));
  }
  if (s.startsWith('`') && s.endsWith('`')) return JSON.parse(s.slice(1, -1));
  if (s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1);

  // Filter projection: base[?cond].rest
  const filterMatch = /^([^[]*)\[\?([^\]]+)\](.*)$/.exec(s);
  if (filterMatch) {
    const [, base, cond, rest] = filterMatch;
    const arr = base ? evalJmesPath(base, data) : data;
    if (!Array.isArray(arr)) return null;
    const filtered = arr.filter((item) => {
      for (const op of ['==', '!=', '>=', '<=', '>', '<']) {
        const parts = splitTopLevel(cond, op);
        if (parts.length === 2) {
          const l = evalJmesPath(parts[0], item), r = evalJmesPath(parts[1], item);
          if (op === '==') return l === r;
          if (op === '!=') return l !== r;
          if (op === '>=') return l >= r;
          if (op === '<=') return l <= r;
          if (op === '>') return l > r;
          if (op === '<') return l < r;
        }
      }
      return Boolean(evalJmesPath(cond, item));
    });
    const tail = rest.replace(/^\./, '').trim();
    return tail ? filtered.map((item) => evalJmesPath(tail, item)) : filtered;
  }

  // Wildcard projection: base[*].rest
  const wildMatch = /^([^[]*)\[\*\](.*)$/.exec(s);
  if (wildMatch) {
    const [, base, rest] = wildMatch;
    const arr = base ? evalJmesPath(base, data) : data;
    if (!Array.isArray(arr)) return null;
    const tail = rest.replace(/^\./, '').trim();
    return tail ? arr.map((item) => evalJmesPath(tail, item)) : arr;
  }

  // Simple dotted path & index access
  let cur = data;
  for (const part of splitTopLevel(s, '.')) {
    const im = /^([a-zA-Z0-9_-]*)\[(\d+)\]$/.exec(part);
    if (im) {
      if (im[1]) cur = cur?.[im[1]];
      cur = cur?.[Number(im[2])];
    } else {
      cur = cur?.[part];
    }
  }
  return cur;
}

const jqJmespathPlayground = {
  fields: [
    pick('dialect', 'Query Engine', ['jq', 'JMESPath']),
    text('query', 'Query expression', '.users | map(select(.active == true)) | sort_by(.age) | map({name: .name, age: .age})'),
    area('json', 'JSON input', JSON.stringify({
      users: [
        { name: 'Ada', age: 36, active: true, role: 'admin' },
        { name: 'Grace', age: 42, active: true, role: 'engineer' },
        { name: 'Linus', age: 29, active: false, role: 'user' },
      ],
    }, null, 2)),
  ],
  run({ dialect, query, json }) {
    let parsed;
    try { parsed = JSON.parse(json); } catch (e) { throw new Error('Invalid JSON input: ' + e.message); }
    const result = dialect === 'JMESPath' ? evalJmesPath(query, parsed) : evalJqExpr(query, parsed);
    return pretty(result);
  },
};

// ============================================================================
// 4. HAR & Server / Logcat Log Analyzer
// ============================================================================
const harLogAnalyzer = {
  fields: [
    pick('mode', 'Input Type', ['Auto-detect (.har or Logs)', 'HAR Archive (.har)', 'Server / JSONL / Logcat Logs']),
    text('filter', 'Optional filter text (URL, domain, status, or log level)', ''),
    area('input', 'Paste HAR JSON or raw log lines', ''),
    files('files', 'Or choose a local .har / .log / .txt file', '.har,.log,.txt,.json,.jsonl'),
  ],
  needsFile: (v) => !v.files?.length && !String(v.input || '').trim(),
  async run({ mode, filter, input, files: fl }) {
    const raw = fl?.length ? await fl[0].text() : (input || '');
    if (!raw.trim()) throw new Error('Paste a .har archive / log lines or choose a local file.');
    const q = (filter || '').trim().toLowerCase();

    const tryHar = mode !== 'Server / JSONL / Logcat Logs' && raw.trim().startsWith('{');
    if (tryHar) {
      try {
        const har = JSON.parse(raw);
        if (har?.log?.entries && Array.isArray(har.log.entries)) {
          let entries = har.log.entries;
          if (q) {
            entries = entries.filter((e) =>
              (e.request?.url || '').toLowerCase().includes(q) ||
              String(e.response?.status || '').includes(q) ||
              (e.response?.content?.mimeType || '').toLowerCase().includes(q),
            );
          }
          const statusBuckets = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 };
          const domains = new Map();
          const mimeBytes = new Map();
          let totalBytes = 0, totalTime = 0, authHeaderCount = 0;
          for (const e of entries) {
            const st = Number(e.response?.status || 0);
            if (st >= 200 && st < 300) statusBuckets['2xx']++;
            else if (st >= 300 && st < 400) statusBuckets['3xx']++;
            else if (st >= 400 && st < 500) statusBuckets['4xx']++;
            else if (st >= 500 && st < 600) statusBuckets['5xx']++;
            else statusBuckets.other++;

            const sz = Math.max(0, e.response?.bodySize > 0 ? e.response.bodySize : (e.response?.content?.size || 0));
            totalBytes += sz;
            totalTime += Math.max(0, Number(e.time || 0));
            try {
              const host = new URL(e.request.url).hostname;
              domains.set(host, (domains.get(host) || 0) + 1);
            } catch {}
            const mime = (e.response?.content?.mimeType || 'unknown').split(';')[0].trim();
            mimeBytes.set(mime, (mimeBytes.get(mime) || 0) + sz);
            if ((e.request?.headers || []).some((h) => /^(authorization|cookie|x-api-key)$/i.test(h.name))) authHeaderCount++;
          }
          const slowest = [...entries]
            .sort((a, b) => (b.time || 0) - (a.time || 0))
            .slice(0, 10)
            .map((e) => ({ ms: Math.round(e.time || 0), status: e.response?.status, method: e.request?.method, url: e.request?.url }));
          const largest = [...entries]
            .sort((a, b) => (b.response?.content?.size || 0) - (a.response?.content?.size || 0))
            .slice(0, 10)
            .map((e) => ({ size: bytes(e.response?.content?.size || 0), mime: e.response?.content?.mimeType, url: e.request?.url }));
          return pretty({
            type: 'HAR Archive Analysis',
            matchedEntries: entries.length,
            totalTransferred: bytes(totalBytes),
            totalRequestTimeMs: Math.round(totalTime),
            statusBuckets,
            requestsWithSensitiveHeaders: authHeaderCount,
            topDomains: [...domains.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([domain, count]) => ({ domain, count })),
            bytesByMime: [...mimeBytes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([mime, size]) => ({ mime, size: bytes(size) })),
            slowestRequests: slowest,
            largestAssets: largest,
          });
        }
      } catch {
        if (mode === 'HAR Archive (.har)') throw new Error('Input is not a valid HAR JSON file.');
      }
    }

    // Log analysis (Nginx/Apache, JSONL, Android Logcat, generic logs)
    const lines = raw.split(/\r?\n/).filter((l) => l.trim());
    const matched = q ? lines.filter((l) => l.toLowerCase().includes(q)) : lines;
    const levels = { ERROR: 0, WARN: 0, INFO: 0, DEBUG: 0, OTHER: 0 };
    const statusCodes = new Map();
    const errorSamples = [];
    for (const l of matched) {
      if (/\b(ERROR|FATAL|CRITICAL|Exception|Traceback)\b|\sE\//i.test(l)) {
        levels.ERROR++;
        if (errorSamples.length < 15) errorSamples.push(l);
      } else if (/\bWARN(ING)?\b|\sW\//i.test(l)) levels.WARN++;
      else if (/\bINFO\b|\sI\//i.test(l)) levels.INFO++;
      else if (/\bDEBUG\b|\bTRACE\b|\s[DV]\//i.test(l)) levels.DEBUG++;
      else levels.OTHER++;

      const httpMatch = /"\s+([1-5]\d{2})\s+\d+/.exec(l);
      if (httpMatch) statusCodes.set(httpMatch[1], (statusCodes.get(httpMatch[1]) || 0) + 1);
    }
    return pretty({
      type: 'Log Analysis',
      totalLines: lines.length,
      matchedLines: matched.length,
      levelCounts: levels,
      httpStatusCounts: Object.fromEntries([...statusCodes.entries()].sort()),
      errorSamples,
      previewLines: matched.slice(0, 20),
    });
  },
};

// ============================================================================
// 5. .env & Config File Validator + Converter (.env / JSON / YAML / TOML / INI)
// ============================================================================
function parseDotEnv(raw) {
  const entries = [];
  const warnings = [];
  const seen = new Map();
  const src = String(raw || '').replace(/^\uFEFF/, '');
  let pos = 0;
  let lineNum = 1;
  const len = src.length;

  while (pos < len) {
    while (pos < len && (src[pos] === ' ' || src[pos] === '\t')) pos++;
    if (pos >= len) break;
    if (src[pos] === '\r' || src[pos] === '\n') {
      if (src[pos] === '\r' && src[pos + 1] === '\n') pos += 2;
      else pos++;
      lineNum++;
      continue;
    }
    if (src[pos] === '#') {
      while (pos < len && src[pos] !== '\n') pos++;
      continue;
    }

    const startLine = lineNum;
    const lineEndIdx = src.indexOf('\n', pos);
    const currentLineEnd = lineEndIdx === -1 ? len : lineEndIdx;
    let lineText = src.slice(pos, currentLineEnd).replace(/\r$/, '');
    const exportMatch = /^export\s+/.exec(lineText);
    if (exportMatch) {
      pos += exportMatch[0].length;
      lineText = lineText.slice(exportMatch[0].length);
    }

    const eq = lineText.indexOf('=');
    if (eq <= 0) {
      warnings.push(`Line ${startLine}: Missing "=" separator ("${lineText.trim().slice(0, 40)}").`);
      pos = currentLineEnd;
      continue;
    }

    const key = lineText.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      warnings.push(`Line ${startLine}: Non-standard env key "${key}".`);
    }
    if (seen.has(key)) warnings.push(`Line ${startLine}: Duplicate key "${key}" (first defined on line ${seen.get(key)}).`);
    seen.set(key, startLine);

    pos += eq + 1;
    while (pos < len && (src[pos] === ' ' || src[pos] === '\t')) pos++;

    let val = '';
    if (pos < len && (src[pos] === '"' || src[pos] === "'")) {
      const quote = src[pos++];
      let closed = false;
      while (pos < len) {
        const ch = src[pos++];
        if (ch === '\n') lineNum++;
        if (ch === quote) { closed = true; break; }
        if (quote === '"' && ch === '\\' && pos < len) {
          const esc = src[pos++];
          if (esc === 'n') val += '\n';
          else if (esc === 'r') val += '\r';
          else if (esc === 't') val += '\t';
          else if (esc === '"' || esc === '\\') val += esc;
          else val += '\\' + esc;
        } else if (ch !== '\r') {
          val += ch;
        }
      }
      if (!closed) warnings.push(`Line ${startLine}: Unterminated ${quote} quote for "${key}".`);
      // Consume trailing whitespace and optional # comment on closing line
      let trailing = '';
      while (pos < len && src[pos] !== '\n') {
        if (src[pos] !== '\r') trailing += src[pos];
        pos++;
      }
      const trimmedTrailing = trailing.trim();
      if (trimmedTrailing && !trimmedTrailing.startsWith('#')) {
        warnings.push(`Line ${startLine}: Unexpected trailing characters after quoted value for "${key}".`);
      }
    } else {
      let rawVal = '';
      while (pos < len && src[pos] !== '\n') {
        if (src[pos] !== '\r') rawVal += src[pos];
        pos++;
      }
      val = rawVal.trim();
      if (/\s+#/.test(val)) {
        val = val.replace(/\s+#.*$/, '').trim();
      } else if (/\s/.test(val)) {
        warnings.push(`Line ${startLine}: Unquoted whitespace in value for "${key}".`);
      }
    }

    if (/^(sk_live_|pk_live_|ghp_|gho_|AKIA[0-9A-Z]{16}|xox[baprs]-|-----BEGIN .*PRIVATE KEY-----)/.test(val)) {
      warnings.push(`Line ${startLine}: Key "${key}" appears to contain a live credential/token — never commit real secrets.`);
    }
    entries.push([key, val]);
  }
  return { obj: Object.fromEntries(entries), warnings, count: entries.length };
}

function parseIni(raw) {
  const out = {};
  let section = null;
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith(';') || t.startsWith('#')) continue;
    const sm = /^\[([^\]]+)\]$/.exec(t);
    if (sm) { section = sm[1].trim(); out[section] ||= {}; continue; }
    const eq = t.indexOf('=');
    if (eq > 0) {
      const k = t.slice(0, eq).trim(), v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (section) out[section][k] = v;
      else out[k] = v;
    }
  }
  return out;
}

function toIni(obj) {
  const root = [], sections = [];
  for (const [k, v] of Object.entries(obj || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      sections.push(`[${k}]\n` + Object.entries(v).map(([sk, sv]) => `${sk}=${sv}`).join('\n'));
    } else {
      root.push(`${k}=${v}`);
    }
  }
  return [...root, ...sections].join('\n\n').trim();
}

function toDotEnv(obj) {
  const lines = [];
  const walk = (o, prefix = '') => {
    for (const [k, v] of Object.entries(o || {})) {
      const fullKey = (prefix ? `${prefix}_${k}` : k).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
      if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, fullKey);
      else {
        const s = String(v ?? '');
        lines.push(`${fullKey}=${/[\s#"'=]/.test(s) ? JSON.stringify(s) : s}`);
      }
    }
  };
  walk(obj);
  return lines.join('\n');
}

const envConfigValidator = {
  fields: [
    pick('action', 'Action', ['Validate .env (and diff vs template)', 'Convert .env -> JSON', 'Convert .env -> YAML', 'Convert .env -> TOML', 'Convert JSON/YAML/TOML/INI -> .env', 'Convert INI -> JSON', 'Convert JSON -> INI']),
    { ...area('input', 'Config input (.env, JSON, YAML, TOML, or INI)', 'APP_NAME="GumballZ"\nPORT=3000\nDEBUG=false\n'), secret: true },
    { ...area('template', 'Optional .env.example template (for Validate mode)', ''), secret: true },
  ],
  run({ action, input, template }) {
    if (!input?.trim()) throw new Error('Paste configuration content first.');
    if (action === 'Validate .env (and diff vs template)') {
      const parsed = parseDotEnv(input);
      let missingFromEnv = [], extraInEnv = [];
      if (template?.trim()) {
        const tpl = parseDotEnv(template).obj;
        missingFromEnv = Object.keys(tpl).filter((k) => !Object.hasOwn(parsed.obj, k));
        extraInEnv = Object.keys(parsed.obj).filter((k) => !Object.hasOwn(tpl, k));
      }
      return pretty({
        valid: parsed.warnings.length === 0 && missingFromEnv.length === 0,
        keyCount: parsed.count,
        warnings: parsed.warnings,
        ...(template?.trim() ? { missingRequiredKeys: missingFromEnv, extraKeysNotInTemplate: extraInEnv } : {}),
        keys: Object.keys(parsed.obj),
      });
    }
    if (action === 'Convert .env -> JSON') return pretty(parseDotEnv(input).obj);
    if (action === 'Convert .env -> YAML') return YAML.stringify(parseDotEnv(input).obj);
    if (action === 'Convert .env -> TOML') return TOML.stringify(parseDotEnv(input).obj);
    if (action === 'Convert INI -> JSON') return pretty(parseIni(input));
    if (action === 'Convert JSON -> INI') return toIni(JSON.parse(input));

    // Convert JSON/YAML/TOML/INI -> .env
    let obj;
    try { obj = JSON.parse(input); } catch {
      try { obj = TOML.parse(input); } catch {
        try {
          const y = YAML.parse(input);
          if (y && typeof y === 'object') obj = y;
        } catch {}
      }
    }
    if (!obj || typeof obj !== 'object') obj = parseIni(input);
    return toDotEnv(obj);
  },
};

export const devWorkbenchGroup1 = {
  'encoding-recipe-workbench': encodingRecipeWorkbench,
  'docker-run-to-compose': dockerRunToCompose,
  'jq-jmespath-playground': jqJmespathPlayground,
  'har-log-analyzer': harLogAnalyzer,
  'env-config-validator': envConfigValidator,
};
