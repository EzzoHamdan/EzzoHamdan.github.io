// Run with node scripts/paint-reading-sky.mjs. Two continuous exposures, from the
// moonrise to Amman. Bake the wisps, dust lanes and unresolved starlight offline.
import sharp from 'sharp';

const { sin, cos, exp, abs, floor, sqrt } = Math;
const size = 864,
  height = 4 * size;
let seed = 1478;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const grid = Float32Array.from({ length: 512 * 512 }, () => random() * 2 - 1);
const at = (x, y) => grid[(x & 511) + (y & 511) * 512];
const ease = (x) => x * x * (3 - 2 * x);
const clamp = (x) => Math.max(0, Math.min(1, x));
const bell = (x) => exp(-x * x);
function noise(x, y) {
  const i = floor(x),
    j = floor(y),
    u = ease(x - i),
    v = ease(y - j);
  return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
}
function clouds(x, y, n) {
  let value = 0,
    gain = 0.52;
  for (let i = 0; i < n; i++) {
    value += gain * noise(x, y);
    gain *= 0.59;
    const u = 1.73 * x - 1.12 * y + 53;
    y = 1.12 * x + 1.73 * y + 87;
    x = u;
  }
  return value;
}

// Distance inward from the edge, height, falloff in each direction, light, RGB.
const left = [
  [0.08, 0.34, 0.37, 0.45, 0.64, 63, 116, 250],
  [0.19, 1.02, 0.37, 0.44, 1.2, 63, 127, 255],
  [0.04, 1.46, 0.29, 0.44, 1.4, 177, 93, 243],
  [0.25, 1.77, 0.28, 0.24, 0.74, 255, 98, 119],
  [0.02, 2.14, 0.46, 0.42, 0.53, 120, 93, 229],
  [0.18, 2.67, 0.4, 0.52, 1.19, 43, 168, 227],
  [0.04, 3.13, 0.29, 0.39, 0.89, 43, 99, 255],
  [0.18, 3.67, 0.4, 0.55, 1.15, 93, 128, 254],
];
const right = [
  [0.08, 0.32, 0.49, 0.44, 1.15, 62, 92, 242],
  [0.23, 0.66, 0.28, 0.27, 1.36, 62, 182, 255],
  [0.06, 0.85, 0.34, 0.31, 1.1, 152, 111, 249],
  [0.18, 1.48, 0.45, 0.53, 0.67, 55, 115, 224],
  [0.06, 2, 0.38, 0.33, 1.18, 253, 121, 90],
  [0.2, 2.34, 0.34, 0.44, 1.28, 246, 172, 90],
  [0.09, 2.95, 0.46, 0.46, 1.25, 92, 96, 255],
  [0.25, 3.32, 0.37, 0.26, 1.28, 143, 117, 255],
  [0.04, 3.71, 0.46, 0.33, 0.8, 80, 172, 255],
];

async function expose(name, regions, offset, beacons) {
  const data = new Float32Array(size * height * 3);
  for (let j = 0; j < height; j++) {
    const y = j / size;
    for (let i = 0; i < size; i++) {
      const x = i / size;
      const k = (j * size + i) * 3;
      // Warp the front of a gas sheet twice. Light catches the thin ridges of
      // the folds. A cooler, separate field of dust cuts across the hot gas.
      const u = 3.4 * x + offset,
        v = y * 2.7 + 33;
      const p = clouds(u, v, 7),
        q = clouds(u + 61, v + 41, 7);
      const a = u + 0.82 * q,
        b = v + 0.76 * p;
      const f = clouds(a * 2.2, b * 2.2, 8);
      const g = clouds(a * 5 - f, b * 4 + f, 7);
      const grain = clouds(u * 27 + g, v * 27 - f, 5);
      const center = 0.11 + 0.15 * sin(5 * y + offset) + 0.12 * cos(8 * y - offset);
      const d = x - center + 0.22 * p + 0.17 * q + 0.094 * f + 0.035 * g + 0.009 * grain;
      const dust = 0.24 + 0.76 * ease(clamp(0.65 + 1.65 * clouds(a + 14, b - 16, 7) + 0.47 * f));
      const diffuse = 0.11 * bell(d * 2.9) + 0.22 * bell(d * 6);
      const folds = 0.43 * bell(d * 15) + 0.46 * bell(d * 54) + 0.16 * bell((d + 0.05 + 0.018 * f) * 80);
      const light =
        (0.035 + (diffuse + folds) * dust * (1.15 + f + g * 0.56 + grain * 0.55)) * (0.87 + random() * 0.26);
      for (const [cx, cy, w, h, power, r, green, blue] of regions) {
        const l = power * bell((x - cx + 0.15 * q) / w) * bell((y - cy + 0.12 * p) / h) * light;
        data[k] += l * r;
        data[k + 1] += l * green;
        data[k + 2] += l * blue;
      }
    }
  }

  // Fine grains and young clusters with a few long, tapered diffraction spikes.
  function point(x, y, power, radius, spike, rgb) {
    const reach = Math.ceil(Math.max(radius * 3, spike));
    const cx = Math.round(x),
      cy = Math.round(y);
    for (let j = Math.max(0, cy - reach); j <= Math.min(height - 1, cy + reach); j++) {
      for (let i = Math.max(0, cx - reach); i <= Math.min(size - 1, cx + reach); i++) {
        const dx = i - x,
          dy = j - y,
          dist = sqrt(dx * dx + dy * dy);
        const beam = spike ? exp(-Math.min(abs(dx), abs(dy)) * 1.5) * clamp(1 - dist / spike) ** 3 : 0;
        const l = power * (bell(dist / radius) + 1.35 * beam);
        const k = 3 * (j * size + i);
        for (let c = 0; c < 3; c++) data[k + c] += l * rgb[c];
      }
    }
  }
  const colors = [
    [0.53, 0.76, 1],
    [0.82, 0.88, 1],
    [1, 0.81, 0.6],
  ];
  for (let n = 0; n < 48000; n++) {
    const x = random() * size,
      y = random() * height;
    const mass = random() ** 8;
    const richness = data[(floor(y) * size + floor(x)) * 3 + 2];
    const intensity = (8 + mass * 111) * (0.55 + Math.min(1, richness / 95));
    point(x, y, intensity, 0.48 + mass * 0.61, 0, colors[n % 3]);
  }
  for (const [u, v, s, tint] of beacons) {
    const x = u * size,
      y = v * size,
      color = colors[tint];
    for (let i = 0; i < 380 * s; i++) {
      const a = random() * 6.283,
        d = random() ** 0.65 * s * 95;
      point(x + cos(a) * d, y + sin(a) * d, 138 * random(), 0.85, 0, color);
    }
    point(x, y, 35, 49 * s, 0, color);
    point(x, y, 89, 12 * s, 0, color);
    point(x, y, 199, 4 * s, 78 * s, color);
    point(x, y, 310, 2.1 * s, 0, [1, 1, 1]);
  }
  const pixels = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i++) {
    const x = (floor(i / 3) % size) / size;
    pixels[i] = data[i] * ease(clamp((1 - x) / 0.54));
  }
  await sharp(pixels, { raw: { width: size, height, channels: 3 } })
    .webp({ quality: 91 })
    .toFile('public/space/' + name + '.webp');
}
await expose('reading-west', left, 10, [
  [0.14, 0.42, 0.56, 2],
  [0.24, 0.92, 0.7, 0],
  [0.127, 1.34, 1.22, 1],
  [0.18, 1.4, 0.41, 2],
  [0.34, 1.73, 0.6, 2],
  [0.13, 2.22, 0.57, 1],
  [0.22, 2.65, 1.1, 0],
  [0.09, 3.24, 0.76, 2],
  [0.19, 3.62, 0.7, 0],
]);
await expose('reading-east', right, 36, [
  [0.19, 0.57, 1.2, 0],
  [0.116, 0.64, 0.5, 1],
  [0.27, 1.07, 0.45, 2],
  [0.095, 1.52, 0.68, 0],
  [0.19, 1.99, 0.86, 2],
  [0.09, 2.35, 1.22, 2],
  [0.26, 2.58, 0.5, 0],
  [0.21, 3.19, 1.05, 1],
  [0.1, 3.68, 0.68, 2],
]);

// One small, translucent-looking wisp for the nearer layer. No baked stars:
// it can drift across the distant clouds without carrying their lights along.
const side = 512;
const mist = new Uint8ClampedArray(side * side * 3);
for (let j = 0; j < side; j++) {
  for (let i = 0; i < side; i++) {
    const x = i / side - 0.5,
      y = j / side - 0.5;
    const u = x * 3 + 52,
      v = y * 4 + 16;
    const p = clouds(u, v, 7),
      q = clouds(u - 7, v + 15, 7);
    const f = clouds(2 * u + q, 2 * v + p, 6);
    const g = clouds(4 * u - f, 5 * v + q, 6);
    const d = x + 0.18 * sin(7 * y) + p * 0.32 + q * 0.19 + f * 0.085 + g * 0.04;
    const falloff = ease(clamp(1 - 4 * (x * x + y * y)));
    const gas = 0.35 * bell(d * 6) + 0.55 * bell(d * 18) + 0.46 * bell((d + 0.04 * g) * 63);
    const a = falloff * (0.1 + gas) * Math.max(0, 0.84 + q + f + g * 0.55);
    const k = 3 * (j * side + i);
    mist[k] = 128 * a;
    mist[k + 1] = 166 * a;
    mist[k + 2] = 247 * a;
  }
}
await sharp(mist, { raw: { width: side, height: side, channels: 3 } })
  .webp({ quality: 89 })
  .toFile('public/space/reading-wisp.webp');
