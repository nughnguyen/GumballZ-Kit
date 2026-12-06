import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import simdLoader from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import simdBinary from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import portableLoader from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.js?url';
import portableBinary from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.wasm?url';
import model from '../assets/person-segmentation/selfie_segmenter.tflite?url';
import license from '../assets/person-segmentation/LICENSE.txt?url';
import notice from '../assets/person-segmentation/NOTICE.md?url&no-inline';

for (const href of [license, notice]) {
  const link = document.createElement('link');
  link.rel = 'license';
  link.href = href;
  document.head.append(link);
}

const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10];
const maxSide = 8192;
const maxPixels = 16_000_000;

function validateDimensions(width, height) {
  if (!width || !height || width > maxSide || height > maxSide || width * height > maxPixels) {
    throw new Error('Choose an image up to 8,192 pixels per side and 16 million pixels.');
  }
}

async function decodePhoto(file) {
  const header = new Uint8Array(await file.slice(0, 256).arrayBuffer());
  const nameAt = (offset, length = 4) => String.fromCharCode(...header.subarray(offset, offset + length));
  const png = pngHeader.every((byte, index) => byte === header[index]);
  const jpeg = header[0] === 255 && header[1] === 216 && header[2] === 255;
  const webp = nameAt(0) === 'RIFF' && nameAt(8) === 'WEBP';
  const bmp = nameAt(0, 2) === 'BM';
  const avif = nameAt(4) === 'ftyp' && Array.from({ length: Math.floor((header.length - 8) / 4) }, (_, index) =>
    nameAt(8 + index * 4)).some(brand => brand === 'avif' || brand === 'avis');
  if (!(png || jpeg || webp || bmp || avif)) throw new Error('Choose a PNG, JPEG, WebP, AVIF or BMP image.');
  if (png && header.length >= 24) {
    const view = new DataView(header.buffer);
    validateDimensions(view.getUint32(16), view.getUint32(20));
  }
  try { return await createImageBitmap(file); }
  catch { throw new Error('This browser could not decode the selected image.'); }
}

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The browser could not allocate an image buffer.');
  return { canvas, ctx };
}

async function createSegmenter() {
  const simd = await FilesetResolver.isSimdSupported();
  const fileset = {
    wasmLoaderPath: new URL(simd ? simdLoader : portableLoader, location.href).href,
    wasmBinaryPath: new URL(simd ? simdBinary : portableBinary, location.href).href,
  };
  try {
    return await ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: new URL(model, location.href).href, delegate: 'CPU' },
      runningMode: 'IMAGE',
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    });
  } catch {
    throw new Error('Could not start the local model. This browser needs WebAssembly and WebGL2 support.');
  }
}

function cutoutMask(segmenter, input) {
  const label = segmenter.getLabels().indexOf('selfie');
  let matte;
  segmenter.segment(input, ({ confidenceMasks }) => {
    const mask = confidenceMasks?.[label];
    if (!mask) return;
    const { width, height } = mask;
    const raw = mask.getAsFloat32Array();
    const { canvas, ctx } = surface(width, height);
    const image = ctx.createImageData(width, height);
    let foreground = 0;
    for (let index = 0; index < raw.length; index++) {
      const alpha = raw[index];
      image.data[index * 4 + 3] = Math.round(alpha * 255);
      if (alpha >= .5) foreground++;
    }
    ctx.putImageData(image, 0, 0);
    matte = { canvas, detected: foreground >= width * height * .002 };
  });
  if (!matte) throw new Error('The local model did not return a person mask.');
  return matte;
}

async function extract(file, grayscale) {
  const image = await decodePhoto(file);
  let segmenter;
  try {
    const { width, height } = image;
    validateDimensions(width, height);
    const scale = Math.min(1, 768 / Math.max(width, height));
    const input = surface(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    input.ctx.imageSmoothingQuality = 'high';
    input.ctx.drawImage(image, 0, 0, input.canvas.width, input.canvas.height);
    segmenter = await createSegmenter();
    const { canvas: matte, detected } = cutoutMask(segmenter, input.canvas);
    const { canvas, ctx } = surface(width, height);
    ctx.drawImage(image, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(matte, 0, 0, width, height);
    if (grayscale) {
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, width, height);
    }
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('The browser could not encode this PNG.');
    return { blob, width, height, detected };
  } finally {
    image.close();
    segmenter?.close();
  }
}

window.addEventListener('message', async event => {
  if (event.source !== window.parent || event.origin !== location.origin || !event.ports[0]) return;
  const [port] = event.ports;
  try {
    const { file, grayscale } = event.data;
    if (!(file instanceof Blob) || !file.size || file.size > 32 * 1024 * 1024) {
      throw new Error('Choose a nonempty image up to 32 MiB.');
    }
    port.postMessage(await extract(file, grayscale === true));
  } catch (error) {
    port.postMessage({ error: error.message || String(error) });
  } finally {
    port.close();
  }
});
