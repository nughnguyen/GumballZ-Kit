// Fit a lighting gradient to the unpainted rim. Reweight large residuals so a
// bit of shadow or a nearby contrasting object cannot streak across the hole.
function fitBackground(samples, data, width, cx, cy) {
  const weights = new Float64Array(samples.length).fill(1);
  const errors = new Float64Array(samples.length);
  const planes = [];
  let scale;
  for (let pass = 0; pass < 5; pass++) {
    let mass = 0,
      mx = 0,
      my = 0;
    for (let k = 0; k < samples.length; k++) {
      const i = samples[k],
        weight = weights[k];
      mass += weight;
      mx += weight * ((i % width) - cx);
      my += weight * (Math.floor(i / width) - cy);
    }
    mx /= mass;
    my /= mass;
    for (let c = 0; c < 4; c++) {
      let xx = 0,
        xy = 0,
        yy = 0,
        xv = 0,
        yv = 0,
        sum = 0;
      for (let k = 0; k < samples.length; k++) {
        const i = samples[k],
          w = weights[k],
          v = data[i * 4 + c];
        const x = (i % width) - cx - mx,
          y = Math.floor(i / width) - cy - my;
        xx += w * x * x;
        xy += w * x * y;
        yy += w * y * y;
        xv += w * x * v;
        yv += w * y * v;
        sum += w * v;
      }
      // A one-sided rim (e.g. at the edge of a photo) may constrain only one axis.
      const ridge = Math.max(1, xx + yy) * 1e-6;
      xx += ridge;
      yy += ridge;
      const det = xx * yy - xy * xy;
      const a = (xv * yy - yv * xy) / det,
        b = (yv * xx - xv * xy) / det;
      planes[c] = [sum / mass - a * mx - b * my, a, b];
    }
    for (let k = 0; k < samples.length; k++) {
      const i = samples[k],
        x = (i % width) - cx,
        y = Math.floor(i / width) - cy;
      let error = 0;
      for (let c = 0; c < 4; c++) {
        const [v, a, b] = planes[c];
        error = Math.max(error, Math.abs(data[4 * i + c] - v - a * x - b * y));
      }
      errors[k] = error;
    }
    scale = Math.max(1, errors.slice().sort()[Math.floor(errors.length / 2)]);
    for (let k = 0; k < samples.length; k++) weights[k] = 1 / (1 + (errors[k] / (2.5 * scale)) ** 4);
  }
  return { planes, scale };
}

// Use a single translation per selection to preserve the direction of fine
// grain. Score a bounded sample of each candidate against the fitted surface.
function textureOffset(image, mask, pixels, cx, cy, dx, dy, planes) {
  const { width, height, data } = image;
  let best = Infinity,
    offset = 0;
  for (const distance of [1, 1.5, 2]) {
    for (let step = 0; step < 16; step++) {
      const angle = (step * Math.PI) / 8;
      const u = Math.round(dx * distance * Math.cos(angle)),
        v = Math.round(dy * distance * Math.sin(angle));
      if (cx + u < dx / 2 || cx + u >= width - dx / 2 || cy + v < dy / 2 || cy + v >= height - dy / 2) continue;
      const shift = u + width * v;
      let score = 0;
      for (let k = 0; k < pixels.length; k += Math.ceil(pixels.length / 256)) {
        const i = pixels[k],
          j = i + shift;
        if (mask[4 * j + 3]) {
          score = Infinity;
          break;
        }
        const x = (i % width) - cx,
          y = Math.floor(i / width) - cy;
        for (let c = 0; c < 4; c++) {
          const [base, a, b] = planes[c];
          score += (data[j * 4 + c] - base - a * x - b * y) ** 2;
        }
        if (score >= best) break;
      }
      if (score < best) {
        best = score;
        offset = shift;
      }
    }
  }
  return offset;
}

// Diffuse the boundary error into the selection to soften the seam.
// Limit the correction to a narrow inner band, even for very large masks.
function blendRim(image, mask, pixels, planes, cx, cy, scale, index) {
  const { width, height, data } = image;
  let length = 0;
  // Breadth-first distance from the rim, storing only pixels in the band.
  const band = [];
  function add(i) {
    if (mask[4 * i + 3] && !index[i]) {
      band.push(i);
      index[i] = band.length;
    }
  }
  for (const i of pixels) {
    if (
      (i % width && !mask[4 * i - 1]) ||
      ((i % width) + 1 < width && !mask[4 * i + 7]) ||
      (i >= width && !mask[4 * (i - width) + 3]) ||
      (i + width < width && !mask[4 * (i + width) + 3])
    )
      add(i);
  }
  for (let d = 1; d < 12; d++) {
    const end = band.length;
    for (; length < end; length++) {
      const i = band[length];
      if (i % width) add(i - 1);
      if ((i % width) + 1 < width) add(i + 1);
      if (i >= width) add(i - width);
      if (i + width < width) add(i + width);
    }
    if (end === band.length) break;
  }
  const adjacent = new Int32Array(band.length * 4);
  const boundary = new Float32Array(band.length);
  const values = new Float32Array(band.length + 1);
  const limit = Math.max(8, scale * 4);
  for (let k = 0; k < band.length; k++) {
    const i = band[k];
    adjacent[4 * k] = i % width ? i - 1 : i;
    adjacent[4 * k + 1] = (i % width) + 1 < width ? i + 1 : i;
    adjacent[4 * k + 2] = i >= width ? i - width : i;
    adjacent[4 * k + 3] = i + width < width ? i + width : i;
  }
  for (let c = 0; c < 4; c++) {
    const [v, a, b] = planes[c];
    values.fill(0);
    for (let k = 0; k < band.length; k++) {
      let sum = 0;
      for (let l = k * 4; l < k * 4 + 4; l++) {
        const j = adjacent[l];
        if (!mask[4 * j + 3]) {
          const error = data[4 * j + c] - v - a * ((j % width) - cx) - b * (Math.floor(j / width) - cy);
          sum += Math.max(-limit, Math.min(limit, error));
        }
      }
      boundary[k] = sum;
    }
    for (let pass = 0; pass < 24; pass++) {
      for (let k = 0; k < band.length; k++) {
        const p = 4 * k;
        values[k + 1] =
          (boundary[k] +
            values[index[adjacent[p]]] +
            values[index[adjacent[p + 1]]] +
            values[index[adjacent[p + 2]]] +
            values[index[adjacent[p + 3]]]) /
          4;
      }
    }
    for (let k = 0; k < band.length; k++) data[4 * band[k] + c] += values[k + 1];
  }
  for (const i of band) index[i] = 0;
}

function repair(image, mask, pixels, rim, left, top, right, bottom, index) {
  const { width, data } = image;
  const cx = (left + right) / 2,
    cy = (top + bottom) / 2;
  // Spread samples beyond the immediate boundary to avoid fitting an object's
  // cast shadow. Every sample is checked against the entire original mask.
  const samples = [];
  const radius = Math.min(20, Math.ceil(Math.sqrt(pixels.length) / 6));
  const stride = Math.max(1, Math.ceil(rim.length / 1024));
  for (let k = 0; k < rim.length; k += stride) {
    const i = rim[k],
      x = i % width,
      y = Math.floor(i / width);
    samples.push(i);
    for (let d = 1; d <= 4; d++) {
      const r = Math.ceil((radius * d) / 4);
      if (x >= r && !mask[4 * (i - r) + 3]) samples.push(i - r);
      if (x + r < width && !mask[4 * (i + r) + 3]) samples.push(i + r);
      if (y >= r && !mask[4 * (i - r * width) + 3]) samples.push(i - r * width);
      if (y + r < image.height && !mask[4 * (i + r * width) + 3]) samples.push(i + r * width);
    }
  }
  const { planes, scale } = fitBackground(samples, data, width, cx, cy);
  const shift =
    scale > 1 && pixels.length >= 16
      ? textureOffset(image, mask, pixels, cx, cy, right - left + 9, bottom - top + 9, planes)
      : 0;
  const taps = [-3, 3, -3 * width, 3 * width, -2 * width - 2, -2 * width + 2, 2 * width - 2, 2 * width + 2];
  const limit = 2.5 * scale;
  for (const i of pixels) {
    const x = (i % width) - cx,
      y = Math.floor(i / width) - cy;
    const j = i + shift;
    const usable = shift && !mask[4 * j + 3] && taps.every((d) => !mask[4 * (j + d) + 3]);
    for (let c = 0; c < 4; c++) {
      const [base, a, b] = planes[c];
      let value = base + a * x + b * y;
      if (usable && c < 3) {
        let local = 0;
        for (const d of taps) local += data[4 * (j + d) + c];
        const detail = data[4 * j + c] - local / taps.length;
        value += Math.min(limit, Math.max(-limit, detail));
      }
      data[4 * i + c] = value;
    }
  }
  blendRim(image, mask, pixels, planes, cx, cy, scale, index);
}

export function fillMask(image, mask) {
  const { width, height } = image;
  const size = width * height;
  let count = 0;
  for (let i = 0; i < size; i++) if (mask[i * 4 + 3]) count++;
  if (!count || count === size)
    throw new Error('Paint over the object and leave some surrounding pixels uncovered.');
  const index = new Uint32Array(size);
  const visited = new Uint8Array(size);
  const queue = new Uint32Array(count);
  const rim = [];
  let tail;
  function visit(i) {
    if (mask[4 * i + 3]) {
      if (!visited[i]) {
        visited[i] = 1;
        queue[tail++] = i;
      }
    } else rim.push(i);
  }
  for (let start = 0; start < size; start++) {
    if (visited[start] || !mask[4 * start + 3]) continue;
    tail = 0;
    rim.length = 0;
    visit(start);
    let left = width,
      right = 0,
      top = height,
      bottom = 0;
    for (let head = 0; head < tail; head++) {
      const i = queue[head],
        x = i % width,
        y = Math.floor(i / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      if (x) visit(i - 1);
      if (x + 1 < width) visit(i + 1);
      if (y) visit(i - width);
      if (y + 1 < height) visit(i + width);
    }
    repair(image, mask, queue.subarray(0, tail), rim, left, top, right, bottom, index);
  }
}
