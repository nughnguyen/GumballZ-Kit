import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import bcrypt from 'bcryptjs';
import { argon2idAsync, argon2iAsync, argon2dAsync } from '@noble/hashes/argon2.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha224, sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { sha3_256, sha3_512, keccak_256 } from '@noble/hashes/sha3.js';
import { blake2b, blake2s } from '@noble/hashes/blake2.js';
import { blake3 } from '@noble/hashes/blake3.js';
import { md5, sha1, ripemd160 } from '@noble/hashes/legacy.js';
import { generateMnemonic, validateMnemonic, mnemonicToEntropy, mnemonicToSeed } from '@scure/bip39';
import { wordlist as englishWordlist } from '@scure/bip39/wordlists/english.js';
import { area, text, number, pick, flag, files, pretty, utf, fromUtf, hex, b64, fromB64, bytes } from './common.js';

const pwdField = (name, label, required = false) => ({ ...text(name, label), type: 'password', required });

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function b64NoPad(arr) {
  return b64(arr).replace(/=+$/, '');
}

function b64Url(arr) {
  return b64(arr).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromB64Any(str) {
  const clean = str.replace(/\s+/g, '').replaceAll('-', '+').replaceAll('_', '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  return fromB64(padded);
}

// ============================================================================
// 1. Password Hasher & Verifier (bcrypt, Argon2id/i/d, scrypt, PBKDF2)
// ============================================================================
const passwordKdfHasher = {
  fields: [
    pick('mode', 'Action', ['Hash password', 'Verify password against hash']),
    pick('algorithm', 'Algorithm', ['bcrypt', 'Argon2id', 'Argon2i', 'Argon2d', 'scrypt', 'PBKDF2-SHA256', 'PBKDF2-SHA512']),
    pwdField('password', 'Password', true),
    text('existingHash', 'Existing hash to verify (for Verify mode)', ''),
    number('cost', 'Cost / rounds (bcrypt 4–14, Argon2 t=1–10, scrypt log2N=10–16, PBKDF2 x10k)', 10, 1, 100, 1),
    number('memoryMb', 'Argon2 memory (MiB, 1–64)', 16, 1, 64, 1),
  ],
  async run({ mode, algorithm, password, existingHash, cost, memoryMb }) {
    if (!password) throw new Error('Enter a password in the workspace.');

    if (mode === 'Verify password against hash') {
      const target = (existingHash || '').trim();
      if (!target) throw new Error('Paste an existing hash string to verify against.');

      if (/^\$2[aby]\$\d{2}\$/.test(target)) {
        const match = await bcrypt.compare(password, target);
        return pretty({ algorithm: 'bcrypt', rounds: bcrypt.getRounds(target), match });
      }
      if (/^\$argon2(id|i|d)\$/.test(target)) {
        const m = /^\$argon2(id|i|d)\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(target);
        if (!m) throw new Error('Malformed Argon2 PHC hash string.');
        const [, variant, , memKb, t, p, saltB64, hashB64] = m;
        const salt = fromB64Any(saltB64);
        const expected = fromB64Any(hashB64);
        const fn = variant === 'id' ? argon2idAsync : variant === 'i' ? argon2iAsync : argon2dAsync;
        const derived = await fn(utf(password), salt, { m: Number(memKb), t: Number(t), p: Number(p), dkLen: expected.length });
        return pretty({ algorithm: `Argon2${variant}`, memoryKiB: Number(memKb), iterations: Number(t), parallelism: Number(p), match: timingSafeEqual(derived, expected) });
      }
      if (target.startsWith('$scrypt$')) {
        const m = /^\$scrypt\$ln=(\d+),r=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(target);
        if (!m) throw new Error('Malformed scrypt PHC hash string.');
        const [, ln, r, p, saltB64, hashB64] = m;
        const salt = fromB64Any(saltB64);
        const expected = fromB64Any(hashB64);
        const derived = await scryptAsync(utf(password), salt, { N: 1 << Number(ln), r: Number(r), p: Number(p), dkLen: expected.length });
        return pretty({ algorithm: 'scrypt', N: 1 << Number(ln), r: Number(r), p: Number(p), match: timingSafeEqual(derived, expected) });
      }
      if (target.startsWith('$pbkdf2-')) {
        const m = /^\$pbkdf2-(sha256|sha512)\$i=(\d+)\$([^$]+)\$([^$]+)$/.exec(target);
        if (!m) throw new Error('Malformed PBKDF2 PHC hash string.');
        const [, hashName, iters, saltB64, hashB64] = m;
        const salt = fromB64Any(saltB64);
        const expected = fromB64Any(hashB64);
        const derived = await pbkdf2Async(hashName === 'sha512' ? sha512 : sha256, utf(password), salt, { c: Number(iters), dkLen: expected.length });
        return pretty({ algorithm: `PBKDF2-${hashName.toUpperCase()}`, iterations: Number(iters), match: timingSafeEqual(derived, expected) });
      }
      throw new Error('Unrecognized hash format. Supported prefixes: $2a$/$2b$/$2y$, $argon2id$/$argon2i$/$argon2d$, $scrypt$, $pbkdf2-sha256$/$pbkdf2-sha512$.');
    }

    const salt = crypto.getRandomValues(new Uint8Array(16));
    if (algorithm === 'bcrypt') {
      const rounds = Math.min(14, Math.max(4, Math.round(cost || 10)));
      const hash = await bcrypt.hash(password, rounds);
      return pretty({ algorithm: 'bcrypt', rounds, truncatedAt72Bytes: utf(password).length > 72, hash });
    }
    if (algorithm.startsWith('Argon2')) {
      const variant = algorithm.slice(6);
      const t = Math.min(10, Math.max(1, Math.round(cost || 3)));
      const memKb = Math.min(65536, Math.max(1024, Math.round((memoryMb || 16) * 1024)));
      const p = 1;
      const fn = variant === 'id' ? argon2idAsync : variant === 'i' ? argon2iAsync : argon2dAsync;
      const derived = await fn(utf(password), salt, { m: memKb, t, p, dkLen: 32 });
      const phc = `$argon2${variant}$v=19$m=${memKb},t=${t},p=${p}$${b64NoPad(salt)}$${b64NoPad(derived)}`;
      return pretty({ algorithm, memoryKiB: memKb, iterations: t, parallelism: p, hash: phc, hex: hex(derived) });
    }
    if (algorithm === 'scrypt') {
      const ln = Math.min(16, Math.max(10, Math.round(cost || 14)));
      const N = 1 << ln;
      const derived = await scryptAsync(utf(password), salt, { N, r: 8, p: 1, dkLen: 32 });
      const phc = `$scrypt$ln=${ln},r=8,p=1$${b64NoPad(salt)}$${b64NoPad(derived)}`;
      return pretty({ algorithm: 'scrypt', N, r: 8, p: 1, hash: phc, hex: hex(derived) });
    }
    const is512 = algorithm === 'PBKDF2-SHA512';
    const iterations = Math.min(1_000_000, Math.max(10_000, Math.round((cost || 10) * 10_000)));
    const derived = await pbkdf2Async(is512 ? sha512 : sha256, utf(password), salt, { c: iterations, dkLen: 32 });
    const phc = `$pbkdf2-${is512 ? 'sha512' : 'sha256'}$i=${iterations}$${b64NoPad(salt)}$${b64NoPad(derived)}`;
    return pretty({ algorithm, iterations, hash: phc, hex: hex(derived) });
  },
};

// ============================================================================
// 2. Password Strength Analyzer
// ============================================================================
const COMMON_WEAK = new Set([
  'password', '123456', '12345678', '123456789', 'qwerty', 'abc123', 'letmein', 'welcome',
  'admin', 'iloveyou', 'monkey', 'dragon', 'baseball', 'football', 'master', 'sunshine',
  'princess', 'shadow', 'passw0rd', 'p@ssw0rd', 'qwerty123', 'zaq12wsx', '1q2w3e4r',
]);
const KEYBOARD_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890', 'abcdefghijklmnopqrstuvwxyz'];

function formatCrackTime(seconds) {
  if (seconds < 1) return 'Instant (< 1 second)';
  if (seconds < 60) return `${seconds.toFixed(1)} seconds`;
  if (seconds < 3600) return `${(seconds / 60).toFixed(1)} minutes`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)} hours`;
  if (seconds < 31_557_600) return `${(seconds / 86400).toFixed(1)} days`;
  const years = seconds / 31_557_600;
  if (years < 1e3) return `${years.toFixed(1)} years`;
  if (years < 1e6) return `${(years / 1e3).toFixed(1)} thousand years`;
  if (years < 1e9) return `${(years / 1e6).toFixed(1)} million years`;
  if (years < 1e12) return `${(years / 1e9).toFixed(1)} billion years`;
  return 'Centuries+ (> 1 trillion years)';
}

const passwordStrengthAnalyzer = {
  fields: [pwdField('password', 'Password to evaluate (stays 100% local)', true)],
  run({ password }) {
    if (!password) throw new Error('Enter a password to evaluate.');
    const len = password.length;
    const hasLower = /[a-z]/.test(password);
    const hasUpper = /[A-Z]/.test(password);
    const hasDigit = /\d/.test(password);
    const hasSymbol = /[^a-zA-Z0-9\s]/.test(password);
    const hasSpace = /\s/.test(password);
    let pool = 0;
    if (hasLower) pool += 26;
    if (hasUpper) pool += 26;
    if (hasDigit) pool += 10;
    if (hasSymbol) pool += 33;
    if (hasSpace) pool += 1;

    const poolEntropy = pool > 1 ? len * Math.log2(pool) : 0;
    const freq = new Map();
    for (const ch of password) freq.set(ch, (freq.get(ch) || 0) + 1);
    let shannonPerChar = 0;
    for (const count of freq.values()) {
      const p = count / len;
      shannonPerChar -= p * Math.log2(p);
    }
    const shannonTotal = shannonPerChar * len;

    const warnings = [];
    let penaltyBits = 0;
    const lower = password.toLowerCase();
    const deLeet = lower.replaceAll('0', 'o').replaceAll('1', 'i').replaceAll('3', 'e').replaceAll('4', 'a').replaceAll('5', 's').replaceAll('@', 'a').replaceAll('$', 's');

    const alphaOnly = lower.replace(/[^a-z]/g, '');
    const deLeetAlpha = deLeet.replace(/[^a-z]/g, '');
    if (
      COMMON_WEAK.has(lower) ||
      COMMON_WEAK.has(deLeet) ||
      (alphaOnly.length >= 5 && COMMON_WEAK.has(alphaOnly)) ||
      (deLeetAlpha.length >= 5 && COMMON_WEAK.has(deLeetAlpha))
    ) {
      warnings.push('Matches a widely known breached password (or simple digit/l33t variation).');
      penaltyBits += 50;
    }
    if (len < 12) {
      warnings.push('Shorter than 12 characters; prefer at least 14–16 characters or a 4+ word passphrase.');
      penaltyBits += (12 - len) * 2;
    }
    if (/(.)\1{2,}/.test(password)) {
      warnings.push('Contains 3+ repeated characters in a row.');
      penaltyBits += 10;
    }
    for (const row of KEYBOARD_ROWS) {
      for (let i = 0; i <= row.length - 4; i++) {
        const sub = row.slice(i, i + 4);
        const rev = [...sub].reverse().join('');
        if (lower.includes(sub) || lower.includes(rev)) {
          warnings.push(`Contains predictable sequence "${sub}".`);
          penaltyBits += 14;
          break;
        }
      }
    }
    if (/\b(?:19|20)\d{2}\b/.test(password)) {
      warnings.push('Contains a 4-digit year pattern.');
      penaltyBits += 8;
    }
    if (freq.size <= Math.ceil(len / 2) && len >= 6) {
      warnings.push('Low unique character diversity.');
      penaltyBits += 8;
    }

    const effectiveBits = Math.max(0, Math.round((Math.min(poolEntropy, shannonTotal * 1.35) - penaltyBits) * 10) / 10);
    const guesses = Math.pow(2, Math.min(effectiveBits, 128));
    const rating =
      effectiveBits < 28 ? 'Very Weak (0/4)' :
      effectiveBits < 45 ? 'Weak (1/4)' :
      effectiveBits < 60 ? 'Fair (2/4)' :
      effectiveBits < 80 ? 'Strong (3/4)' : 'Very Strong (4/4)';

    return pretty({
      rating,
      length: len,
      uniqueCharacters: freq.size,
      charsetPoolSize: pool,
      characterClasses: { lowercase: hasLower, uppercase: hasUpper, digits: hasDigit, symbols: hasSymbol, spaces: hasSpace },
      entropyBits: {
        charsetPool: Number(poolEntropy.toFixed(1)),
        shannon: Number(shannonTotal.toFixed(1)),
        effective: effectiveBits,
      },
      estimatedCrackTime: {
        onlineThrottled_100_per_hour: formatCrackTime((guesses / 2) / (100 / 3600)),
        onlineUnthrottled_10_per_sec: formatCrackTime((guesses / 2) / 10),
        offlineSlowHash_bcrypt_10k_per_sec: formatCrackTime((guesses / 2) / 1e4),
        offlineFastHash_gpu_10B_per_sec: formatCrackTime((guesses / 2) / 1e10),
      },
      warnings: warnings.length ? warnings : ['No obvious structural weaknesses detected.'],
    });
  },
};

// ============================================================================
// 3. X.509 Certificate, CSR & ASN.1 Decoder (pkijs + asn1js)
// ============================================================================
const OID_NAMES = {
  '2.5.4.3': 'CN', '2.5.4.6': 'C', '2.5.4.7': 'L', '2.5.4.8': 'ST', '2.5.4.10': 'O', '2.5.4.11': 'OU',
  '1.2.840.113549.1.9.1': 'emailAddress',
  '1.2.840.113549.1.1.1': 'rsaEncryption',
  '1.2.840.113549.1.1.5': 'sha1WithRSAEncryption',
  '1.2.840.113549.1.1.11': 'sha256WithRSAEncryption',
  '1.2.840.113549.1.1.12': 'sha384WithRSAEncryption',
  '1.2.840.113549.1.1.13': 'sha512WithRSAEncryption',
  '1.2.840.10045.2.1': 'ecPublicKey',
  '1.2.840.10045.3.1.7': 'prime256v1 (P-256)',
  '1.3.132.0.34': 'secp384r1 (P-384)',
  '1.3.132.0.35': 'secp521r1 (P-521)',
  '1.2.840.10045.4.3.2': 'ecdsa-with-SHA256',
  '1.2.840.10045.4.3.3': 'ecdsa-with-SHA384',
  '1.2.840.10045.4.3.4': 'ecdsa-with-SHA512',
  '1.3.101.112': 'Ed25519',
  '2.5.29.14': 'subjectKeyIdentifier', '2.5.29.15': 'keyUsage', '2.5.29.17': 'subjectAltName',
  '2.5.29.19': 'basicConstraints', '2.5.29.35': 'authorityKeyIdentifier', '2.5.29.37': 'extKeyUsage',
  '1.3.6.1.5.5.7.3.1': 'serverAuth', '1.3.6.1.5.5.7.3.2': 'clientAuth', '1.3.6.1.5.5.7.3.3': 'codeSigning',
  '1.3.6.1.5.5.7.3.4': 'emailProtection', '1.3.6.1.5.5.7.3.8': 'timeStamping',
};

function labelOid(oid) {
  return OID_NAMES[oid] ? `${OID_NAMES[oid]} (${oid})` : oid;
}

function formatDn(typesAndValues) {
  const out = {};
  for (const tv of typesAndValues || []) {
    const k = OID_NAMES[tv.type] || tv.type;
    const v = tv.value?.valueBlock?.value ?? '';
    out[k] = out[k] ? `${out[k]}, ${v}` : v;
  }
  return out;
}

function parseInputToDer(inputStr, fileBytes) {
  if (fileBytes) {
    const asText = fromUtf(fileBytes);
    if (asText.includes('-----BEGIN ')) return parseInputToDer(asText, null);
    return fileBytes;
  }
  const trimmed = (inputStr || '').trim();
  if (!trimmed) throw new Error('Paste a PEM certificate/CSR, hex DER string, or choose a local .pem/.crt/.der/.csr file.');
  const pemMatch = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]+?)-----END \1-----/.exec(trimmed);
  if (pemMatch) {
    return fromB64Any(pemMatch[2]);
  }
  const hexClean = trimmed.replace(/^0x/i, '').replace(/[\s:]+/g, '');
  if (/^[0-9a-fA-F]+$/.test(hexClean) && hexClean.length % 2 === 0 && hexClean.length >= 4) {
    const out = new Uint8Array(hexClean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hexClean.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  return fromB64Any(trimmed);
}

function summarizeAsn1(node, depth = 0) {
  if (depth > 8) return { tag: '...', note: 'max depth' };
  const tagName = node.constructor?.name || `Tag(${node.idBlock?.tagNumber})`;
  const res = { type: tagName };
  if (node instanceof asn1js.ObjectIdentifier) res.oid = labelOid(node.valueBlock.toString());
  else if (node instanceof asn1js.Integer) res.hex = hex(new Uint8Array(node.valueBlock.valueHexView));
  else if (node instanceof asn1js.OctetString || node instanceof asn1js.BitString) {
    const view = new Uint8Array(node.valueBlock.valueHexView || []);
    res.bytes = view.length;
    res.preview = hex(view.slice(0, 24)) + (view.length > 24 ? '...' : '');
  } else if (typeof node.valueBlock?.value === 'string') {
    res.value = node.valueBlock.value;
  } else if (node instanceof asn1js.UTCTime || node instanceof asn1js.GeneralizedTime) {
    res.date = node.toDate().toISOString();
  } else if (Array.isArray(node.valueBlock?.value)) {
    res.children = node.valueBlock.value.slice(0, 32).map((c) => summarizeAsn1(c, depth + 1));
  }
  return res;
}

const x509CertDecoder = {
  fields: [
    area('pem', 'PEM Certificate, CSR, or ASN.1 Hex / Base64', '', '-----BEGIN CERTIFICATE-----\n...'),
    files('files', 'Or choose a local .pem / .crt / .cer / .der / .csr file', '.pem,.crt,.cer,.der,.csr'),
    flag('includeAsn1Tree', 'Include full ASN.1 structure tree', false),
  ],
  needsFile: (v) => !v.files?.length && !String(v.pem || '').trim(),
  async run({ pem, files: fl, includeAsn1Tree }) {
    const fileBytes = fl?.length ? new Uint8Array(await fl[0].arrayBuffer()) : null;
    const der = parseInputToDer(pem, fileBytes);
    const asn1 = asn1js.fromBER(der.buffer.slice(der.byteOffset, der.byteOffset + der.byteLength));
    if (asn1.offset === -1 || asn1.offset !== der.length) {
      throw new Error('Input is not valid ASN.1 DER/BER data (truncated or contains trailing bytes).');
    }

    const sha256Fp = hex(sha256(der)).match(/../g).join(':').toUpperCase();
    const sha1Fp = hex(sha1(der)).match(/../g).join(':').toUpperCase();

    // Try X.509 Certificate
    try {
      const cert = new pkijs.Certificate({ schema: asn1.result });
      const notBefore = cert.notBefore.value;
      const notAfter = cert.notAfter.value;
      const daysRemaining = Math.round((notAfter.getTime() - Date.now()) / 86_400_000);
      const sans = [];
      const extensions = (cert.extensions || []).map((ext) => {
        const name = labelOid(ext.extnID);
        if (ext.extnID === '2.5.29.17' && ext.parsedValue?.altNames) {
          for (const alt of ext.parsedValue.altNames) {
            if (typeof alt.value === 'string') sans.push(alt.value);
            else if (alt.value?.valueBlock?.valueHexView) {
              const b = new Uint8Array(alt.value.valueBlock.valueHexView);
              sans.push(b.length === 4 ? [...b].join('.') : hex(b));
            }
          }
        }
        return { oid: name, critical: Boolean(ext.critical) };
      });
      const pkInfo = cert.subjectPublicKeyInfo;
      const pkAlgo = labelOid(pkInfo.algorithm.algorithmId);
      const pkBytes = new Uint8Array(pkInfo.subjectPublicKey.valueBlock.valueHexView);

      return pretty({
        detectedType: 'X.509 Certificate',
        version: `v${cert.version + 1}`,
        serialNumber: hex(new Uint8Array(cert.serialNumber.valueBlock.valueHexView)).toUpperCase(),
        signatureAlgorithm: labelOid(cert.signatureAlgorithm.algorithmId),
        subject: formatDn(cert.subject.typesAndValues),
        issuer: formatDn(cert.issuer.typesAndValues),
        validity: {
          notBefore: notBefore.toISOString(),
          notAfter: notAfter.toISOString(),
          status: daysRemaining < 0 ? 'EXPIRED' : 'VALID_WINDOW',
          daysRemaining,
        },
        publicKey: { algorithm: pkAlgo, keyBytes: pkBytes.length },
        subjectAltNames: sans,
        extensions,
        fingerprints: { sha256: sha256Fp, sha1: sha1Fp },
        ...(includeAsn1Tree ? { asn1Tree: summarizeAsn1(asn1.result) } : {}),
      });
    } catch { /* fall through to CSR */ }

    // Try PKCS#10 CSR
    try {
      const csr = new pkijs.CertificationRequest({ schema: asn1.result });
      return pretty({
        detectedType: 'PKCS#10 Certificate Signing Request (CSR)',
        version: csr.version,
        subject: formatDn(csr.subject.typesAndValues),
        signatureAlgorithm: labelOid(csr.signatureAlgorithm.algorithmId),
        publicKeyAlgorithm: labelOid(csr.subjectPublicKeyInfo.algorithm.algorithmId),
        fingerprints: { sha256: sha256Fp, sha1: sha1Fp },
        ...(includeAsn1Tree ? { asn1Tree: summarizeAsn1(asn1.result) } : {}),
      });
    } catch { /* fall through to raw ASN.1 */ }

    return pretty({
      detectedType: 'Raw ASN.1 DER Structure',
      byteLength: der.length,
      fingerprints: { sha256: sha256Fp, sha1: sha1Fp },
      asn1Tree: summarizeAsn1(asn1.result),
    });
  },
};

// ============================================================================
// 4. OpenPGP Packet Inspector & Local PEM RSA-OAEP Message Tool
// ============================================================================
const PGP_TAG_NAMES = {
  1: 'Public-Key Encrypted Session Key', 2: 'Signature', 3: 'Symmetric-Key Encrypted Session Key',
  4: 'One-Pass Signature', 5: 'Secret-Key', 6: 'Public-Key', 7: 'Secret-Subkey',
  8: 'Compressed Data', 9: 'Symmetrically Encrypted Data', 11: 'Literal Data',
  12: 'Trust', 13: 'User ID', 14: 'Public-Subkey', 17: 'User Attribute',
  18: 'Sym. Encrypted & Integrity Protected Data', 19: 'Modification Detection Code',
};
const PGP_ALGOS = {
  1: 'RSA (Encrypt or Sign)', 2: 'RSA Encrypt-Only', 3: 'RSA Sign-Only', 16: 'Elgamal',
  17: 'DSA', 18: 'ECDH', 19: 'ECDSA', 22: 'EdDSA',
};

function parseOpenPgpPackets(data) {
  if (!data.length) throw new Error('OpenPGP block contains no packet data.');
  const packets = [];
  let i = 0;
  while (i < data.length && packets.length < 64) {
    const hdr = data[i++];
    if ((hdr & 0x80) === 0) throw new Error(`Invalid OpenPGP packet header byte 0x${hdr.toString(16)} at offset ${i - 1}.`);
    const newFormat = (hdr & 0x40) !== 0;
    let tag, bodyLen;
    if (newFormat) {
      tag = hdr & 0x3f;
      if (i >= data.length) throw new Error('Truncated OpenPGP packet length.');
      const b0 = data[i++];
      if (b0 < 192) bodyLen = b0;
      else if (b0 < 224) {
        if (i >= data.length) throw new Error('Truncated OpenPGP 2-byte packet length.');
        bodyLen = ((b0 - 192) << 8) + data[i++] + 192;
      } else if (b0 === 255) {
        if (i + 4 > data.length) throw new Error('Truncated OpenPGP 5-byte packet length.');
        bodyLen = ((data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3]) >>> 0;
        i += 4;
      } else {
        bodyLen = 1 << (b0 & 0x1f);
      }
    } else {
      tag = (hdr >> 2) & 0x0f;
      const lenType = hdr & 0x03;
      if (lenType === 0) {
        if (i >= data.length) throw new Error('Truncated OpenPGP 1-byte packet length.');
        bodyLen = data[i++];
      } else if (lenType === 1) {
        if (i + 2 > data.length) throw new Error('Truncated OpenPGP 2-byte packet length.');
        bodyLen = (data[i] << 8) | data[i + 1]; i += 2;
      } else if (lenType === 2) {
        if (i + 4 > data.length) throw new Error('Truncated OpenPGP 4-byte packet length.');
        bodyLen = ((data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3]) >>> 0; i += 4;
      } else bodyLen = data.length - i;
    }
    if (i + bodyLen > data.length) {
      throw new Error(`Truncated OpenPGP packet (tag ${tag}): declared ${bodyLen} bytes, only ${data.length - i} bytes available.`);
    }
    const body = data.slice(i, i + bodyLen);
    i += bodyLen;
    const pkt = { tag, type: PGP_TAG_NAMES[tag] || `Tag ${tag}`, length: body.length };
    if ((tag === 5 || tag === 6 || tag === 7 || tag === 14) && body.length >= 6) {
      const version = body[0];
      const created = ((body[1] << 24) | (body[2] << 16) | (body[3] << 8) | body[4]) >>> 0;
      pkt.version = version;
      pkt.created = new Date(created * 1000).toISOString();
      pkt.algorithm = PGP_ALGOS[body[5]] || `Algo ${body[5]}`;
      if (version === 4) {
        const fpInput = new Uint8Array(3 + body.length);
        fpInput[0] = 0x99;
        fpInput[1] = (body.length >> 8) & 0xff;
        fpInput[2] = body.length & 0xff;
        fpInput.set(body, 3);
        const fp = hex(sha1(fpInput)).toUpperCase();
        pkt.fingerprint = fp;
        pkt.keyId = fp.slice(-16);
      }
    } else if (tag === 13) {
      pkt.userId = fromUtf(body);
    } else if (tag === 2 && body.length >= 4) {
      pkt.version = body[0];
      pkt.pubKeyAlgo = PGP_ALGOS[body[2]] || `Algo ${body[2]}`;
    }
    packets.push(pkt);
  }
  return packets;
}

function pemWrap(label, bytesArr) {
  const b = b64(bytesArr).match(/.{1,64}/g).join('\n');
  return `-----BEGIN ${label}-----\n${b}\n-----END ${label}-----`;
}

function pemUnwrap(pemStr) {
  const m = /-----BEGIN [A-Z0-9 ]+-----([\s\S]+?)-----END [A-Z0-9 ]+-----/.exec(pemStr);
  return fromB64Any(m ? m[1] : pemStr);
}

const pgpMessageTool = {
  fields: [
    pick('action', 'Mode', [
      'Inspect OpenPGP armored block',
      'Generate local RSA-OAEP-2048 PEM key pair',
      'Encrypt message with RSA-OAEP public key',
      'Decrypt message with RSA-OAEP private key',
    ]),
    area('input', 'OpenPGP ASCII-armored block or message text', ''),
    { ...area('keyPem', 'Public or Private Key PEM (for Encrypt/Decrypt)', ''), secret: true },
  ],
  async run({ action, input, keyPem }) {
    if (action === 'Inspect OpenPGP armored block') {
      const m = /-----BEGIN (PGP [A-Z0-9 ]+)-----([\s\S]+?)-----END \1-----/.exec(input || '');
      if (!m) throw new Error('Paste an ASCII-armored OpenPGP block (-----BEGIN PGP PUBLIC KEY BLOCK-----, PGP MESSAGE, or PGP SIGNATURE).');
      const armorType = m[1];
      const lines = m[2].trim().split(/\r?\n/);
      const headers = {};
      let bodyStart = 0;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) { bodyStart = i + 1; break; }
        const col = line.indexOf(':');
        if (col > 0 && !/^[A-Za-z0-9+/=]{20,}$/.test(line)) {
          headers[line.slice(0, col).trim()] = line.slice(col + 1).trim();
          bodyStart = i + 1;
        } else {
          bodyStart = i;
          break;
        }
      }
      const b64Lines = lines.slice(bodyStart).filter((l) => l.trim() && !l.trim().startsWith('='));
      const raw = fromB64Any(b64Lines.join(''));
      const packets = parseOpenPgpPackets(raw);
      return pretty({
        armorType,
        headers,
        totalBytes: raw.length,
        userIds: packets.filter((p) => p.userId).map((p) => p.userId),
        packets,
      });
    }

    if (action === 'Generate local RSA-OAEP-2048 PEM key pair') {
      const pair = await crypto.subtle.generateKey(
        { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
        true,
        ['encrypt', 'decrypt'],
      );
      const pub = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
      const priv = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
      return `${pemWrap('PUBLIC KEY', pub)}\n\n${pemWrap('PRIVATE KEY', priv)}`;
    }

    if (action === 'Encrypt message with RSA-OAEP public key') {
      if (!input || !keyPem) throw new Error('Provide both message text and a PUBLIC KEY PEM.');
      const pubKey = await crypto.subtle.importKey('spki', pemUnwrap(keyPem), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
      // Hybrid AES-256-GCM + RSA-OAEP envelope so arbitrary-length messages work!
      const aesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
      const rawAes = new Uint8Array(await crypto.subtle.exportKey('raw', aesKey));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, utf(input)));
      const encKey = new Uint8Array(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pubKey, rawAes));
      const envelope = utf(JSON.stringify({ v: 1, alg: 'RSA-OAEP-256+A256GCM', ek: b64(encKey), iv: b64(iv), ct: b64(ct) }));
      return pemWrap('ENCRYPTED MESSAGE', envelope);
    }

    if (!input || !keyPem) throw new Error('Provide both the ENCRYPTED MESSAGE block and PRIVATE KEY PEM.');
    const privKey = await crypto.subtle.importKey('pkcs8', pemUnwrap(keyPem), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
    const env = JSON.parse(fromUtf(pemUnwrap(input)));
    const rawAes = new Uint8Array(await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privKey, fromB64Any(env.ek)));
    const aesKey = await crypto.subtle.importKey('raw', rawAes, { name: 'AES-GCM' }, false, ['decrypt']);
    const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64Any(env.iv) }, aesKey, fromB64Any(env.ct)));
    return fromUtf(pt);
  },
};

// ============================================================================
// 5. BIP-39 Mnemonic Generator, Validator & Seed Deriver
// ============================================================================
const bip39MnemonicTool = {
  fields: [
    pick('mode', 'Action', ['Generate new mnemonic', 'Validate & derive seed']),
    pick('words', 'Word count (for Generate)', ['12', '15', '18', '21', '24']),
    { ...area('mnemonic', 'Existing mnemonic phrase (for Validate)', ''), secret: true },
    pwdField('passphrase', 'Optional BIP-39 passphrase', false),
  ],
  async run({ mode, words, mnemonic, passphrase }) {
    if (mode === 'Generate new mnemonic') {
      const strength = { '12': 128, '15': 160, '18': 192, '21': 224, '24': 256 }[words] || 128;
      const phrase = generateMnemonic(englishWordlist, strength);
      const entropy = mnemonicToEntropy(phrase, englishWordlist);
      const seed = await mnemonicToSeed(phrase, passphrase || '');
      return pretty({
        valid: true,
        wordCount: Number(words),
        entropyBits: strength,
        mnemonic: phrase,
        entropyHex: hex(entropy),
        seedHex: hex(seed),
      });
    }
    const clean = (mnemonic || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!clean) throw new Error('Enter a BIP-39 mnemonic phrase to validate.');
    const valid = validateMnemonic(clean, englishWordlist);
    if (!valid) {
      const list = clean.split(' ');
      const unknownWords = list.filter((w) => !englishWordlist.includes(w));
      return pretty({
        valid: false,
        wordCount: list.length,
        unknownWords,
        reason: unknownWords.length ? 'Contains words outside the English BIP-39 wordlist.' : 'Checksum mismatch or invalid word count (must be 12/15/18/21/24 words).',
      });
    }
    const entropy = mnemonicToEntropy(clean, englishWordlist);
    const seed = await mnemonicToSeed(clean, passphrase || '');
    return pretty({
      valid: true,
      wordCount: clean.split(' ').length,
      entropyBits: entropy.length * 8,
      entropyHex: hex(entropy),
      seedHex: hex(seed),
    });
  },
};

// ============================================================================
// 6. Extended Hash, Checksum & Hash Identifier Suite
// ============================================================================
const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32Hex(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC32_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

function adler32Hex(data) {
  let a = 1, b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return (((b << 16) | a) >>> 0).toString(16).padStart(8, '0');
}

function fletcher32Hex(data) {
  let sum1 = 0xffff, sum2 = 0xffff;
  for (let i = 0; i < data.length; i += 2) {
    const word = data[i] | ((data[i + 1] || 0) << 8);
    sum1 = (sum1 + word) % 65535;
    sum2 = (sum2 + sum1) % 65535;
  }
  return (((sum2 << 16) | sum1) >>> 0).toString(16).padStart(8, '0');
}

function murmur3_32Hex(data, seed = 0) {
  let h1 = seed >>> 0;
  const c1 = 0xcc9e2d51, c2 = 0x1b873593;
  const len = data.length;
  const nblocks = len >> 2;
  for (let i = 0; i < nblocks; i++) {
    let k1 = (data[i * 4] | (data[i * 4 + 1] << 8) | (data[i * 4 + 2] << 16) | (data[i * 4 + 3] << 24)) >>> 0;
    k1 = Math.imul(k1, c1);
    k1 = (k1 << 15) | (k1 >>> 17);
    k1 = Math.imul(k1, c2);
    h1 ^= k1;
    h1 = (h1 << 13) | (h1 >>> 19);
    h1 = (Math.imul(h1, 5) + 0xe6546b64) >>> 0;
  }
  let k1 = 0;
  const tail = nblocks * 4;
  switch (len & 3) {
    case 3: k1 ^= data[tail + 2] << 16; // fallthrough
    case 2: k1 ^= data[tail + 1] << 8;  // fallthrough
    case 1:
      k1 ^= data[tail];
      k1 = Math.imul(k1, c1);
      k1 = (k1 << 15) | (k1 >>> 17);
      k1 = Math.imul(k1, c2);
      h1 ^= k1;
  }
  h1 ^= len;
  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x85ebca6b);
  h1 ^= h1 >>> 13;
  h1 = Math.imul(h1, 0xc2b2ae35);
  h1 ^= h1 >>> 16;
  return (h1 >>> 0).toString(16).padStart(8, '0');
}

function identifyHashString(str) {
  const s = str.trim();
  const candidates = [];
  if (/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(s)) candidates.push('bcrypt (OpenBSD Blowfish)');
  if (/^\$argon2(id|i|d)\$/.test(s)) candidates.push('Argon2 PHC string');
  if (/^\$scrypt\$/.test(s)) candidates.push('scrypt PHC string');
  if (/^\$pbkdf2-/.test(s)) candidates.push('PBKDF2 PHC string');
  if (/^\$6\$/.test(s)) candidates.push('SHA-512 crypt (Unix)');
  if (/^\$5\$/.test(s)) candidates.push('SHA-256 crypt (Unix)');
  if (/^sha(256|384|512)-[A-Za-z0-9+/=]+$/.test(s)) candidates.push('Subresource Integrity (SRI) digest');
  const hexOnly = /^[0-9a-fA-F]+$/.test(s);
  if (hexOnly) {
    const map = {
      8: ['CRC32', 'Adler-32', 'Fletcher-32', 'MurmurHash3-32'],
      16: ['CRC64', 'FNV-1a 64', 'xxHash64'],
      32: ['MD5', 'MD4', 'NTLM', 'BLAKE2s-128'],
      40: ['SHA-1', 'RIPEMD-160', 'HAS-160'],
      56: ['SHA-224', 'SHA3-224'],
      64: ['SHA-256', 'SHA3-256', 'Keccak-256', 'BLAKE3', 'BLAKE2s-256', 'BLAKE2b-256'],
      96: ['SHA-384', 'SHA3-384'],
      128: ['SHA-512', 'SHA3-512', 'Keccak-512', 'BLAKE2b-512', 'Whirlpool'],
    };
    if (map[s.length]) candidates.push(...map[s.length]);
  }
  return { input: s, length: s.length, isHex: hexOnly, bitLength: hexOnly ? s.length * 4 : null, possibleAlgorithms: candidates.length ? candidates : ['Unknown format'] };
}

const extendedHashSuite = {
  fields: [
    pick('mode', 'Action', ['Compute all hashes & checksums', 'Identify hash string']),
    area('input', 'Text input (or hash string for Identify mode)', 'Hello, GumballZ!'),
    files('files', 'Or choose a local file to hash', ''),
  ],
  async run({ mode, input, files: fl }) {
    if (mode === 'Identify hash string') {
      if (!input?.trim()) throw new Error('Paste a hash string to identify.');
      return pretty(identifyHashString(input));
    }
    const data = fl?.length ? new Uint8Array(await fl[0].arrayBuffer()) : utf(input ?? '');
    return pretty({
      source: fl?.length ? `${fl[0].name} (${bytes(data.length)})` : `Text (${data.length} bytes)`,
      checksums: {
        CRC32: crc32Hex(data),
        'Adler-32': adler32Hex(data),
        'Fletcher-32': fletcher32Hex(data),
        'MurmurHash3-32': murmur3_32Hex(data),
      },
      cryptographicHashes: {
        MD5: hex(md5(data)),
        'SHA-1': hex(sha1(data)),
        'RIPEMD-160': hex(ripemd160(data)),
        'SHA-224': hex(sha224(data)),
        'SHA-256': hex(sha256(data)),
        'SHA-384': hex(sha384(data)),
        'SHA-512': hex(sha512(data)),
        'SHA3-256': hex(sha3_256(data)),
        'SHA3-512': hex(sha3_512(data)),
        'Keccak-256': hex(keccak_256(data)),
        'BLAKE2s-256': hex(blake2s(data)),
        'BLAKE2b-512': hex(blake2b(data)),
        'BLAKE3-256': hex(blake3(data)),
      },
    });
  },
};

// ============================================================================
// 7. CSP Evaluator & Web Security Headers Builder
// ============================================================================
const cspSecurityHeaders = {
  fields: [
    pick('mode', 'Mode', ['Evaluate CSP header', 'Build Security Headers + Permissions-Policy', 'Build iframe sandbox attribute', 'Build security.txt (RFC 9116)']),
    area('csp', 'Content-Security-Policy header (for Evaluate)', "default-src 'self'; script-src 'self' 'unsafe-inline' https:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"),
    pick('serverFormat', 'Output format (for Build Headers)', ['Raw HTTP Headers', 'Nginx', 'Apache .htaccess', 'Vercel vercel.json']),
    text('contactEmail', 'Security contact email / URL (for security.txt)', 'mailto:security@example.com'),
    flag('allowScripts', 'iframe sandbox: allow-scripts', false),
    flag('allowForms', 'iframe sandbox: allow-forms', false),
    flag('allowSameOrigin', 'iframe sandbox: allow-same-origin', false),
  ],
  run({ mode, csp, serverFormat, contactEmail, allowScripts, allowForms, allowSameOrigin }) {
    if (mode === 'Evaluate CSP header') {
      const raw = (csp || '').replace(/^content-security-policy\s*:\s*/i, '').trim();
      if (!raw) throw new Error('Enter a Content-Security-Policy header to evaluate.');
      const directives = {};
      const findings = [];
      for (const part of raw.split(';')) {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (!tokens.length) continue;
        const name = tokens[0].toLowerCase();
        const vals = tokens.slice(1);
        if (directives[name]) findings.push({ severity: 'medium', directive: name, message: `Duplicate directive "${name}" (browsers ignore subsequent copies).` });
        directives[name] = vals;
      }

      const checkList = (dir, vals) => {
        if (vals.includes("'unsafe-inline'")) findings.push({ severity: dir === 'script-src' ? 'high' : 'medium', directive: dir, message: `'unsafe-inline' allows inline ${dir === 'script-src' ? 'XSS scripts' : 'styles'}. Use nonces or SHA-256 hashes instead.` });
        if (vals.includes("'unsafe-eval'")) findings.push({ severity: 'high', directive: dir, message: `'unsafe-eval' permits eval()/new Function(), weakening XSS mitigation.` });
        if (vals.includes('*')) findings.push({ severity: 'high', directive: dir, message: `Wildcard '*' lets any origin supply resources for ${dir}.` });
        if (vals.some((v) => /^http:/i.test(v))) findings.push({ severity: 'medium', directive: dir, message: `Plaintext http: source found in ${dir}; upgrade to https:.` });
        if (dir === 'script-src' && vals.includes('data:')) findings.push({ severity: 'high', directive: dir, message: `'data:' in script-src allows arbitrary script execution.` });
      };
      for (const [d, v] of Object.entries(directives)) checkList(d, v);

      if (!directives['default-src']) findings.push({ severity: 'medium', directive: 'default-src', message: 'Missing default-src fallback directive.' });
      if (!directives['object-src'] || !directives['object-src'].includes("'none'")) {
        findings.push({ severity: 'medium', directive: 'object-src', message: "Set object-src 'none' to block legacy Flash/plugin vectors." });
      }
      if (!directives['base-uri']) findings.push({ severity: 'medium', directive: 'base-uri', message: "Missing base-uri ('none' or 'self') allows <base> tag injection." });
      if (!directives['frame-ancestors']) findings.push({ severity: 'low', directive: 'frame-ancestors', message: "Missing frame-ancestors ('none' or 'self') to prevent clickjacking." });

      const high = findings.filter((f) => f.severity === 'high').length;
      const med = findings.filter((f) => f.severity === 'medium').length;
      const grade = high > 0 ? (high >= 2 ? 'D' : 'C') : med > 1 ? 'B' : findings.length ? 'A-' : 'A+';
      return pretty({ grade, directives, summary: { high, medium: med, low: findings.length - high - med }, findings });
    }

    if (mode === 'Build iframe sandbox attribute') {
      const tokens = [];
      if (allowScripts) tokens.push('allow-scripts');
      if (allowForms) tokens.push('allow-forms');
      if (allowSameOrigin) tokens.push('allow-same-origin');
      const warning = allowScripts && allowSameOrigin
        ? 'WARNING: Combining allow-scripts + allow-same-origin allows the framed document to remove its own sandbox attribute!'
        : 'Safe isolation configuration.';
      return pretty({
        attribute: `sandbox="${tokens.join(' ')}"`,
        htmlSnippet: `<iframe src="https://example.com/embed" sandbox="${tokens.join(' ')}" referrerpolicy="no-referrer"></iframe>`,
        warning,
      });
    }

    if (mode === 'Build security.txt (RFC 9116)') {
      const expires = new Date(Date.now() + 365 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      return [
        `# Place at /.well-known/security.txt`,
        `Contact: ${contactEmail || 'mailto:security@example.com'}`,
        `Expires: ${expires}`,
        `Preferred-Languages: en`,
        `Canonical: https://example.com/.well-known/security.txt`,
      ].join('\n');
    }

    const headers = [
      ['Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; upgrade-insecure-requests"],
      ['Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload'],
      ['X-Content-Type-Options', 'nosniff'],
      ['Referrer-Policy', 'strict-origin-when-cross-origin'],
      ['Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'],
      ['Cross-Origin-Opener-Policy', 'same-origin'],
      ['Cross-Origin-Resource-Policy', 'same-origin'],
    ];

    if (serverFormat === 'Nginx') {
      return headers.map(([k, v]) => `add_header ${k} "${v}" always;`).join('\n');
    }
    if (serverFormat === 'Apache .htaccess') {
      return ['<IfModule mod_headers.c>', ...headers.map(([k, v]) => `  Header always set ${k} "${v}"`), '</IfModule>'].join('\n');
    }
    if (serverFormat === 'Vercel vercel.json') {
      return pretty({ headers: [{ source: '/(.*)', headers: headers.map(([key, value]) => ({ key, value })) }] });
    }
    return headers.map(([k, v]) => `${k}: ${v}`).join('\n');
  },
};

// ============================================================================
// 8. CORS Preflight, OAuth PKCE, SRI, Cookie Auditor, Basic Auth & SafeLink
// ============================================================================
const corsOauthSriToolkit = {
  fields: [
    pick('tool', 'Utility', [
      'OAuth 2.0 PKCE Generator',
      'SRI Hash Generator',
      'CORS Preflight Debugger',
      'Set-Cookie Header Auditor',
      'Basic Auth Header Generator',
      'Outlook SafeLink Decoder',
    ]),
    area('input', 'Primary input (script/CSS for SRI, Set-Cookie header, SafeLink URL, or CORS response headers)', ''),
    files('files', 'Optional local file (for SRI Hash)', ''),
    text('requestOrigin', 'CORS Origin or Basic Auth username', 'https://app.example.com'),
    text('requestMethod', 'CORS Method (e.g. POST, PUT) or CORS Request Headers', 'POST'),
    pwdField('basicPassword', 'Basic Auth password (stays local)', false),
  ],
  async run({ tool, input, files: fl, requestOrigin, requestMethod, basicPassword }) {
    if (tool === 'OAuth 2.0 PKCE Generator') {
      const verifierBytes = crypto.getRandomValues(new Uint8Array(48));
      const verifier = b64Url(verifierBytes);
      const challenge = b64Url(sha256(utf(verifier)));
      const state = b64Url(crypto.getRandomValues(new Uint8Array(16)));
      return pretty({
        code_verifier: verifier,
        code_verifier_length: verifier.length,
        code_challenge_method: 'S256',
        code_challenge: challenge,
        state,
        authorizeQueryParams: `response_type=code&code_challenge=${challenge}&code_challenge_method=S256&state=${state}`,
      });
    }

    if (tool === 'SRI Hash Generator') {
      const data = fl?.length ? new Uint8Array(await fl[0].arrayBuffer()) : utf(input || '');
      if (!data.length) throw new Error('Paste script/CSS content or choose a local file for SRI hashing.');
      const s256 = `sha256-${b64(sha256(data))}`;
      const s384 = `sha384-${b64(sha384(data))}`;
      const s512 = `sha512-${b64(sha512(data))}`;
      return pretty({
        bytes: data.length,
        sha256: s256,
        sha384: s384,
        sha512: s512,
        scriptTag: `<script src="/asset.js" integrity="${s384}" crossorigin="anonymous"></script>`,
        linkTag: `<link rel="stylesheet" href="/style.css" integrity="${s384}" crossorigin="anonymous">`,
      });
    }

    if (tool === 'CORS Preflight Debugger') {
      const respHeaders = {};
      for (const line of (input || '').split(/\r?\n/)) {
        const idx = line.indexOf(':');
        if (idx > 0) respHeaders[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
      }
      const origin = (requestOrigin || '').trim();
      const method = (requestMethod || 'GET').trim().toUpperCase();
      const acao = respHeaders['access-control-allow-origin'] || '';
      const acam = (respHeaders['access-control-allow-methods'] || '').toUpperCase().split(',').map((s) => s.trim()).filter(Boolean);
      const acac = (respHeaders['access-control-allow-credentials'] || '').toLowerCase() === 'true';
      const issues = [];
      if (!acao) issues.push('Missing Access-Control-Allow-Origin header — browser will block response.');
      else if (acao === '*' && acac) issues.push('Wildcard Access-Control-Allow-Origin: * cannot be combined with Access-Control-Allow-Credentials: true.');
      else if (acao !== '*' && origin && acao !== origin) issues.push(`Origin mismatch: request Origin "${origin}" does not match Access-Control-Allow-Origin "${acao}".`);
      if (!['GET', 'HEAD', 'POST'].includes(method) && acam.length && !acam.includes(method) && !acam.includes('*')) {
        issues.push(`Method "${method}" is not listed in Access-Control-Allow-Methods (${acam.join(', ')}).`);
      }
      if (acao && acao !== '*' && !(respHeaders['vary'] || '').toLowerCase().includes('origin')) {
        issues.push('Recommendation: include "Vary: Origin" so CDNs/caches do not mix CORS responses across origins.');
      }
      return pretty({
        requestOrigin: origin,
        requestMethod: method,
        parsedResponseHeaders: respHeaders,
        verdict: issues.filter((i) => !i.startsWith('Recommendation')).length === 0 ? 'ALLOWED' : 'BLOCKED',
        diagnostics: issues.length ? issues : ['CORS preflight/response headers satisfy Fetch specification.'],
      });
    }

    if (tool === 'Set-Cookie Header Auditor') {
      const raw = (input || '').replace(/^set-cookie\s*:\s*/i, '').trim();
      if (!raw) throw new Error('Paste a Set-Cookie header string to audit.');
      const parts = raw.split(';').map((s) => s.trim()).filter(Boolean);
      const [nameVal, ...attrList] = parts;
      const eq = nameVal.indexOf('=');
      const name = eq > -1 ? nameVal.slice(0, eq).trim() : nameVal;
      const attrs = {};
      for (const a of attrList) {
        const i = a.indexOf('=');
        if (i > -1) attrs[a.slice(0, i).trim().toLowerCase()] = a.slice(i + 1).trim();
        else attrs[a.toLowerCase()] = true;
      }
      const findings = [];
      if (!attrs.secure) findings.push('Missing Secure flag (cookie could be sent over plaintext HTTP).');
      if (!attrs.httponly) findings.push('Missing HttpOnly flag (readable via document.cookie if XSS occurs).');
      const sameSite = String(attrs.samesite || '').toLowerCase();
      if (!sameSite) findings.push('Missing SameSite attribute (explicitly set Lax or Strict).');
      else if (sameSite === 'none' && !attrs.secure) findings.push('SameSite=None requires the Secure flag.');
      if (name.startsWith('__Host-') && (!attrs.secure || attrs.domain || attrs.path !== '/')) {
        findings.push('__Host- prefix violation: must have Secure, Path=/, and NO Domain attribute.');
      }
      if (name.startsWith('__Secure-') && !attrs.secure) {
        findings.push('__Secure- prefix violation: must include Secure attribute.');
      }
      return pretty({ cookieName: name, attributes: attrs, findings: findings.length ? findings : ['No cookie security issues detected.'] });
    }

    if (tool === 'Basic Auth Header Generator') {
      if (!requestOrigin) throw new Error('Enter a username in the Origin / Username field.');
      const token = b64(utf(`${requestOrigin}:${basicPassword || ''}`));
      return pretty({
        header: `Authorization: Basic ${token}`,
        curlFlag: `-H "Authorization: Basic ${token}"`,
      });
    }

    // Outlook SafeLink Decoder
    const rawUrl = (input || '').trim();
    if (!rawUrl) throw new Error('Paste an Outlook SafeLink URL to decode.');
    let parsed;
    try { parsed = new URL(rawUrl); } catch { throw new Error('Enter a valid URL.'); }
    const target = parsed.searchParams.get('url');
    if (!target) throw new Error('No "url" query parameter found in that SafeLink.');
    return pretty({
      safeLinkHost: parsed.hostname,
      decodedUrl: target,
      recipientData: parsed.searchParams.get('data') || null,
      reserved: parsed.searchParams.get('reserved') || null,
    });
  },
};

export const devSecurityGroup1 = {
  'password-kdf-hasher': passwordKdfHasher,
  'password-strength-analyzer': passwordStrengthAnalyzer,
  'x509-cert-decoder': x509CertDecoder,
  'pgp-message-tool': pgpMessageTool,
  'bip39-mnemonic-tool': bip39MnemonicTool,
  'extended-hash-suite': extendedHashSuite,
  'csp-security-headers': cspSecurityHeaders,
  'cors-oauth-sri-toolkit': corsOauthSriToolkit,
};
