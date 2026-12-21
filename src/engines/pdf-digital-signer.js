import { Integer, ObjectIdentifier, OctetString, PrintableString, Sequence, fromBER } from 'asn1js';
import {
  AlgorithmIdentifier,
  Attribute,
  AttributeTypeAndValue,
  BasicConstraints,
  Certificate,
  ContentInfo,
  CryptoEngine,
  EncapsulatedContentInfo,
  Extension,
  IssuerAndSerialNumber,
  SignedAndUnsignedAttributes,
  SignedData,
  SignerInfo,
  setEngine,
} from 'pkijs';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import { b64, fromB64, hex, output } from './common.js';

const PLACEHOLDER_BYTES = 12288;
const PLACEHOLDER_HEX = '0'.repeat(PLACEHOLDER_BYTES * 2);
const RANGE_SENTINEL = 9999999999;
const DATA_OID = '1.2.840.113549.1.7.1';
const CONTENT_TYPE_OID = '1.2.840.113549.1.9.3';
const MESSAGE_DIGEST_OID = '1.2.840.113549.1.9.4';
const CN_OID = '2.5.4.3';
const ORG_OID = '2.5.4.10';
const EMAIL_OID = '1.2.840.113549.1.9.1';
const BASIC_CONSTRAINTS_OID = '2.5.29.19';

const ascii = new TextEncoder();
const latin1 = new TextDecoder('windows-1252');

function ensureEngine() {
  const crypto = globalThis.crypto;
  if (!crypto?.subtle) throw new Error('WebCrypto is required for local PDF digital signing.');
  const engine = new CryptoEngine({ name: 'gumballz-local-webcrypto', crypto, subtle: crypto.subtle });
  setEngine('gumballz-local-webcrypto', engine);
  return engine;
}

function pdfDateString(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function toPem(label, buffer) {
  const body = (b64(new Uint8Array(buffer)).match(/.{1,64}/g) ?? []).join('\n');
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
}

function parsePem(text, expectedLabel) {
  const regex = new RegExp(`-----BEGIN ${expectedLabel}-----([\\s\\S]+?)-----END ${expectedLabel}-----`);
  const match = regex.exec(String(text || ''));
  if (!match) throw new Error(`Expected a PEM block labeled "${expectedLabel}".`);
  return fromB64(match[1].replace(/\s+/g, ''));
}

async function generateSelfSigned({ signerName, organization, email, algorithm, validityDays }, engine) {
  const isRsa = algorithm === 'RSA-2048 (SHA-256)';
  const keyParams = isRsa
    ? { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }
    : { name: 'ECDSA', namedCurve: 'P-256' };
  const keyPair = await engine.subtle.generateKey(keyParams, true, ['sign', 'verify']);

  const cert = new Certificate();
  cert.version = 2; // X.509 v3
  const serialBytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(serialBytes);
  serialBytes[0] &= 0x7f; // positive integer
  serialBytes[0] |= 0x01;
  cert.serialNumber = new Integer({ valueHex: serialBytes });

  const nameEntries = [
    new AttributeTypeAndValue({ type: CN_OID, value: new PrintableString({ value: signerName }) }),
  ];
  if (organization) {
    nameEntries.push(new AttributeTypeAndValue({ type: ORG_OID, value: new PrintableString({ value: organization }) }));
  }
  if (email) {
    nameEntries.push(new AttributeTypeAndValue({ type: EMAIL_OID, value: new PrintableString({ value: email }) }));
  }
  cert.issuer.typesAndValues.push(...nameEntries);
  cert.subject.typesAndValues.push(...nameEntries);

  const now = new Date();
  cert.notBefore.value = new Date(now.getTime() - 60_000);
  cert.notAfter.value = new Date(now.getTime() + Math.max(1, validityDays) * 86_400_000);

  const bc = new BasicConstraints({ cA: false });
  cert.extensions = [
    new Extension({
      extnID: BASIC_CONSTRAINTS_OID,
      critical: true,
      extnValue: bc.toSchema().toBER(false),
      parsedValue: bc,
    }),
  ];

  await cert.subjectPublicKeyInfo.importKey(keyPair.publicKey, engine);
  await cert.sign(keyPair.privateKey, 'SHA-256', engine);

  return {
    certificate: cert,
    privateKey: keyPair.privateKey,
    generated: true,
    certDer: new Uint8Array(cert.toSchema().toBER(false)),
    privateKeyDer: new Uint8Array(await engine.subtle.exportKey('pkcs8', keyPair.privateKey)),
  };
}

async function importPemCredentials(certFile, keyFile, engine) {
  if (!certFile || !keyFile) {
    throw new Error('Select both a PEM X.509 certificate (.pem/.crt) and a PKCS#8 private key (.pem/.key).');
  }
  const certDer = parsePem(await certFile.text(), 'CERTIFICATE');
  const parsed = fromBER(certDer);
  if (parsed.offset === -1) throw new Error('The certificate file is not a valid DER/PEM X.509 certificate.');
  const certificate = new Certificate({ schema: parsed.result });

  const keyDer = parsePem(await keyFile.text(), 'PRIVATE KEY');
  const keyOid = certificate.subjectPublicKeyInfo.algorithm.algorithmId;
  let privateKey;
  if (keyOid === '1.2.840.113549.1.1.1') {
    privateKey = await engine.subtle.importKey(
      'pkcs8',
      keyDer,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  } else if (keyOid === '1.2.840.10045.2.1') {
    const curveOid = certificate.subjectPublicKeyInfo.algorithm.algorithmParams?.valueBlock?.toString?.();
    const namedCurve =
      curveOid === '1.3.132.0.34' ? 'P-384' : curveOid === '1.3.132.0.35' ? 'P-521' : 'P-256';
    privateKey = await engine.subtle.importKey(
      'pkcs8',
      keyDer,
      { name: 'ECDSA', namedCurve },
      false,
      ['sign'],
    );
  } else {
    throw new Error(`Unsupported certificate key algorithm OID: ${keyOid}. Use RSA or ECDSA.`);
  }
  return { certificate, privateKey, generated: false, certDer };
}

async function buildDetachedCms(signedBytes, certificate, privateKey, engine) {
  const digest = new Uint8Array(await engine.digest('SHA-256', signedBytes));
  const signerInfo = new SignerInfo({
    version: 1,
    sid: new IssuerAndSerialNumber({
      issuer: certificate.issuer,
      serialNumber: certificate.serialNumber,
    }),
    signedAttrs: new SignedAndUnsignedAttributes({
      type: 0,
      attributes: [
        new Attribute({
          type: CONTENT_TYPE_OID,
          values: [new ObjectIdentifier({ value: DATA_OID })],
        }),
        new Attribute({
          type: MESSAGE_DIGEST_OID,
          values: [new OctetString({ valueHex: digest })],
        }),
      ],
    }),
  });

  const cmsSigned = new SignedData({
    version: 1,
    encapContentInfo: new EncapsulatedContentInfo({ eContentType: DATA_OID }),
    certificates: [certificate],
    signerInfos: [signerInfo],
  });

  await cmsSigned.sign(privateKey, 0, 'SHA-256', signedBytes, engine);
  cmsSigned.encapContentInfo.eContent = undefined;

  const contentInfo = new ContentInfo({
    contentType: ContentInfo.SIGNED_DATA,
    content: cmsSigned.toSchema(true),
  });
  return new Uint8Array(contentInfo.toSchema().toBER(false));
}

function findSequence(haystack, needle) {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

export async function signPdfDigitally(file, options = {}, { signal } = {}) {
  signal?.throwIfAborted();
  const engine = ensureEngine();
  const signerName = (options.signerName || '').trim() || 'GumballZ Local Signer';
  const organization = (options.organization || '').trim();
  const email = (options.email || '').trim();
  const reason = (options.reason || '').trim();
  const location = (options.location || '').trim();
  const algorithm = options.algorithm || 'ECDSA P-256 (SHA-256)';
  const validityDays = Math.min(3650, Math.max(1, Math.trunc(Number(options.validityDays) || 365)));
  const useCustomPem = options.certificateMode === 'Use local PEM certificate + private key';
  const visibleStamp = options.visibleStamp !== false;
  const pageNumber = Math.max(1, Math.trunc(Number(options.page) || 1));

  const creds = useCustomPem
    ? await importPemCredentials(options.certificateFile?.[0], options.privateKeyFile?.[0], engine)
    : await generateSelfSigned({ signerName, organization, email, algorithm, validityDays }, engine);
  signal?.throwIfAborted();

  const pdfBytes = new Uint8Array(await file.arrayBuffer());
  const pdf = await PDFDocument.load(pdfBytes, { ignoreEncryption: false });
  const pages = pdf.getPages();
  if (!pages.length) throw new Error('This PDF has no pages.');
  const targetPage = pages[Math.min(pageNumber, pages.length) - 1];

  const now = new Date();
  const { width: pageW } = targetPage.getSize();
  const boxW = Math.min(230, pageW - 48);
  const boxH = 54;
  const boxX = Math.max(24, pageW - boxW - 24);
  const boxY = 24;

  if (visibleStamp) {
    const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const fontReg = await pdf.embedFont(StandardFonts.Helvetica);
    targetPage.drawRectangle({
      x: boxX,
      y: boxY,
      width: boxW,
      height: boxH,
      color: rgb(0.97, 0.98, 1),
      borderColor: rgb(0.18, 0.34, 0.72),
      borderWidth: 1,
    });
    targetPage.drawText(`Digitally signed by ${signerName.slice(0, 38)}`, {
      x: boxX + 8,
      y: boxY + boxH - 16,
      size: 8.5,
      font: fontBold,
      color: rgb(0.08, 0.14, 0.28),
    });
    const metaLine = [organization, now.toISOString().slice(0, 19).replace('T', ' ') + ' UTC']
      .filter(Boolean)
      .join(' · ');
    targetPage.drawText(metaLine.slice(0, 52), {
      x: boxX + 8,
      y: boxY + boxH - 29,
      size: 7.5,
      font: fontReg,
      color: rgb(0.26, 0.33, 0.45),
    });
    if (reason || location) {
      const detail = [reason && `Reason: ${reason}`, location && `Location: ${location}`]
        .filter(Boolean)
        .join(' · ');
      targetPage.drawText(detail.slice(0, 52), {
        x: boxX + 8,
        y: boxY + boxH - 42,
        size: 7,
        font: fontReg,
        color: rgb(0.32, 0.38, 0.48),
      });
    }
  }

  // Create PDF signature dictionary with fixed-width ByteRange and Contents placeholders.
  const sigDict = pdf.context.obj({
    Type: PDFName.of('Sig'),
    Filter: PDFName.of('Adobe.PPKLite'),
    SubFilter: PDFName.of('adbe.pkcs7.detached'),
    ByteRange: [
      PDFNumber.of(0),
      PDFNumber.of(RANGE_SENTINEL),
      PDFNumber.of(RANGE_SENTINEL),
      PDFNumber.of(RANGE_SENTINEL),
    ],
    Contents: PDFHexString.of(PLACEHOLDER_HEX),
    Name: PDFString.of(signerName),
    M: PDFString.of(pdfDateString(now)),
    ...(reason ? { Reason: PDFString.of(reason) } : {}),
    ...(location ? { Location: PDFString.of(location) } : {}),
  });
  const sigDictRef = pdf.context.register(sigDict);

  // Create unique Signature field name.
  let acroForm = pdf.catalog.lookup(PDFName.of('AcroForm'));
  if (!(acroForm instanceof PDFDict)) {
    acroForm = pdf.context.obj({ Fields: [] });
    pdf.catalog.set(PDFName.of('AcroForm'), pdf.context.register(acroForm));
  }
  let fields = acroForm.lookup(PDFName.of('Fields'));
  if (!(fields instanceof PDFArray)) {
    fields = pdf.context.obj([]);
    acroForm.set(PDFName.of('Fields'), fields);
  }
  const sigFieldName = `GumballZDigitalSig${fields.size() + 1}`;
  const widgetDict = pdf.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Widget'),
    FT: PDFName.of('Sig'),
    Rect: visibleStamp ? [boxX, boxY, boxX + boxW, boxY + boxH] : [0, 0, 0, 0],
    V: sigDictRef,
    T: PDFString.of(sigFieldName),
    F: 132, // Print | Locked
    P: targetPage.ref,
  });
  const widgetRef = pdf.context.register(widgetDict);
  fields.push(widgetRef);
  acroForm.set(PDFName.of('SigFlags'), PDFNumber.of(3));

  let annots = targetPage.node.lookup(PDFName.of('Annots'));
  if (!(annots instanceof PDFArray)) {
    annots = pdf.context.obj([]);
    targetPage.node.set(PDFName.of('Annots'), annots);
  }
  annots.push(widgetRef);

  // Save with uncompressed xref/objects so ByteRange and Contents are directly patchable.
  const prepared = new Uint8Array(
    await pdf.save({ useObjectStreams: false, updateFieldAppearances: false, addDefaultPage: false }),
  );
  signal?.throwIfAborted();

  // Locate Contents hex placeholder <0000...0000> and patch ByteRange in place.
  const placeholderNeedle = ascii.encode(`<${PLACEHOLDER_HEX}>`);
  const contentsStart = findSequence(prepared, placeholderNeedle);
  if (contentsStart === -1) throw new Error('Could not locate signature placeholder in PDF.');
  const contentsEnd = contentsStart + placeholderNeedle.length;

  const firstEnd = contentsStart;
  const secondStart = contentsEnd;
  const secondLength = prepared.length - secondStart;

  const searchWindowStart = Math.max(0, contentsStart - 2048);
  const searchWindowEnd = Math.min(prepared.length, contentsEnd + 2048);
  const windowText = latin1.decode(prepared.subarray(searchWindowStart, searchWindowEnd));
  const brMatch = /\/ByteRange\s*\[\s*0\s+9999999999\s+9999999999\s+9999999999\s*\]/.exec(windowText);
  if (!brMatch) throw new Error('Could not locate ByteRange placeholder in PDF.');

  const brOffset = searchWindowStart + brMatch.index;
  const replacement = `/ByteRange [ 0 ${firstEnd} ${secondStart} ${secondLength} ]`;
  if (replacement.length > brMatch[0].length) {
    throw new Error('PDF is too large for the reserved ByteRange header.');
  }
  const paddedBr = replacement.padEnd(brMatch[0].length, ' ');
  prepared.set(ascii.encode(paddedBr), brOffset);

  // Compute detached CMS signature over the two signed byte ranges.
  const toSign = new Uint8Array(firstEnd + secondLength);
  toSign.set(prepared.subarray(0, firstEnd), 0);
  toSign.set(prepared.subarray(secondStart), firstEnd);

  const cmsDer = await buildDetachedCms(toSign, creds.certificate, creds.privateKey, engine);
  signal?.throwIfAborted();
  if (cmsDer.length > PLACEHOLDER_BYTES) {
    throw new Error(`Signature payload (${cmsDer.length} bytes) exceeds reserved space (${PLACEHOLDER_BYTES} bytes).`);
  }

  const cmsHex = hex(cmsDer).padEnd(PLACEHOLDER_BYTES * 2, '0');
  prepared.set(ascii.encode(`<${cmsHex}>`), contentsStart);

  const certSha256 = hex(await engine.digest('SHA-256', creds.certDer));
  const stem = file.name.replace(/\.[^.]+$/, '');
  const summaryLines = [
    `Signed ${file.name} with detached CMS (adbe.pkcs7.detached)`,
    `Signer: ${signerName}${organization ? ` (${organization})` : ''}`,
    `Algorithm: ${useCustomPem ? 'Imported PEM key (SHA-256)' : algorithm}`,
    `Certificate SHA-256: ${certSha256}`,
    `ByteRange: [0, ${firstEnd}, ${secondStart}, ${secondLength}] (covers whole file)`,
    `CMS payload: ${cmsDer.length.toLocaleString()} bytes`,
    creds.generated
      ? 'Certificate: Locally generated self-signed X.509 v3 (tamper-evident; not issued by a public CA).'
      : 'Certificate: Imported local PEM certificate.',
  ];

  const downloads = [
    {
      name: `${stem}-digitally-signed.pdf`,
      blob: new Blob([prepared], { type: 'application/pdf' }),
      text: summaryLines.join('\n'),
    },
  ];
  if (creds.generated && options.exportCertificate !== false) {
    downloads.push(...output(`${stem}-signer-cert.pem`, toPem('CERTIFICATE', creds.certDer), 'application/x-pem-file'));
  }
  return downloads;
}
