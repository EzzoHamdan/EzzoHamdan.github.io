// Run with node scripts/paint-space.mjs to regenerate the sky's additive light maps.
// Baking the fractal dust and emission here keeps it out of the frame loop.
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';

const out = new URL('../public/space/', import.meta.url);
await mkdir(out, { recursive: true });
let seed = 9413;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const { exp, log, cos, sin, atan2, sqrt, floor, abs, PI } = Math;
const clamp = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => x * x * (3 - 2 * x);
const field = Float32Array.from({ length: 512 ** 2 }, () => random() * 2 - 1);
const at = (x, y) => field[(x & 511) + (y & 511) * 512];
function noise(x, y) {
  const i = floor(x),
    j = floor(y),
    a = ease(x - i),
    b = ease(y - j);
  return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
}
function turbulence(x, y, octaves = 7) {
  let sum = 0,
    gain = 0.48;
  for (let i = 0; i < octaves; i++) {
    sum += gain * noise(x, y);
    gain *= 0.64;
    [x, y] = [1.71 * x - 1.14 * y + 55, 1.14 * x + 1.71 * y + 31];
  }
  return sum;
}

// Unit radius corresponds to GALAXY_RADIUS in the flight renderer.
const discs = {
  sombrero: [-0.18, 0.166, 0, [1.06, 0.8, 0.52]],
  whirlpool: [0.25, 0.87, 0.24, [0.58, 0.62, 1.25]],
  triangulum: [0.5, 0.64, 0.33, [0.31, 0.87, 1.22]],
  andromeda: [-0.62, 0.3, 0.135, [0.52, 0.65, 1.28]],
  milkyway: [-0.35, 0.68, 0.2, [0.46, 0.63, 1.1]],
};
async function galaxy(name, [angle, tilt, pitch, color]) {
  seed = 135 + floor(tilt * 1000);
  const side = 1440;
  const data = new Uint8ClampedArray(side * side * 3);
  const broad = name === 'triangulum',
    ring = name === 'sombrero',
    pair = name === 'whirlpool';
  const size = pair ? 0.82 : 1;
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const u = ((i / side - 0.5) * 2.5) / size,
        v = ((j / side - 0.5) * 2.5) / size;
      const x = u * cos(angle) + v * sin(angle);
      const y = (v * cos(angle) - u * sin(angle)) / tilt;
      const r = sqrt(x * x + y * y);
      const h = sqrt(x * x + ((y * tilt) / 0.76) ** 2);
      if (!pair && h > 1.45 && r > 1.26) continue;
      const offset = (j * side + i) * 3;
      const fade = ease(clamp((1.24 / size - Math.max(abs(u), abs(v))) * 5));
      const add = (light, red, green, blue) => {
        const a = light * fade;
        data[offset] += red * a;
        data[offset + 1] += green * a;
        data[offset + 2] += blue * a;
      };
      const grain = 0.87 + random() * 0.26;
      const halo = (ring ? 267 : broad ? 24 : 90) * exp(-5.7 * h);
      const core = (ring ? 360 : broad ? 164 : 390) * exp(-(ring ? 11 : 17) * h) + 480 * exp(-62 * h);
      let occlusion = 1;
      if (r < 1.3) {
        const angle = atan2(y, x);
        const tx = x * 12 + 10,
          ty = y * 12 + 7;
        const gas = turbulence(tx, ty);
        const clumps = turbulence(tx * 5 + gas, ty * 5 - gas, 5);
        const ripple = (0.24 * gas + 0.068 * clumps) * (broad ? 2 : 1);
        const a = angle - log(r + 0.023) / (pitch || 1) - (pair ? 2.8 * PI : 2.4 * PI) + ripple;
        const arm = ring ? 0.42 + 0.26 * cos(38 * r + gas * 3) : cos(2 * a);
        const main = exp((arm - 1) * (broad ? 2 : 3.6));
        const branch = ring ? 0.2 : 0.39 * exp((cos(4 * a - 1 + 2 * gas) - 1) * 2.2);
        const mask = ease(clamp((1.16 - r + ripple * 0.46) / 0.45)) * ease(clamp(r * 7));
        const bands = (0.2 + 1.13 * main + branch) * mask;
        const lane = ring
          ? exp(-((r - 0.75 - 0.035 * gas) ** 2) * 63) * clamp(y * 9)
          : exp((cos(2 * a - 0.58 + clumps * 0.23) - 1) * 6) * (tilt < 0.4 ? 0.75 : 0.5);
        occlusion = 1 - ease(clamp(r * 5 - 0.6)) * clamp(lane * (1.06 + gas + clumps * 0.7) * 0.93);
        const haze = 48 * bands * exp(0.67 * gas) * grain * (1.35 - 0.6 * r);
        const knots = bands * exp(gas * 1.38 + clumps * 1.2) * (0.5 + random() ** 3 * 1.3);
        const sparkle = random() ** 24 * 162 * knots;
        const pink = (ring ? 0 : 75) * knots * clamp((noise(tx * 7, ty * 7) - 0.5) * 4);
        const light = (haze + 40 * knots + sparkle) * occlusion;
        add(light, ...color);
        add(pink, 1, 0.16, 0.38);
        add(sparkle * occlusion, 0.72, 0.75, 0.7);
        add(55 * exp(-3 * r) * grain * occlusion, 1, 0.76, 0.55);
      }
      add((halo + core) * grain * occlusion, 1, 0.78, 0.55);
      if (pair) {
        const d = sqrt((x + 0.98) ** 2 + (y - 0.68) ** 2);
        add((150 * exp(-10 * d) + 460 * exp(-44 * d)) * grain, 1, 0.8, 0.59);
      }
      if (name === 'andromeda') {
        add(
          235 * exp(-40 * Math.hypot(u - 0.18, v - 0.13)) + 155 * exp(-20 * Math.hypot(u + 0.39, v + 0.51)),
          1,
          0.85,
          0.69,
        );
      }
    }
  await save(name, data, side);
}

// Turbulent clouds at two different scales. The worker flies through these
// with independently projected layers of stellar nurseries and dust.
async function clouds() {
  const side = 1536;
  const data = new Uint8ClampedArray(side * side * 3);
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const x = (i / side - 0.5) * 5,
        y = (j / side - 0.5) * 5;
      const q = turbulence(x + 14, y + 3);
      const p = turbulence(x + 21, y + 17);
      const u = x + 0.68 * q,
        v = y + 0.65 * p;
      const f = turbulence(u * 2 + 24, v * 2 + 32, 9);
      const d = turbulence(u * 5 + 2 + f, v * 5, 7);
      const filaments = exp(-abs(f + 0.22 * q) * 13);
      const mask = ease(clamp((2.49 - sqrt(x * x + y * y)) * 1.4));
      const opacity = mask * (0.4 + 0.6 * clamp(1 - d * 1.5)) * (0.78 + random() * 0.37);
      const k = opacity * (0.3 + filaments) * exp(f * 1.85 + 0.6 * d);
      const warm = clamp(0.28 + q * 0.9 + f * 0.5);
      const o = 3 * (j * side + i);
      data[o] = k * (41 + 115 * warm);
      data[o + 1] = k * (71 - 12 * warm);
      data[o + 2] = k * (159 - 32 * warm);
    }
  await save('veil', data, side);
}

async function save(name, data, side) {
  const img = sharp(data, { raw: { width: side, height: side, channels: 3 } });
  const file = new URL(name + '.webp', out);
  await img.webp({ quality: 89, effort: 6 }).toFile(file.pathname);
}
for (const entry of Object.entries(discs)) await galaxy(...entry);
await clouds();
