import { CustomAudioEncoder, EncodedPacket, registerEncoder } from 'mediabunny';

const MP3_RATES = new Set([8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]);
const MP3_BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MP3_BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const MP3_SR_V1 = [44100, 48000, 32000, 0];
const MP3_SR_V2 = [22050, 24000, 16000, 0];
const MP3_SR_V25 = [11025, 12000, 8000, 0];

function parseMp3FrameLength(buf, offset) {
  if (offset + 4 > buf.length) return null;
  const b0 = buf[offset];
  const b1 = buf[offset + 1];
  const b2 = buf[offset + 2];
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null;
  const versionId = (b1 >> 3) & 0x03;
  const layer = (b1 >> 1) & 0x03;
  if (versionId === 1 || layer !== 1) return null; // Layer III only
  const bitrateIdx = (b2 >> 4) & 0x0f;
  const srIdx = (b2 >> 2) & 0x03;
  const padding = (b2 >> 1) & 0x01;
  const kbps = versionId === 3 ? MP3_BITRATES_V1[bitrateIdx] : MP3_BITRATES_V2[bitrateIdx];
  const sampleRate = versionId === 3 ? MP3_SR_V1[srIdx] : versionId === 2 ? MP3_SR_V2[srIdx] : MP3_SR_V25[srIdx];
  if (!kbps || !sampleRate) return null;
  const samplesPerFrame = versionId === 3 ? 1152 : 576;
  const frameSize = Math.floor(((samplesPerFrame / 8) * kbps * 1000) / sampleRate) + padding;
  if (frameSize < 4) return null;
  return { frameSize, samplesPerFrame, sampleRate };
}

function clampInt16(sample) {
  const s = sample < -1 ? -1 : sample > 1 ? 1 : sample;
  return Math.round(s * (s < 0 ? 32768 : 32767));
}

function closestMp3Bitrate(bitrateBps, sampleRate) {
  const valid = sampleRate >= 32000
    ? [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
    : [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const target = bitrateBps ? bitrateBps / 1000 : valid[valid.length - 1];
  return valid.reduce((best, curr) => (Math.abs(curr - target) < Math.abs(best - target) ? curr : best));
}

export class LameMp3Encoder extends CustomAudioEncoder {
  static supports(codec, config) {
    return (
      codec === 'mp3' &&
      config.numberOfChannels >= 1 &&
      config.numberOfChannels <= 2 &&
      MP3_RATES.has(config.sampleRate)
    );
  }

  async init() {
    const { Mp3Encoder } = await import('@breezystack/lamejs');
    this._channels = this.config.numberOfChannels;
    this._sampleRate = this.config.sampleRate;
    const kbps = closestMp3Bitrate(this.config.bitrate, this._sampleRate);
    this._encoder = new Mp3Encoder(this._channels, this._sampleRate, kbps);
    this._pending = new Uint8Array(0);
    this._emittedSamples = 0;
    this._baseTimestamp = null;
    this._chunkSize = 1152;
  }

  _appendAndEmit(bytes) {
    if (!bytes?.length) return;
    const merged = new Uint8Array(this._pending.length + bytes.length);
    merged.set(this._pending, 0);
    merged.set(bytes, this._pending.length);
    let offset = 0;
    while (offset + 4 <= merged.length) {
      if (merged[offset] !== 0xff || (merged[offset + 1] & 0xe0) !== 0xe0) {
        offset++;
        continue;
      }
      const parsed = parseMp3FrameLength(merged, offset);
      if (!parsed) {
        offset++;
        continue;
      }
      if (offset + parsed.frameSize > merged.length) break;
      const frame = merged.slice(offset, offset + parsed.frameSize);
      const timestamp = (this._baseTimestamp ?? 0) + this._emittedSamples / parsed.sampleRate;
      const duration = parsed.samplesPerFrame / parsed.sampleRate;
      this._emittedSamples += parsed.samplesPerFrame;
      this.onPacket(new EncodedPacket(frame, 'key', timestamp, duration));
      offset += parsed.frameSize;
    }
    this._pending = merged.slice(offset);
  }

  encode(audioSample) {
    if (this._baseTimestamp === null) this._baseTimestamp = audioSample.timestamp;
    const frames = audioSample.numberOfFrames;
    if (!frames) return;
    const leftFloat = new Float32Array(frames);
    audioSample.copyTo(leftFloat, { planeIndex: 0, format: 'f32-planar' });
    let rightFloat;
    if (this._channels === 2) {
      rightFloat = new Float32Array(frames);
      audioSample.copyTo(rightFloat, { planeIndex: 1, format: 'f32-planar' });
    }
    for (let start = 0; start < frames; start += this._chunkSize) {
      const len = Math.min(this._chunkSize, frames - start);
      const left = new Int16Array(len);
      for (let i = 0; i < len; i++) left[i] = clampInt16(leftFloat[start + i]);
      let right;
      if (rightFloat) {
        right = new Int16Array(len);
        for (let i = 0; i < len; i++) right[i] = clampInt16(rightFloat[start + i]);
      }
      const out = this._encoder.encodeBuffer(left, right);
      if (out?.length) this._appendAndEmit(out);
    }
  }

  flush() {
    const tail = this._encoder.flush();
    if (tail?.length) this._appendAndEmit(tail);
  }

  close() {
    this._encoder = null;
    this._pending = new Uint8Array(0);
  }
}

// RFC 9639 lossless FLAC encoder (16-bit and 24-bit, 1-8 channels)
const CRC8_TABLE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let b = 0; b < 8; b++) c = (c & 0x80) ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  CRC8_TABLE[i] = c;
}

const CRC16_TABLE = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  let c = i << 8;
  for (let b = 0; b < 8; b++) c = (c & 0x8000) ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff;
  CRC16_TABLE[i] = c;
}

function crc8(bytes, length) {
  let c = 0;
  for (let i = 0; i < length; i++) c = CRC8_TABLE[c ^ bytes[i]];
  return c;
}

function crc16(bytes, length) {
  let c = 0;
  for (let i = 0; i < length; i++) c = ((c << 8) ^ CRC16_TABLE[((c >> 8) ^ bytes[i]) & 0xff]) & 0xffff;
  return c;
}

class BitWriter {
  constructor(initialCapacity = 16384) {
    this.buf = new Uint8Array(initialCapacity);
    this.bytePos = 0;
    this.bitBuf = 0;
    this.bitCount = 0;
  }

  _ensure(extraBytes) {
    if (this.bytePos + extraBytes <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.bytePos + extraBytes) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.bytePos));
    this.buf = next;
  }

  writeBits(value, count) {
    if (count === 0) return;
    if (count > 24) {
      const hiCount = count - 24;
      const hi = Math.floor(value / 16777216);
      const lo = value - hi * 16777216;
      this.writeBits(hi, hiCount);
      this.writeBits(lo, 24);
      return;
    }
    this._ensure(4);
    const mask = count === 24 ? 0xffffff : (1 << count) - 1;
    let v = value & mask;
    let remaining = count;
    while (remaining > 0) {
      const take = Math.min(remaining, 8 - this.bitCount);
      const shift = remaining - take;
      this.bitBuf = (this.bitBuf << take) | ((v >>> shift) & ((1 << take) - 1));
      this.bitCount += take;
      remaining -= take;
      if (this.bitCount === 8) {
        this.buf[this.bytePos++] = this.bitBuf;
        this.bitBuf = 0;
        this.bitCount = 0;
      }
    }
  }

  writeSigned(value, bits) {
    const mod = 2 ** bits;
    this.writeBits(value < 0 ? value + mod : value, bits);
  }

  writeUnary(zeros) {
    let rem = zeros;
    while (rem >= 24) {
      this.writeBits(0, 24);
      rem -= 24;
    }
    if (rem > 0) this.writeBits(0, rem);
    this.writeBits(1, 1);
  }

  writeByte(byte) {
    this._ensure(1);
    if (this.bitCount === 0) {
      this.buf[this.bytePos++] = byte & 0xff;
    } else {
      this.writeBits(byte & 0xff, 8);
    }
  }

  alignToByte() {
    if (this.bitCount > 0) this.writeBits(0, 8 - this.bitCount);
  }

  toUint8Array() {
    this.alignToByte();
    return this.buf.slice(0, this.bytePos);
  }
}

function writeUtf8Uint(writer, value) {
  if (value < 0x80) {
    writer.writeByte(value);
  } else if (value < 0x800) {
    writer.writeByte(0xc0 | (value >> 6));
    writer.writeByte(0x80 | (value & 0x3f));
  } else if (value < 0x10000) {
    writer.writeByte(0xe0 | (value >> 12));
    writer.writeByte(0x80 | ((value >> 6) & 0x3f));
    writer.writeByte(0x80 | (value & 0x3f));
  } else if (value < 0x200000) {
    writer.writeByte(0xf0 | (value >> 18));
    writer.writeByte(0x80 | ((value >> 12) & 0x3f));
    writer.writeByte(0x80 | ((value >> 6) & 0x3f));
    writer.writeByte(0x80 | (value & 0x3f));
  } else if (value < 0x4000000) {
    writer.writeByte(0xf8 | (value >> 24));
    writer.writeByte(0x80 | ((value >> 18) & 0x3f));
    writer.writeByte(0x80 | ((value >> 12) & 0x3f));
    writer.writeByte(0x80 | ((value >> 6) & 0x3f));
    writer.writeByte(0x80 | (value & 0x3f));
  } else {
    writer.writeByte(0xfc | Math.floor(value / 0x40000000));
    writer.writeByte(0x80 | ((value >>> 24) & 0x3f));
    writer.writeByte(0x80 | ((value >>> 18) & 0x3f));
    writer.writeByte(0x80 | ((value >>> 12) & 0x3f));
    writer.writeByte(0x80 | ((value >>> 6) & 0x3f));
    writer.writeByte(0x80 | (value & 0x3f));
  }
}

const FLAC_SAMPLE_RATES = new Map([
  [88200, 1], [176400, 2], [192000, 3], [8000, 4], [16000, 5],
  [22050, 6], [24000, 7], [32000, 8], [44100, 9], [48000, 10], [96000, 11],
]);

function computeFixedResiduals(samples, order) {
  const n = samples.length;
  const count = n - order;
  const out = new Float64Array(count);
  let sumAbs = 0;
  for (let i = order; i < n; i++) {
    let pred = 0;
    if (order === 1) pred = samples[i - 1];
    else if (order === 2) pred = 2 * samples[i - 1] - samples[i - 2];
    else if (order === 3) pred = 3 * samples[i - 1] - 3 * samples[i - 2] + samples[i - 3];
    else if (order === 4) pred = 4 * samples[i - 1] - 6 * samples[i - 2] + 4 * samples[i - 3] - samples[i - 4];
    const r = samples[i] - pred;
    out[i - order] = r;
    sumAbs += Math.abs(r);
  }
  return { residuals: out, sumAbs };
}

function encodeFlacSubframe(writer, samples, bps) {
  const n = samples.length;
  let allSame = true;
  const first = samples[0];
  for (let i = 1; i < n; i++) {
    if (samples[i] !== first) {
      allSame = false;
      break;
    }
  }
  if (allSame) {
    writer.writeBits(0, 1); // zero pad
    writer.writeBits(0, 6); // CONSTANT
    writer.writeBits(0, 1); // no wasted bits
    writer.writeSigned(first, bps);
    return;
  }

  // Try FIXED orders 0..4 (only if enough samples)
  let best = null;
  const maxOrder = Math.min(4, n - 1);
  const verbatimBits = n * bps;
  for (let order = 0; order <= maxOrder; order++) {
    const { residuals, sumAbs } = computeFixedResiduals(samples, order);
    const mean = sumAbs / Math.max(1, residuals.length);
    const k = Math.max(0, Math.min(30, Math.round(Math.log2(Math.max(1, mean)))));
    const useRice2 = k >= 15;
    const divisor = 2 ** k;
    let bits = order * bps + 6 + (useRice2 ? 5 : 4);
    let tooLarge = false;
    for (let i = 0; i < residuals.length; i++) {
      const r = residuals[i];
      const u = r >= 0 ? r * 2 : -r * 2 - 1;
      const q = Math.floor(u / divisor);
      if (q > 512) {
        tooLarge = true;
        break;
      }
      bits += q + 1 + k;
      if (bits >= verbatimBits) {
        tooLarge = true;
        break;
      }
    }
    if (!tooLarge && (!best || bits < best.bits)) {
      best = { order, residuals, k, useRice2, bits };
    }
  }

  if (best && best.bits < verbatimBits) {
    writer.writeBits(0, 1); // zero pad
    writer.writeBits(8 | best.order, 6); // FIXED order
    writer.writeBits(0, 1); // no wasted bits
    for (let i = 0; i < best.order; i++) writer.writeSigned(samples[i], bps);
    writer.writeBits(best.useRice2 ? 1 : 0, 2); // RICE or RICE2
    writer.writeBits(0, 4); // partition order 0
    writer.writeBits(best.k, best.useRice2 ? 5 : 4);
    const divisor = 2 ** best.k;
    for (let i = 0; i < best.residuals.length; i++) {
      const r = best.residuals[i];
      const u = r >= 0 ? r * 2 : -r * 2 - 1;
      const q = Math.floor(u / divisor);
      const rem = u - q * divisor;
      writer.writeUnary(q);
      if (best.k > 0) writer.writeBits(rem, best.k);
    }
    return;
  }

  // Fallback: VERBATIM (guaranteed bit-exact, bounded size)
  writer.writeBits(0, 1); // zero pad
  writer.writeBits(1, 6); // VERBATIM
  writer.writeBits(0, 1); // no wasted bits
  for (let i = 0; i < n; i++) writer.writeSigned(samples[i], bps);
}

function buildFlacStreamInfo(sampleRate, channels, bps, blockSize) {
  const writer = new BitWriter(48);
  // 'fLaC' magic + metadata block header (isLast=1, type=0 STREAMINFO, length=34)
  writer.writeByte(0x66);
  writer.writeByte(0x4c);
  writer.writeByte(0x61);
  writer.writeByte(0x43);
  writer.writeByte(0x80);
  writer.writeByte(0x00);
  writer.writeByte(0x00);
  writer.writeByte(0x22);
  writer.writeBits(blockSize, 16);
  writer.writeBits(blockSize, 16);
  writer.writeBits(0, 24);
  writer.writeBits(0, 24);
  writer.writeBits(sampleRate, 20);
  writer.writeBits(channels - 1, 3);
  writer.writeBits(bps - 1, 5);
  writer.writeBits(0, 18);
  writer.writeBits(0, 18);
  for (let i = 0; i < 16; i++) writer.writeByte(0);
  return writer.toUint8Array();
}

function encodeFlacFrame(channelBlocks, sampleRate, bps, frameNumber) {
  const channels = channelBlocks.length;
  const blockSize = channelBlocks[0].length;
  const writer = new BitWriter(blockSize * channels * (bps / 8) + 64);

  // Sync (14 bits = 0x3ffe), reserved (0), blocking strategy (0 = fixed)
  writer.writeBits(0x3ffe, 14);
  writer.writeBits(0, 1);
  writer.writeBits(0, 1);

  // Block size code
  let bsCode;
  if (blockSize === 4096) bsCode = 12;
  else if (blockSize <= 256) bsCode = 6;
  else bsCode = 7;
  writer.writeBits(bsCode, 4);

  // Sample rate code
  let srCode = FLAC_SAMPLE_RATES.get(sampleRate);
  let srExtraMode = 0;
  if (srCode == null) {
    if (sampleRate <= 65535) { srCode = 13; srExtraMode = 16; }
    else if (sampleRate % 10 === 0 && sampleRate / 10 <= 65535) { srCode = 14; srExtraMode = 160; }
    else if (sampleRate % 1000 === 0 && sampleRate / 1000 <= 255) { srCode = 12; srExtraMode = 8; }
    else { srCode = 0; }
  }
  writer.writeBits(srCode, 4);

  // Channel assignment (independent channels 0..7)
  writer.writeBits(channels - 1, 4);

  // Sample size code (16-bit = 4, 24-bit = 6, else 0 = from STREAMINFO)
  const ssCode = bps === 16 ? 4 : bps === 24 ? 6 : 0;
  writer.writeBits(ssCode, 3);
  writer.writeBits(0, 1); // reserved

  writeUtf8Uint(writer, frameNumber);
  if (bsCode === 6) writer.writeBits(blockSize - 1, 8);
  else if (bsCode === 7) writer.writeBits(blockSize - 1, 16);

  if (srExtraMode === 8) writer.writeBits(sampleRate / 1000, 8);
  else if (srExtraMode === 16) writer.writeBits(sampleRate, 16);
  else if (srExtraMode === 160) writer.writeBits(sampleRate / 10, 16);

  writer.alignToByte();
  const headerLen = writer.bytePos;
  writer.writeByte(crc8(writer.buf, headerLen));

  for (let ch = 0; ch < channels; ch++) {
    encodeFlacSubframe(writer, channelBlocks[ch], bps);
  }

  writer.alignToByte();
  const frameLen = writer.bytePos;
  const c16 = crc16(writer.buf, frameLen);
  writer.writeByte((c16 >> 8) & 0xff);
  writer.writeByte(c16 & 0xff);
  return writer.toUint8Array();
}

export class FlacAudioEncoder extends CustomAudioEncoder {
  static supports(codec, config) {
    return (
      codec === 'flac' &&
      config.numberOfChannels >= 1 &&
      config.numberOfChannels <= 8 &&
      config.sampleRate >= 1 &&
      config.sampleRate <= 655350
    );
  }

  init() {
    this._channels = this.config.numberOfChannels;
    this._sampleRate = this.config.sampleRate;
    this._blockSize = 4096;
    this._bps = null;
    this._frameNumber = 0;
    this._emittedSamples = 0;
    this._baseTimestamp = null;
    this._sentConfig = false;
    this._queues = Array.from({ length: this._channels }, () => []);
    this._queuedCount = 0;
  }

  _emitBlock(count) {
    const blocks = this._queues.map(queue => {
      const out = new Int32Array(count);
      let written = 0;
      while (written < count && queue.length) {
        const head = queue[0];
        const take = Math.min(head.length, count - written);
        out.set(head.subarray(0, take), written);
        written += take;
        if (take === head.length) queue.shift();
        else queue[0] = head.subarray(take);
      }
      return out;
    });
    this._queuedCount -= count;
    const frameBytes = encodeFlacFrame(blocks, this._sampleRate, this._bps, this._frameNumber++);
    const timestamp = (this._baseTimestamp ?? 0) + this._emittedSamples / this._sampleRate;
    const duration = count / this._sampleRate;
    this._emittedSamples += count;
    const meta = this._sentConfig
      ? undefined
      : {
          decoderConfig: {
            codec: 'flac',
            sampleRate: this._sampleRate,
            numberOfChannels: this._channels,
            description: buildFlacStreamInfo(this._sampleRate, this._channels, this._bps, this._blockSize),
          },
        };
    this._sentConfig = true;
    this.onPacket(new EncodedPacket(frameBytes, 'key', timestamp, duration), meta);
  }

  encode(audioSample) {
    if (this._baseTimestamp === null) this._baseTimestamp = audioSample.timestamp;
    const frames = audioSample.numberOfFrames;
    if (!frames) return;
    if (this._bps === null) {
      const fmt = audioSample.format || '';
      this._bps = fmt.startsWith('s16') ? 16 : 24;
    }
    const maxPos = this._bps === 16 ? 32767 : 8388607;
    const maxNeg = this._bps === 16 ? 32768 : 8388608;
    const format = audioSample.format || '';
    for (let ch = 0; ch < this._channels; ch++) {
      const out = new Int32Array(frames);
      if (this._bps === 16 && (format === 's16' || format === 's16-planar')) {
        const s16 = new Int16Array(frames);
        audioSample.copyTo(s16, { planeIndex: ch, format: 's16-planar' });
        for (let i = 0; i < frames; i++) out[i] = s16[i];
      } else if (this._bps === 24 && (format === 's32' || format === 's32-planar')) {
        const s32 = new Int32Array(frames);
        audioSample.copyTo(s32, { planeIndex: ch, format: 's32-planar' });
        for (let i = 0; i < frames; i++) out[i] = s32[i] >> 8;
      } else {
        const f32 = new Float32Array(frames);
        audioSample.copyTo(f32, { planeIndex: ch, format: 'f32-planar' });
        for (let i = 0; i < frames; i++) {
          const s = f32[i] < -1 ? -1 : f32[i] > 1 ? 1 : f32[i];
          out[i] = Math.round(s * (s < 0 ? maxNeg : maxPos));
        }
      }
      this._queues[ch].push(out);
    }
    this._queuedCount += frames;
    while (this._queuedCount >= this._blockSize) {
      this._emitBlock(this._blockSize);
    }
  }

  flush() {
    if (this._queuedCount > 0) {
      this._emitBlock(this._queuedCount);
    }
  }

  close() {
    this._queues = [];
    this._queuedCount = 0;
  }
}

let registered = false;
export function registerCustomMediaEncoders() {
  if (registered) return;
  registered = true;
  registerEncoder(LameMp3Encoder);
  registerEncoder(FlacAudioEncoder);
}
