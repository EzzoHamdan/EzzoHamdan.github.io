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
  triangulum: [0.5, 0.64, 0.33, [0.31, 0.87, 1.22]],
  andromeda: [-0.62, 0.3, 0.135, [0.52, 0.65, 1.28]],
  milkyway: [-0.35, 0.68, 0.2, [0.46, 0.63, 1.1]],
};
async function galaxy(name, [angle, tilt, pitch, color]) {
  seed = 135 + floor(tilt * 1000);
  const side = 1440;
  const data = new Uint8ClampedArray(side * side * 3);
  const broad = name === 'triangulum',
    ring = name === 'sombrero';
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const u = (i / side - 0.5) * 2.5,
        v = (j / side - 0.5) * 2.5;
      const x = u * cos(angle) + v * sin(angle);
      const y = (v * cos(angle) - u * sin(angle)) / tilt;
      const r = sqrt(x * x + y * y);
      const h = sqrt(x * x + ((y * tilt) / 0.76) ** 2);
      if (h > 1.45 && r > 1.26) continue;
      const offset = (j * side + i) * 3;
      const fade = ease(clamp((1.24 - Math.max(abs(u), abs(v))) * 5));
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
        const a = angle - log(r + 0.023) / (pitch || 1) - 2.4 * PI + ripple;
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

// M82, an edge-on starburst. Sample the outflow in expanding coordinates
// so the same filament can be followed from the nucleus into either lobe.
async function cigar() {
  seed = 82;
  const side = 1600, angle = 0.43;
  const data = new Uint8ClampedArray(side * side * 3);
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const u = (i / side - 0.5) * 2.5, v = (j / side - 0.5) * 2.5;
      const x = u * cos(angle) + v * sin(angle), y = v * cos(angle) - u * sin(angle);
      const z = abs(y), d = abs(x);
      if (z > 1.1 || d > 1.22) continue;
      const fade = ease(clamp((1.22 - Math.max(abs(u), abs(v), d)) * 4));
      const gas = turbulence(8*x+23, 9*y+6);
      const dust = turbulence(29*x+gas, 44*y+gas);
      const knots = turbulence(130*x+dust, 128*y-gas, 4);
      const grain = random();
      const lane = abs(y + .016 * gas + .012 * dust + .03 * sin(5*x));
      const body = Math.hypot(x, 5 * lane);
      const old = 100 * exp(-3.4 * Math.hypot(x, 2.8*y)) * (.68 + grain*.62);
      const young = 152 * exp(-2.8 * body + .66 * gas + .65 * dust + .54 * knots)
        * (.39 + 1.45 * grain ** 3 + 6 * grain ** 34);
      const burst = 315 * exp(-6.6 * body + .9 * dust + .36 * knots);
      const absorption = 1 - .91 * ease(clamp(.27 + gas * .92 - .87 * dust + .24 * knots))
        * exp(-7 * lane);
      const disc = (old + young + burst) * absorption;
      const windX = (x + .042 * gas + .013 * dust + .12*y) / (.13 + .51*z);
      const threads = turbulence(10*windX, y*4+21) + .52*turbulence(35*windX, y*13);
      const cone = exp(-1.32 * windX**2) + .55 * exp(-13 * (abs(windX)-.78)**2);
      const outflow = 139 * cone * exp(-3.35*z + 1.42*threads + .6*gas + .76*dust + .45*knots)
        * ease(clamp((1.07-z)*3)) * (.71 + grain*.53);
      const embers = 100 * exp(-5*body + 1.5*knots) * clamp(.05 + .8*dust);
      const offset = (j * side + i) * 3;
      data[offset] = (disc * .81 + burst*.26 + outflow + embers) * fade;
      data[offset+1] = (disc * .88 + burst*.12 + outflow*.145 + embers*.26) * fade;
      data[offset+2] = (disc * 1.13 + outflow*.34 + embers*.16) * fade;
    }
  await save('cigar', data, side);
}

// An additive portrait of the Sun. Map the turbulence over a sphere so
// granulation foreshortens at the limb. The outer field follows radial
// streamers and arches with both feet on the surface.
async function sun() {
  const side = 1024;
  const data = new Uint8ClampedArray(side * side * 3);
  const arcs = [
    [-2.42, 0.19, 0.26],
    [-1.12, 0.09, 0.08],
    [-0.28, 0.13, 0.15],
    [0.94, 0.23, 0.19],
    [2.74, 0.07, 0.13],
  ];
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const x = (i / side - 0.5) * 6;
      const y = (j / side - 0.5) * 6;
      const r = Math.hypot(x, y);
      if (r >= 3) continue;
      const o = (j * side + i) * 3;
      const z = sqrt(Math.max(0, 1 - r * r));
      const a = atan2(y, x);
      const u = x / (1 + z),
        v = y / (1 + z);
      const flow = turbulence(6 * u + 7, 6 * v + 19, 5);
      const lane = turbulence(24 * u + flow * 4, 24 * v + flow * 2, 5);
      const edge = r - 1 - lane * 0.009;
      if (edge < 0) {
        const grain = turbulence(105 * u + lane * 3, 105 * v + lane * 2, 4);
        const cells = turbulence(40 * u - lane, 40 * v + grain, 3);
        const heat = clamp(0.65 + flow * 0.36 + lane * 0.36 + grain * 0.53 + cells * 0.29);
        const spot = ease(clamp((-flow - 0.42) * 4)) * ease(clamp((-lane + 0.2) * 3));
        const plasma = clamp(heat * (0.66 + 0.34 * z) - 0.45 * spot);
        data[o] = 248 + 22 * plasma - 95 * spot;
        data[o + 1] = 66 + 177 * plasma;
        data[o + 2] = 7 + 115 * plasma ** 2;
      } else {
        const wind = turbulence((x / r) * 9, (y / r) * 9, 4);
        const filaments = turbulence((x / r) * 64 + wind * edge * 13, (y / r) * 64 - 2 * edge, 4);
        const rays = exp(wind * 2 + filaments * 1.65);
        let light = (155 * exp(-edge * 22) + 42 * exp(-edge * 4.8) + 9 * exp(-edge * 1.3)) * rays;
        for (const [angle, width, height] of arcs) {
          const dx = (a - angle) / width;
          if (abs(dx) > 1.2) continue;
          const loop = Math.hypot(dx, edge / height) + lane * 0.11;
          light += (160 * exp(-abs(loop - 1) * 21) + 55 * exp(-abs(loop - 0.86) * 12)) * exp(0.96 * lane);
        }
        light *= ease(clamp(3 - r));
        data[o] = light;
        data[o + 1] = light * 0.39;
        data[o + 2] = light * 0.095;
      }
    }
  await save('sun', data, side);
}

async function save(name, data, side) {
  const img = sharp(data, { raw: { width: side, height: side, channels: 3 } });
  const file = new URL(name + '.webp', out);
  await img.webp({ quality: 89, effort: 6 }).toFile(file.pathname);
}
for (const entry of Object.entries(discs)) await galaxy(...entry);
await sun();
await cigar();
