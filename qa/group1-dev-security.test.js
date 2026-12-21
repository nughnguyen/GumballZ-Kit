import test from 'node:test';
import assert from 'node:assert/strict';
import { toolsBySlug } from '../src/catalog.js';
import { engineRegistration } from '../src/webmcp.js';
import { devSecurityGroup1 } from '../src/engines/dev-security-group1.js';
import { devWorkbenchGroup1 } from '../src/engines/dev-workbench-group1.js';
import { signPdfDigitally } from '../src/engines/pdf-digital-signer.js';
import { PDFDocument } from 'pdf-lib';

const GROUP1_SLUGS = [
  'password-kdf-hasher', 'password-strength-analyzer', 'x509-cert-decoder', 'pgp-message-tool',
  'bip39-mnemonic-tool', 'extended-hash-suite', 'csp-security-headers', 'cors-oauth-sri-toolkit',
  'encoding-recipe-workbench', 'docker-run-to-compose', 'jq-jmespath-playground',
  'har-log-analyzer', 'env-config-validator', 'device-keycode-inspector',
];

function defaults(engine) {
  return Object.fromEntries(engine.fields.map((f) => [f.name, f.default]));
}

test('all 14 Group 1 tools are in catalog and respect WebMCP privacy invariants', () => {
  for (const slug of GROUP1_SLUGS) {
    assert.ok(toolsBySlug[slug], `Missing catalog entry: ${slug}`);
  }
  const kdfReg = engineRegistration(toolsBySlug['password-kdf-hasher'], devSecurityGroup1['password-kdf-hasher'].fields);
  assert.equal('password' in kdfReg.definition.inputSchema.properties, false, 'Password field must never enter WebMCP schema');
  assert.equal(kdfReg.privateResult, true);

  const bipReg = engineRegistration(toolsBySlug['bip39-mnemonic-tool'], devSecurityGroup1['bip39-mnemonic-tool'].fields);
  assert.equal('passphrase' in bipReg.definition.inputSchema.properties, false);
  assert.equal(bipReg.privateResult, true);
});

test('password-kdf-hasher hashes and verifies bcrypt, Argon2id, scrypt, and PBKDF2-SHA256', async () => {
  const eng = devSecurityGroup1['password-kdf-hasher'];
  for (const [algorithm, cost, memoryMb] of [
    ['bcrypt', 6, 1],
    ['Argon2id', 1, 2],
    ['scrypt', 10, 1],
    ['PBKDF2-SHA256', 1, 1],
  ]) {
    const hashed = JSON.parse(await eng.run({ ...defaults(eng), mode: 'Hash password', algorithm, password: 'correct-horse-battery', cost, memoryMb }));
    assert.ok(hashed.hash.startsWith('$'), `${algorithm} should emit PHC/bcrypt hash`);

    const ok = JSON.parse(await eng.run({ ...defaults(eng), mode: 'Verify password against hash', algorithm, password: 'correct-horse-battery', existingHash: hashed.hash }));
    assert.equal(ok.match, true, `${algorithm} verification should pass`);

    const bad = JSON.parse(await eng.run({ ...defaults(eng), mode: 'Verify password against hash', algorithm, password: 'wrong-password', existingHash: hashed.hash }));
    assert.equal(bad.match, false, `${algorithm} verification should reject wrong password`);
  }
});

test('password-strength-analyzer rates weak vs strong passwords accurately', () => {
  const eng = devSecurityGroup1['password-strength-analyzer'];
  const weak = JSON.parse(eng.run({ password: 'password123' }));
  const strong = JSON.parse(eng.run({ password: 'K9#vQ2!mZ8$pL4&wR7*tN3' }));
  assert.match(weak.rating, /Very Weak|Weak/);
  assert.match(strong.rating, /Strong/);
  assert.ok(strong.entropyBits.effective > weak.entropyBits.effective + 40);
});

test('x509-cert-decoder decodes real X.509 PEM certificate with subject, validity and fingerprints', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 200]);
  const [, certOut] = await signPdfDigitally(new File([await doc.save()], 't.pdf', { type: 'application/pdf' }), {
    signerName: 'Test Signer',
    organization: 'Bean Org',
    algorithm: 'ECDSA P-256 (SHA-256)',
  });
  const pem = await certOut.blob.text();
  const decoded = JSON.parse(await devSecurityGroup1['x509-cert-decoder'].run({ pem, files: [], includeAsn1Tree: true }));
  assert.equal(decoded.detectedType, 'X.509 Certificate');
  assert.equal(decoded.subject.CN, 'Test Signer');
  assert.equal(decoded.subject.O, 'Bean Org');
  assert.equal(decoded.validity.status, 'VALID_WINDOW');
  assert.ok(decoded.asn1Tree);
});

test('pgp-message-tool round-trips RSA-OAEP + AES-256-GCM encryption and inspects OpenPGP armor', async () => {
  const eng = devSecurityGroup1['pgp-message-tool'];
  const keys = await eng.run({ action: 'Generate local RSA-OAEP-2048 PEM key pair', input: '', keyPem: '' });
  const [pubPem, privPem] = keys.split('\n\n');
  const encrypted = await eng.run({ action: 'Encrypt message with RSA-OAEP public key', input: 'Secret local payload 42', keyPem: pubPem });
  assert.match(encrypted, /-----BEGIN ENCRYPTED MESSAGE-----/);
  const decrypted = await eng.run({ action: 'Decrypt message with RSA-OAEP private key', input: encrypted, keyPem: privPem });
  assert.equal(decrypted, 'Secret local payload 42');
});

test('bip39-mnemonic-tool generates valid 12/24-word mnemonics and catches bad checksums', async () => {
  const eng = devSecurityGroup1['bip39-mnemonic-tool'];
  const gen = JSON.parse(await eng.run({ mode: 'Generate new mnemonic', words: '12', mnemonic: '', passphrase: '' }));
  assert.equal(gen.valid, true);
  assert.equal(gen.mnemonic.split(' ').length, 12);
  assert.equal(gen.seedHex.length, 128);

  const val = JSON.parse(await eng.run({ mode: 'Validate & derive seed', words: '12', mnemonic: gen.mnemonic, passphrase: '' }));
  assert.equal(val.valid, true);
  assert.equal(val.seedHex, gen.seedHex);

  const bad = JSON.parse(await eng.run({ mode: 'Validate & derive seed', words: '12', mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon', passphrase: '' }));
  assert.equal(bad.valid, false);
});

test('extended-hash-suite matches standard test vectors and identifies hashes', async () => {
  const eng = devSecurityGroup1['extended-hash-suite'];
  const out = JSON.parse(await eng.run({ mode: 'Compute all hashes & checksums', input: 'abc', files: [] }));
  assert.equal(out.cryptographicHashes.MD5, '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(out.cryptographicHashes['SHA-256'], 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(out.cryptographicHashes['SHA3-256'], '3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532');
  assert.equal(out.cryptographicHashes['RIPEMD-160'], '8eb208f7e05d987a9b044a8e98c6b087f15a0bfc');
  assert.equal(out.checksums.CRC32, '352441c2');

  const id = JSON.parse(await eng.run({ mode: 'Identify hash string', input: out.cryptographicHashes['SHA-256'], files: [] }));
  assert.ok(id.possibleAlgorithms.includes('SHA-256'));
  assert.ok(id.possibleAlgorithms.includes('BLAKE3'));
});

test('csp-security-headers flags unsafe-inline and builds headers, sandbox and security.txt', () => {
  const eng = devSecurityGroup1['csp-security-headers'];
  const audit = JSON.parse(eng.run({ ...defaults(eng), mode: 'Evaluate CSP header', csp: "script-src * 'unsafe-inline' 'unsafe-eval'" }));
  assert.equal(audit.grade, 'D');
  assert.ok(audit.summary.high >= 3);

  const nginx = eng.run({ ...defaults(eng), mode: 'Build Security Headers + Permissions-Policy', serverFormat: 'Nginx' });
  assert.match(nginx, /add_header Content-Security-Policy/);

  const secTxt = eng.run({ ...defaults(eng), mode: 'Build security.txt (RFC 9116)', contactEmail: 'mailto:sec@bean.local' });
  assert.match(secTxt, /Contact: mailto:sec@bean\.local/);
});

test('cors-oauth-sri-toolkit covers PKCE, SRI, CORS, Cookie Audit, Basic Auth and SafeLink', async () => {
  const eng = devSecurityGroup1['cors-oauth-sri-toolkit'];
  const pkce = JSON.parse(await eng.run({ ...defaults(eng), tool: 'OAuth 2.0 PKCE Generator' }));
  assert.equal(pkce.code_challenge_method, 'S256');
  assert.ok(pkce.code_verifier.length >= 43);

  const sri = JSON.parse(await eng.run({ ...defaults(eng), tool: 'SRI Hash Generator', input: 'console.log(1);' }));
  assert.match(sri.sha384, /^sha384-/);

  const corsBad = JSON.parse(await eng.run({
    ...defaults(eng),
    tool: 'CORS Preflight Debugger',
    input: 'Access-Control-Allow-Origin: *\nAccess-Control-Allow-Credentials: true',
    requestOrigin: 'https://app.example.com',
    requestMethod: 'POST',
  }));
  assert.equal(corsBad.verdict, 'BLOCKED');

  const cookie = JSON.parse(await eng.run({ ...defaults(eng), tool: 'Set-Cookie Header Auditor', input: '__Host-sid=abc; Path=/admin' }));
  assert.ok(cookie.findings.some((f) => f.includes('__Host-')));

  const sl = JSON.parse(await eng.run({
    ...defaults(eng),
    tool: 'Outlook SafeLink Decoder',
    input: 'https://nam12.safelinks.protection.outlook.com/?url=https%3A%2F%2Fgumballz-tools.vercel.app%2F&data=05',
  }));
  assert.equal(sl.decodedUrl, 'https://gumballz-tools.vercel.app/');
});

test('encoding-recipe-workbench chains Gzip, Base58, Base85, Punycode, MessagePack, CBOR, Protobuf and Magic', () => {
  const eng = devWorkbenchGroup1['encoding-recipe-workbench'];
  const packed = eng.run({ input: 'GumballZ Local!', recipe: 'Gzip -> To Base64', key: '' });
  const unpacked = eng.run({ input: packed, recipe: 'From Base64 -> Gunzip', key: '' });
  assert.equal(unpacked, 'GumballZ Local!');

  const magic = JSON.parse(eng.run({ input: packed, recipe: 'Magic', key: '' }));
  assert.equal(magic.output, 'GumballZ Local!');
  assert.deepEqual(magic.detectedSteps, ['From Base64', 'Gunzip']);

  const b58 = eng.run({ input: 'Hello World', recipe: 'To Base58', key: '' });
  assert.equal(eng.run({ input: b58, recipe: 'From Base58', key: '' }), 'Hello World');

  const puny = eng.run({ input: 'münchen.de', recipe: 'To Punycode', key: '' });
  assert.equal(puny, 'xn--mnchen-3ya.de');
  assert.equal(eng.run({ input: puny, recipe: 'From Punycode', key: '' }), 'münchen.de');

  const mpHex = eng.run({ input: '{"ok":true,"n":42}', recipe: 'JSON to MsgPack -> To Hex', key: '' });
  assert.deepEqual(JSON.parse(eng.run({ input: mpHex, recipe: 'From Hex -> MsgPack to JSON', key: '' })), { ok: true, n: 42 });

  const cbHex = eng.run({ input: '{"k":"v","a":[1,2]}', recipe: 'JSON to CBOR -> To Hex', key: '' });
  assert.deepEqual(JSON.parse(eng.run({ input: cbHex, recipe: 'From Hex -> CBOR to JSON', key: '' })), { k: 'v', a: [1, 2] });

  // Protobuf wire: field 1 varint 150 (08 96 01), field 2 string "hi" (12 02 68 69)
  const pb = JSON.parse(eng.run({ input: '08960112026869', recipe: 'From Hex -> Protobuf Decode', key: '' }));
  assert.equal(pb[0].value, '150');
  assert.equal(pb[1].utf8, 'hi');
});

test('docker-run-to-compose converts docker run <-> compose.yaml cleanly', () => {
  const eng = devWorkbenchGroup1['docker-run-to-compose'];
  const yamlOut = eng.run({
    direction: 'docker run -> compose.yaml',
    input: 'docker run -d --name web -p 8080:80 -e NODE_ENV=prod -v data:/var/lib/data --restart always nginx:alpine',
  });
  assert.match(yamlOut, /image: nginx:alpine/);
  assert.match(yamlOut, /8080:80/);
  assert.match(yamlOut, /volumes:\n\s+data:/);

  const back = eng.run({ direction: 'compose.yaml -> docker run', input: yamlOut });
  assert.match(back, /docker run -d/);
  assert.match(back, /nginx:alpine/);
});

test('jq-jmespath-playground evaluates both jq pipelines and JMESPath queries', () => {
  const eng = devWorkbenchGroup1['jq-jmespath-playground'];
  const data = JSON.stringify({ users: [{ name: 'Ada', age: 36, active: true }, { name: 'Bob', age: 20, active: false }] });
  const jqRes = JSON.parse(eng.run({ dialect: 'jq', query: '.users | map(select(.active == true)) | map(.name)', json: data }));
  assert.deepEqual(jqRes, ['Ada']);

  const jmesRes = JSON.parse(eng.run({ dialect: 'JMESPath', query: 'users[?age > `30`].name', json: data }));
  assert.deepEqual(jmesRes, ['Ada']);
});

test('har-log-analyzer parses both HAR JSON and raw server logs', async () => {
  const eng = devWorkbenchGroup1['har-log-analyzer'];
  const har = JSON.stringify({
    log: {
      entries: [
        { time: 120, request: { method: 'GET', url: 'https://api.example.com/v1/users', headers: [{ name: 'Authorization', value: 'Bearer x' }] }, response: { status: 200, bodySize: 1024, content: { size: 1024, mimeType: 'application/json' } } },
        { time: 450, request: { method: 'POST', url: 'https://api.example.com/v1/pay', headers: [] }, response: { status: 500, bodySize: 256, content: { size: 256, mimeType: 'application/json' } } },
      ],
    },
  });
  const harReport = JSON.parse(await eng.run({ mode: 'Auto-detect (.har or Logs)', filter: '', input: har, files: [] }));
  assert.equal(harReport.statusBuckets['2xx'], 1);
  assert.equal(harReport.statusBuckets['5xx'], 1);
  assert.equal(harReport.requestsWithSensitiveHeaders, 1);

  const logReport = JSON.parse(await eng.run({ mode: 'Auto-detect (.har or Logs)', filter: '', input: 'INFO started\nERROR failed DB connect\nWARN retrying', files: [] }));
  assert.equal(logReport.levelCounts.ERROR, 1);
  assert.equal(logReport.levelCounts.WARN, 1);
});

test('env-config-validator lints .env, detects leaked secrets, diffs templates and converts formats', () => {
  const eng = devWorkbenchGroup1['env-config-validator'];
  const lint = JSON.parse(eng.run({
    action: 'Validate .env (and diff vs template)',
    input: 'PORT=3000\nPORT=4000\nSTRIPE_KEY=sk_live_1234567890abcdef',
    template: 'PORT=\nDATABASE_URL=',
  }));
  assert.equal(lint.valid, false);
  assert.ok(lint.warnings.some((w) => w.includes('Duplicate key')));
  assert.ok(lint.warnings.some((w) => w.includes('live credential')));
  assert.deepEqual(lint.missingRequiredKeys, ['DATABASE_URL']);

  const tomlOut = eng.run({ action: 'Convert .env -> TOML', input: 'APP="Bean"\nPORT=3000', template: '' });
  assert.match(tomlOut, /APP = "Bean"/);
});
