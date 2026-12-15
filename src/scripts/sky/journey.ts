/**
 * The sky for the galaxy journey (wide screens with motion allowed; see src/scripts/journey.ts for
 * the page side). Runs in the same Web Worker as the dome, on the same canvas.
 *
 * Scrolling flies a camera straight ahead through space, in one direction only: forward. No pans,
 * no rolls, so fast scrolling reads as faster flight, never as a camera swinging around.
 * - The beginning (GENESIS, `drawGenesis`, `drawDust`): the hero is pitch black, the void before
 *   anything existed. As soon as the page moves, a small light appears in it and swells while the
 *   hero leaves; then the Big Bang, a new universe of stars and galaxies expanding out of it, and
 *   a passage through its dust and gas before the flight goes on.
 * - The field: real stars (the sky over Amman tonight, each given a depth) and generated ones, at
 *   depths up to FAR focal lengths, recycled endlessly, so the flight never runs out of stars.
 * - Galaxies: each section flies toward one (DESTINATIONS), farthest first so the whole flight is a
 *   return home, seen far away behind its title, growing as its content is read, and passed close
 *   by on the way to the next. Its color tints the space around it.
 * - Warp: stars stretch into short streaks only while the camera is actually moving fast, which
 *   happens only on a fast scroll or a jump, never while the reader stops to read.
 * - Homecoming (`drawHome`): after the last stop, a powers-of-ten dive home, one stage per leg of
 *   scroll: the Milky Way, centered on where the Sun is in it; the Solar System, planets where they
 *   really are; Earth, turned to Amman and lit for this moment, so Amman sits on its real side:
 *   day, night or the line between. Then Amman itself at its real time of day (astro.ts::daylight):
 *   night, dawn or dusk with shooting stars, some falling behind the skyline; a blue sky by day.
 *
 * The camera's position comes from the page every frame (`camera`), already eased, so the stars and
 * the text planes the page moves with CSS share one camera and one focal length.
 */
import { daylight, LOOKS, now as clockNow, night, siderealTime, solarSystem, type Daylight, type Look } from './astro';
import { camera as skyCamera, starColor, starMag, stars } from './catalog';
import { asteroidBelt, drawPlanet, drawSun, labels, type Planet } from './solar';
import { createGlobe, loadEarthPhotos } from './earth';
import { createGalaxyDust } from './galaxy-dust';
import { createNebula } from './nebula';
import EARTH_DAY from '../../assets/earth/day.jpg?url';
import EARTH_NIGHT from '../../assets/earth/night.jpg?url';
import { createMeteors, DAY_METEOR_DIM, DAY_METEORS } from './meteors';
import { CLEAR_SKY, createWeatherSky, veilOf, weatherSky, type SkyWeather } from './weather';
import { GENESIS } from './genesis';
import { GALAXY_RADIUS, MW, paintGalaxy, SPRITE, SUN_IN_MILKY_WAY, type GalaxyKind } from './galaxies';

export type JourneyMessage =
  | {
      type: 'init';
      canvas?: OffscreenCanvas;
      mode: 'journey';
      dust: boolean;
      lang: 'en' | 'ar';
      width: number;
      height: number;
      dpr: number;
      reducedMotion: boolean;
      /** The page clock's offset from real time (astro.ts::now). */
      clockOffset: number;
    }
  | { type: 'resize'; width: number; height: number; dpr: number }
  /**
   * The route: focal length in pixels (the CSS perspective of the text planes), camera travel per
   * stop, the vanishing point's height, and the stops each section spans.
   */
  | { type: 'route'; compact?: boolean; focal: number; stride: number; cy: number; legs: { id: string; first: number; last: number }[] }
  /**
   * The camera now: distance travelled, its speed (per second), the position along the route in
   * stops, the homecoming's progress in stages (0 at the last stop, 1 the Milky Way, 2 the Sun,
   * 3 the Earth; negative before), how far the final landing has come (0..1), and where the
   * skyline's far hills are, and where the contact text ends (`textY`).
   */
  | { type: 'camera'; z: number; speed: number; u: number; home: number; end: number; horizonY: number; textY: number }
  | { type: 'dust-move'; x: number; y: number }
  | { type: 'dust-leave' }
  /** Where the mouse leans the view, -1..1 each way, eased by the page. */
  | { type: 'lean'; x: number; y: number }
  | { type: 'motion'; reduced: boolean }
  | { type: 'visible'; visible: boolean }
  | { type: 'wish'; x: number; y: number }
  /** Amman's weather for this half of the day (sky/weather.ts), for the end of the page. */
  | ({ type: 'weather' } & SkyWeather);

type Canvas = HTMLCanvasElement | OffscreenCanvas;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const STAR_COLORS = ['#b4c6ff', '#f2f4ff', '#fff3df', '#ffd3a3'];
/** The star field's depth range, in focal lengths. */
const NEAR = 0.2;
const FAR = 30;
const GENERATED = 3800;
/** Faintest apparent magnitude drawn. */
const LIMIT = 6.6;
/** Exposure for warp streaks, in seconds of travel, and their longest length in pixels. */
const EXPOSURE = 0.055;
const MAX_STREAK = 135;

/** Each section's destination, the side of the route it lies on and the color of its space. */
// Farthest first, so the journey is a return home (distances in journey.ts::DISTANCE)
// Bearing and inclination match the baked discs in scripts/paint-space.mjs.
const DESTINATIONS: Record<string, Pick<Galaxy, 'kind' | 'east' | 'south' | 'angle' | 'tilt' | 'tint'>> = {
  about: { kind: 'sombrero', angle: -0.18, tilt: 0.166, east: 0.21, south: -0.05, tint: [198, 126, 32] },
  experience: { kind: 'cigar', angle: 0.43, tilt: 0.21, east: -0.17, south: -0.225, tint: [202, 38, 78] },
  projects: { kind: 'triangulum', angle: 0.5, tilt: 0.64, east: 0.18, south: -0.22, tint: [17, 144, 168] },
  education: { kind: 'andromeda', angle: -0.62, tilt: 0.3, east: -0.175, south: 0.07, tint: [92, 74, 178] },
};
/** How much each stage of the homecoming zooms in on the next. */
const ZOOM = 14;
/** The Solar System seen from a little above the plane of the planets. */
const ECLIPTIC_TILT = 0.525;
/**
 * How fast the blast's flash may brighten and fade, per second, so scrolling back and forth over
 * it can't strobe.
 */
const FLASH_RISE = 3.2;
const FLASH_FALL = 5;
/** The blast's sparks: direction, speed (in half screen diagonals), width, brightness, color. */
const SPARK_COLORS = ['#fffaf0', '#ffe2a8', '#ffb070', '#ff8a5c'];
const SPARKS = Array.from({ length: 150 }, () => ({
  angle: Math.random() * Math.PI * 2,
  speed: 0.25 + 1.2 * Math.random() ** 1.5,
  size: 0.8 + 1.6 * Math.random(),
  bright: 0.4 + 0.6 * Math.random(),
  color: Math.floor(Math.random() * SPARK_COLORS.length),
}));

// Sky colors, [top, bottom]: open space
const SPACE = [[3, 4, 12], [7, 9, 22]];
// Coming home, by Amman's look right now (astro.ts::daylight): descending through the air, then
// landed. By day the top stays a deep blue, so the contact text over it reads as well as at night
const DESCENT: Record<Look, number[][]> = {
  night: [[8, 12, 30], [32, 28, 62]],
  dawn: [[10, 14, 34], [58, 40, 74]],
  day: [[14, 30, 72], [52, 92, 152]],
  dusk: [[12, 15, 38], [70, 42, 78]],
};
const HOME: Record<Look, number[][]> = {
  night: [[9, 13, 34], [56, 44, 80]],
  dawn: [[16, 24, 56], [118, 74, 70]],
  day: [[16, 47, 104], [153, 200, 243]],
  dusk: [[24, 32, 78], [168, 100, 116]],
};
/** How much starlight shows once home: most at night, none by day. */
const STARLIGHT: Record<Look, number> = { night: 0.85, dawn: 0.45, day: 0, dusk: 0.5 };

interface Galaxy {
  kind: GalaxyKind;
  east: number;
  south: number;
  angle: number;
  tilt: number;
  tint: number[];
  first: number;
  last: number;
  sprite?: Canvas;
}

const raf: (cb: (t: number) => void) => number =
  typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame.bind(globalThis)
    : (cb) => setTimeout(() => cb(performance.now()), 16) as unknown as number;
const caf: (id: number) => void =
  typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame.bind(globalThis) : clearTimeout;

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const mix = (a: number[], b: number[], k: number) => a.map((v, i) => v + (b[i] - v) * k);
const rgb = (c: number[]) => `rgb(${c.map(Math.round).join(',')})`;

function makeCanvas(w: number, h: number): Canvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  return Object.assign(document.createElement('canvas'), { width: w, height: h });
}

function softSprite(size: number, color: string, core = 0.2): Canvas {
  const c = makeCanvas(size, size);
  const g = c.getContext('2d') as Ctx;
  const m = size / 2;
  const grad = g.createRadialGradient(m, m, 0, m, m, m);
  grad.addColorStop(0, `rgba(${color},1)`);
  grad.addColorStop(core, `rgba(${color},0.4)`);
  grad.addColorStop(1, `rgba(${color},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/**
 * A radial gradient painted once into a square sprite (stops: offset, rgb, alpha), to draw scaled
 * instead of filling the screen with a fresh gradient every frame. Outside the circle the corners
 * take the last stop's color, as a gradient fill pads beyond its last stop.
 */
function radialSprite(size: number, stops: [number, string, number][]): Canvas {
  const c = makeCanvas(size, size);
  const g = c.getContext('2d') as Ctx;
  const m = size / 2;
  const grad = g.createRadialGradient(m, m, 0, m, m, m);
  for (const [at, color, alpha] of stops) grad.addColorStop(at, `rgba(${color},${alpha})`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

// The shock front has a hot, narrow rim with cooler filaments inside it.
// Bake the ripples into one sprite, so a frame still costs one image draw.
function shockFront() {
  const c = radialSprite(768, [
    [.47, '154,67,130', 0], [.72, '214,83,61', .26], [.86, '255,144,74', .48],
    [.91, '255,214,160', .72], [.935, '255,167,112', .28], [1, '164,84,122', 0],
  ]);
  const g = c.getContext('2d') as Ctx;
  g.translate(384, 384);
  g.lineJoin = 'round';
  g.globalCompositeOperation = 'lighter';
  for (let j = 0; j < 25; j++) {
    const t = j / 24;
    g.beginPath();
    for (let i = 0; i <= 720; i++) {
      const a = i * Math.PI / 360;
      const fold = 6 * Math.sin(7*a + t*5) + 4 * Math.cos(16*a - t*3) +
        3 * Math.sin(39*a + 4*Math.cos(5*a) + j*.2) + Math.sin(93*a + j);
      const r = 351 - 79 * t*t + (1 + t) * fold + 9*t * Math.sin(12*a + 2*j);
      g.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
    g.globalAlpha = 1 - .92 * t;
    g.strokeStyle = j < 5 ? 'rgba(255,246,214,.59)' : 'rgba(255,144,88,.33)';
    g.lineWidth = j % 4 === 0 ? 2 : 1;
    g.stroke();
  }
  return c;
}

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',');

/**
 * Stars and motes are drawn in groups of one color and one brightness, so the canvas state changes
 * once per group instead of once per point. WebKit pays for every canvas call: setting the color
 * and alpha for each of some 3,000 stars was most of the sky's cost there, and on a throttled
 * laptop it held the sky near 25 fps (measured 2026-12-13). Brightness is kept in LEVELS steps on
 * a square-root scale, finer than one step of 8-bit color for any star.
 */
const LEVELS = 64;
const LEVEL_ALPHA = Float32Array.from({ length: LEVELS + 1 }, (_, k) => (k / LEVELS) ** 2);
const level = (alpha: number) => Math.min(LEVELS, Math.round(Math.sqrt(alpha) * LEVELS));
/** Star groups: color × brightness. */
const GROUPS = STAR_COLORS.length * (LEVELS + 1);
/** Warp streak groups: width (0.25 px steps from 0.7) × color × brightness. */
const WIDTHS = 8;
const STREAK_GROUPS = WIDTHS * GROUPS;

export function createJourney(canvas: Canvas, _emit: (event: never) => void = () => {}) {
  const ctx = canvas.getContext('2d') as Ctx;
  const glows = STAR_COLORS.map((c) => softSprite(32, hex(c)));
  const meteors = createMeteors(makeCanvas);

  let w = 0, h = 0, dpr = 1;
  let F = 1000, stride = 4000, cx = 0, cy = 0;
  let z = 0, speed = 0, u = 0, home = -9, end = 0, horizonY = NaN, textY = NaN, lastStop = 99;
  let compact = false;
  // Only ?dust opts in. Allocate a single surface when the first map arrives.
  let dustRequested = false;
  let hologram: ReturnType<typeof createGalaxyDust>;
  let reduced = false, visible = true, started = false;
  let frame = 0, last = 0, spawnDebt = 0, nextBolide = rand(8, 14);
  let flightDim = 0;
  let drawnKey = '';
  // Amman's weather at the end of the page: clouds, tints, the veil over stars, lightning
  let weather: SkyWeather = CLEAR_SKY;
  const weatherScene = createWeatherSky(makeCanvas);
  // The beginning: the flash as shown (it may only brighten at FLASH_RISE), the singularity's glow,
  // and the afterglow's mottled texture, made when first needed; the gas after it (nebula.ts)
  let flash = 0;
  const coreSprite = softSprite(64, '255,240,222', 0.08);
  let afterglow: Canvas | undefined;
  const nebula = createNebula(makeCanvas);
  // The blast's glows, painted once and drawn scaled: filling the screen with a new gradient each
  // frame cost Safari about 18 ms per glow at 2x, enough to halve the frame rate through the blast
  const flashSprite = radialSprite(256, [[0, '255,252,246', 1], [0.22, '255,228,180', 0.85], [0.5, '255,156,90', 0.42], [0.8, '190,70,50', 0.14], [1, '120,30,40', 0]]);
  const shockSprite = shockFront();
  // Clear inside, the void's color at the rim and beyond (the corners pad with it)
  const edgeSprite = radialSprite(256, [[0.5, '3,4,12', 0], [1, '3,4,12', 1]]);
  const tintSprites = new Map<GalaxyKind, Canvas>();
  // Amman's look right now, refreshed every half minute, and the colors and starlight it gives
  let light: Daylight = daylight(clockNow());
  let lightAt = -Infinity;
  let descent = DESCENT.dawn, homeSky = HOME.dawn, starlight = 0.45;
  const blend = (table: Record<Look, number[][]>) =>
    table.night.map((_, i) => [0, 1, 2].map((j) => LOOKS.reduce((sum, k) => sum + table[k][i][j] * light[k], 0)));
  // The camera never stops completely: a slow drift (depth dz, across dx and dy), so near stars
  // shift more than far ones and galaxies swell a little, even when the reader stops scrolling
  let dz = 0, dx = 0, dy = 0, breath = 1, clock = 0, orbitClock = 0, lastDraw = 0;
  // Pointer parallax belongs to nearby stars, never the galaxies or their clusters.
  let leanX = 0, leanY = 0, leaned = false;
  let galaxies: Galaxy[] = [];
  let lang: 'en' | 'ar' = 'en';
  type Portrait = GalaxyKind | 'sun';
  const textures = new Map<Portrait, ImageBitmap>();
  const requested = new Set<Portrait>();
  // Additive emission maps are loaded as each region approaches. Keep the
  // original generated portraits as an offline/decoding fallback.
  async function requestMap(name: Portrait) {
    if (requested.has(name)) return;
    requested.add(name);
    try {
      const response = await fetch('/space/' + name + '.webp');
      if (!response.ok) return;
      const atlas = await createImageBitmap(await response.blob());
      textures.set(name, atlas);
      if (name !== 'sun' && !reduced) {
        try {
          if (dustRequested) {
            dustRequested = false;
            hologram = createGalaxyDust(makeCanvas, compact);
          }
          hologram?.upload(name, atlas);
        } catch {
          // The portrait above is also the fallback for GPU and upload failures.
        }
      }
      const galaxy = galaxies.find((g) => g.kind === name);
      if (galaxy) galaxy.sprite = undefined;
      if (name === 'milkyway') milkyWay = undefined;
      drawnKey = '';
    } catch {
      /* The procedural fallbacks work without image decoding. */
    }
  }
  const glint = radialSprite(64, [
    [0, '255,255,255', 1],
    [0.1, '186,223,255', 0.68],
    [0.3, '78,142,255', 0.18],
    [1, '60,90,255', 0],
  ]);
  const motes = Array.from({ length: 540 }, () => {
    const angle = rand(0, Math.PI * 2);
    const radius = rand(0.08, 0.46);
    return {
      x: radius * Math.cos(angle),
      y: radius * Math.sin(angle),
      z: rand(-0.09, 0.09),
      size: rand(0.45, 1.35),
      phase: rand(0, Math.PI * 2),
    };
  });

  // The star field: position across the view (world units), depth when the camera is at 0, and
  // magnitude at that depth. The first `real` stars are the real sky over Amman.
  let real = 0;
  let X = new Float32Array(0), Y = new Float32Array(0), D0 = new Float32Array(0), M = new Float32Array(0);
  let C = new Uint8Array(0), phase = new Float32Array(0);
  // One frame's points in view, before they are drawn in groups: position, radius, magnitude and
  // group (`key`); warp streaks from (x1, y1) to (x2, y2); `order` lists them group by group
  let qx = new Float32Array(0), qy = new Float32Array(0), qr = new Float32Array(0), qm = new Float32Array(0);
  let qk = new Uint16Array(0);
  let sx1 = new Float32Array(0), sy1 = new Float32Array(0), sx2 = new Float32Array(0), sy2 = new Float32Array(0);
  let sk = new Uint16Array(0);
  let order = new Uint32Array(0);
  const counts = new Uint32Array(STREAK_GROUPS + 1);

  /** Order the first `n` points by group (a counting sort), so each group is drawn in one run. */
  function byGroup(keys: Uint16Array, n: number, groups: number) {
    counts.fill(0, 0, groups + 1);
    for (let j = 0; j < n; j++) counts[keys[j] + 1]++;
    for (let k = 0; k < groups; k++) counts[k + 1] += counts[k];
    for (let j = 0; j < n; j++) order[counts[keys[j]]++] = j;
  }

  function buildField() {
    // The hero's view: straight up from Amman, through a plain camera lens
    const view = skyCamera(w, h, 180, 90, 58, 0);
    const { time } = night();
    const lst = siderealTime(time);
    stars.project(lst, view);
    const ids: number[] = [];
    for (let i = 0; i < stars.length; i++) {
      if (stars.u[i] < 0.02 || starMag[i] > LIMIT) continue;
      if (stars.x[i] < -40 || stars.x[i] > w + 40 || stars.y[i] < -40 || stars.y[i] > h + 40) continue;
      ids.push(i);
    }
    real = ids.length;
    const n = real + GENERATED;
    X = new Float32Array(n);
    Y = new Float32Array(n);
    D0 = new Float32Array(n);
    M = new Float32Array(n);
    C = new Uint8Array(n);
    phase = Float32Array.from({ length: n }, () => Math.random() * Math.PI * 2);
    ids.forEach((s, k) => {
      // A real star starts where it is in Amman's sky straight up: any depth projects it there
      const d = F * (2.5 + 22 * Math.random() ** 1.4);
      X[k] = ((stars.x[s] - cx) * d) / F;
      Y[k] = ((stars.y[s] - cy) * d) / F;
      D0[k] = d;
      M[k] = starMag[s];
      C[k] = starColor[s];
    });
    for (let k = real; k < n; k++) {
      const d = F * rand(NEAR, FAR);
      // A uniform cross-section avoids a dense curtain of stars each
      // time we wrap the field back to its starting depth.
      X[k] = rand(-7.5, 7.5) * w;
      Y[k] = rand(-7.5, 7.5) * h;
      D0[k] = d;
      M[k] = 7.6 - 4.8 * Math.random() ** 2.5 + 5 * Math.log10(d / (10 * F));
      C[k] = Math.random() < 0.3 ? 0 : Math.random() < 0.6 ? 1 : Math.random() < 0.7 ? 2 : 3;
    }
    qx = new Float32Array(n);
    qy = new Float32Array(n);
    qr = new Float32Array(n);
    qm = new Float32Array(n);
    qk = new Uint16Array(n);
    sx1 = new Float32Array(n);
    sy1 = new Float32Array(n);
    sx2 = new Float32Array(n);
    sy2 = new Float32Array(n);
    sk = new Uint16Array(n);
    order = new Uint32Array(Math.max(n, motes.length));
    drawnKey = '';
  }

  function placeGalaxies(legs: { id: string; first: number; last: number }[]) {
    const kept = new Map(galaxies.map((g) => [g.kind, g.sprite]));
    galaxies = [];
    for (const leg of legs) {
      const d = DESTINATIONS[leg.id];
      if (!d) continue;
      galaxies.push({
        ...d,
        first: leg.first,
        last: leg.last,
        sprite: kept.get(d.kind),
      });
    }
  }

  // The homecoming, prepared once: the Milky Way's portrait, the planets and the globe, all for
  // this moment, so the Earth turns Amman's real side to the Sun: day, night or the line between
  const moment = clockNow();
  const globe = createGlobe(1024, moment, makeCanvas);
  let photosAsked = false;

  let milkyWay: Canvas | undefined;
  const orbiters = (() => {
    const all = solarSystem(moment);
    const earth = all.find((p) => p.key === 'earth')!;
    // Turn the system so the Sun lies the same way from Earth as the daylight on the globe
    const toSun = Math.atan2(-earth.y, -earth.x);
    const want = Math.atan2(Math.sin(globe.sunAngle) / ECLIPTIC_TILT, Math.cos(globe.sunAngle));
    const turn = want - toSun;
    // Orbits drawn on a square-root scale, so the inner planets aren't crowded into the Sun. The
    // planets start where they really are and then orbit, Mercury once in about 24 seconds and the
    // rest slower by Kepler's third law; the Earth stays put, since the zoom is closing in on it
    return all.map((p) => ({
      key: p.key,
      r: Math.sqrt(p.a),
      angle: Math.atan2(p.y, p.x) + turn,
      speed: p.key === 'earth' ? 0 : (2 * Math.PI) / (100 * p.a ** 1.5),
    }));
  })();
  const place = (p: (typeof orbiters)[number]) => {
    const a = p.angle + p.speed * orbitClock;
    return [p.r * Math.cos(a), p.r * Math.sin(a) * ECLIPTIC_TILT];
  };
  const earthAt = orbiters.find((p) => p.key === 'earth')!;
  const [earthX, earthY] = place(earthAt);

  /** A slow ripple around a marked place: a ring that grows and fades every 2.4 seconds. */
  function ripple(x: number, y: number, alpha: number) {
    const k = (clock / 2.4) % 1;
    ctx.strokeStyle = 'rgba(201,161,91,0.9)';
    ctx.lineWidth = 1;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = alpha * (1 - k) * 0.7;
    ctx.beginPath();
    ctx.arc(x, y, 9 + 14 * k, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** The homecoming's zoom level: about -1.3 at the last stop, then one stage per leg of scroll. */
  const homeLevel = (home: number) => (home < 1 ? -1.3 + 1.3 * home : home - 1) + 0.45 * smooth(0, 0.6, end);

  /** The Milky Way, behind the stars: centered on the Sun's place in it, with a mark there. */
  function drawHomeBack(L: number, fade: number) {
    const a = smooth(-1.55, -0.56, L) * (1 - smooth(0.08, 0.63, L)) * fade;
    if (a < 0.01) return;
    const disc = textures.get('milkyway') ?? milkyWay;
    if (!disc) return;
    const k = (Math.min(0.96 * h, 0.94 * w) * ZOOM ** L * breath) / (2 * GALAXY_RADIUS);
    // Frame the disc first, then bring the marked solar arm under the camera.
    const offset = k * (1 - smooth(-0.15, 0.38, L));
    const hx = cx - dx * 0.4 + (SUN_IN_MILKY_WAY.x - SPRITE / 2) * offset;
    const hy = cy - dy * 0.4 + (SUN_IN_MILKY_WAY.y - SPRITE / 2) * offset;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingQuality = 'medium';
    ctx.globalAlpha = a;
    const assembly = smooth(-1.19, -.26, L) * (1 - smooth(.08, .57, L));
    const size = SPRITE * k;
    const x = hx + (SPRITE / 2 - SUN_IN_MILKY_WAY.x) * k;
    const y = hy + (SPRITE / 2 - SUN_IN_MILKY_WAY.y) * k;
    const image = !reduced && hologram?.draw('milkyway', MW.angle, MW.tilt, clock, L, assembly, x, y, size);
    ctx.drawImage(image || disc, x - size / 2, y - size / 2, size, size);
    ctx.restore();
    // You are here
    const mark = smooth(-1, -0.5, L) * (1 - smooth(0.1, 0.6, L)) * fade;
    if (mark > 0.01) ripple(hx, hy, mark);
    ctx.globalAlpha = 1;
  }

  /** The Solar System and the Earth, in front of the stars. */
  function drawHomeFront(L: number, fade: number) {
    const showSystem = smooth(0.17, 0.73, L) * (1 - smooth(1.68, 1.98, L)) * fade;
    const showEarth = smooth(0.15, 0.74, L) * fade;
    if (showEarth < 0.01) return;
    // Pixels per unit of orbit, and the point the zoom closes in on: the Sun, then the Earth
    const unit = Math.min(0.145 * h, 0.082 * w);
    const S = unit * ZOOM ** (L - 1) * breath;
    const scale = clamp((S / 108) ** 0.62, 0.15, 2.5);
    const focus = smooth(1.15, 1.85, L);
    const fx = earthX * focus;
    const fy = earthY * focus;
    const hx = cx - dx * 0.4;
    const hy = cy - dy * 0.4;
    const at = (x: number, y: number) => [hx + (x - fx) * S, hy + (y - fy) * S];

    const [sx, sy] = at(0, 0);
    if (showSystem > 0.01) {
      ctx.globalAlpha = 0.42 * showSystem;
      asteroidBelt(ctx, sx, sy, S, ECLIPTIC_TILT, orbitClock);
      const planets: Planet[] = [];
      ctx.lineWidth = 1;
      for (const p of orbiters) {
        const rx = p.r * S;
        if (rx > 6 * Math.max(w, h)) continue;
        ctx.globalAlpha = showSystem * (p.key === 'earth' ? 0.49 : 0.26);
        ctx.strokeStyle = p.key === 'earth' ? '#6bd9ff' : '#a5c0ff';
        ctx.beginPath();
        ctx.ellipse(sx, sy, rx, rx * ECLIPTIC_TILT, 0, 0, Math.PI * 2);
        ctx.stroke();
        const [ox, oy] = place(p);
        const [x, y] = at(ox, oy);
        planets.push({ key: p.key, x, y });
      }
      ctx.globalAlpha = showSystem;
      drawSun(ctx, sx, sy, clamp(0.235 * S, 3, 125), clock, textures.get('sun'));
      // Back-to-front orbital order for conjunctions.
      planets.sort((a, b) => a.y - b.y);
      for (const p of planets) {
        if (p.key !== 'earth') drawPlanet(ctx, p.key, p.x, p.y, scale, Math.atan2(sy - p.y, sx - p.x));
      }
      const labelAlpha = smooth(0.74, 0.97, L) * (1 - smooth(1.16, 1.5, L)) * showSystem;
      if (labelAlpha > 0.01) {
        ctx.globalAlpha = labelAlpha;
        labels(ctx, planets, w, h, scale, lang, sx, sy);
      }
    }

    // The Earth: a blue dot that grows into the globe, faster than the orbits around it
    const [ex, ey] = at(earthX, earthY);
    const er = Math.max(Math.min(8, 7 * scale), Math.min(0.34 * h, 0.407 * w) * ZOOM ** ((L - 2) * 1.6) * breath);
    const asGlobe = globe.done ? smooth(3, 7, er) : 0;
    if (asGlobe < 1) {
      ctx.globalAlpha = showEarth * (1 - asGlobe);
      ctx.fillStyle = '#75c5ff';
      ctx.beginPath();
      ctx.arc(ex, ey, er, 0, Math.PI * 2);
      ctx.fill();
    }
    if (asGlobe > 0 && er < 8 * Math.max(w, h)) {
      // A thin blue atmosphere, then the globe
      const glow = ctx.createRadialGradient(ex, ey, er * 0.96, ex, ey, er * 1.4);
      glow.addColorStop(0, '#d4f8ff');
      glow.addColorStop(0.1, '#7ed7ffdc');
      glow.addColorStop(0.16, '#217eff74');
      glow.addColorStop(0.39, '#1f6bff27');
      glow.addColorStop(1, 'rgba(120,170,255,0)');
      ctx.globalAlpha = showEarth * asGlobe;
      ctx.fillStyle = glow;
      ctx.fillRect(ex - er * 1.42, ey - er * 1.42, er * 2.84, er * 2.84);
      ctx.drawImage(globe.canvas, ex - er, ey - er, er * 2, er * 2);
      // Amman, marked where it lies on the globe
      const mark = smooth(1.6, 1.9, L) * (1 - smooth(2.2, 2.5, L)) * fade;
      if (mark > 0.01) {
        ctx.globalAlpha = mark;
        ctx.fillStyle = '#f0c27a';
        ctx.beginPath();
        ctx.arc(ex, ey, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ripple(ex, ey, mark);
        ctx.save();
        ctx.globalAlpha = mark;
        ctx.strokeStyle = '#ffe3b1';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(ex + 7, ey - 7);
        ctx.lineTo(ex + 34, ey - 34);
        ctx.lineTo(ex + 50, ey - 34);
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.shadowColor = '#000';
        ctx.shadowBlur = 5;
        ctx.font = 'bold 15px system-ui';
        ctx.fillText(lang === 'ar' ? 'عمّان' : 'Amman', ex + 57, ey - 29);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Paint at most one galaxy a frame, before it is needed: every frame, even while nothing moves,
   * so the first ones are ready while the hero is still on screen. Painted on first use, they all
   * fell into the first frames after the bang (the void before it draws no galaxies), a stutter of
   * about 14 ms each in Safari right as the blast began.
   */
  function prepareGalaxies() {
    for (const g of galaxies) {
      if (!requested.has(g.kind) && g.first < u + 4) void requestMap(g.kind);
      if (!g.sprite && !textures.has(g.kind) && g.first < u + 2.2) {
        g.sprite = paintGalaxy(g.kind, makeCanvas);
        drawnKey = '';
        return;
      }
    }
  }

  // Projection of a tilted volume of stars around each luminous disc.
  // The nearest particles pass the lens faster than the plane of the arms.
  // Twinkling motes are drawn grouped by brightness (see LEVELS), in the shared scratch arrays
  function clusters(g: Galaxy, x: number, y: number, size: number, light: number) {
    const c = Math.cos(g.angle), s = Math.sin(g.angle);
    let n = 0;
    for (const p of motes) {
      const depth = p.y * (1 - g.tilt) + p.z;
      const k = size / (1 + depth * size / (F * 3.5));
      const flat = p.y * g.tilt + 0.28 * p.z;
      const sx = x + k * (p.x * c - flat * s) + depth * dx;
      const sy = y + k * (p.x * s + flat * c) + depth * dy;
      if (sx < 0 || sx > w || sy < 0 || sy > h) continue;
      const lv = level(light * (0.3 + 0.18 * Math.sin(p.phase + clock * 1.4)));
      if (!lv) continue;
      qx[n] = sx;
      qy[n] = sy;
      qr[n] = p.size * clamp(k / 800, 0.55, 1.7);
      qm[n] = p.size;
      qk[n++] = lv;
    }
    byGroup(qk, n, LEVELS + 1);
    ctx.fillStyle = '#d4eaff';
    let current = -1;
    for (let j = 0; j < n; j++) {
      const i = order[j];
      if (qk[i] !== current) {
        current = qk[i];
        ctx.globalAlpha = LEVEL_ALPHA[current];
      }
      const r = qr[i];
      if (qm[i] > 1.27) ctx.drawImage(glint, qx[i] - 5 * r, qy[i] - 5 * r, 10 * r, 10 * r);
      ctx.fillRect(qx[i] - r / 2, qy[i] - r / 2, r, r);
    }
  }

  // Let the same light that surrounds the nucleus spill across the sky.
  // Blend by distance along the route, so reversing a scroll retraces the
  // colors. Reuse the sky fill to avoid an extra full-screen canvas layer.
  function reflectedLight(camera: number, fade: number) {
    const light = [0, 0, 0];
    for (const g of galaxies) {
      const arrive = smooth(g.first - 1.18, g.first + 0.18, camera);
      const leave = smooth(g.last - 0.18, g.last + (g.last === lastStop ? 1 : 1.18), camera);
      const strength = fade * arrive * (1 - leave) * (0.72 + 0.28 * smooth(g.first, g.last, camera));
      for (let i = 0; i < 3; i++) light[i] += strength * g.tint[i];
    }
    return light;
  }

  function drawSpace(camera: number, fade: number) {
    // Project a fixed bearing from the same eased camera as the star field.
    // Compress intergalactic distances logarithmically so a galaxy remains
    // visible across its section. Reverse travel retraces the same path.
    const portrait = compact || w < h;
    const reach = Math.min(w * (portrait ? 1.1 : 0.73), h * 1.14);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Filter fine stars as they recede to subpixel sizes.
    ctx.imageSmoothingQuality = 'medium';
    for (const g of galaxies) {
      // Portrait framing gives the next core less room to pass the previous one.
      const approach = smooth(g.first - (portrait ? 1.35 : 2.1), g.first + 0.15, camera);
      const departure = smooth(g.last - 0.25, g.last + (portrait || g.last === lastStop ? 1 : 1.55), camera);
      const alpha = fade * approach * (1 - departure);
      const disc = textures.get(g.kind) ?? g.sprite;
      if (!disc || alpha < 0.005) continue;

      const travel = (camera - g.first) / (g.last - g.first);
      const beyond = Math.max(0, camera - g.last);
      const scale = 0.64 * Math.exp(0.63 * travel + 0.19 * beyond * beyond) * breath;
      // On a phone the open sky is above the title. The core rises past
      // the heading and the outer arms fill the spaces between entries.
      const size = compact
        ? Math.min(w * 1.51, h * .91) * scale * (g.kind === 'sombrero' ? 1.2 : 1)
        : reach * scale * (g.kind === 'sombrero' ? 0.78 : 1);
      const x = cx + scale * (g.east * w * (portrait ? 0.38 : 1) - dx);
      const y = compact
        ? h * (.39 - .29 * travel + .1 * g.south) - dy
        : cy + scale * (h * g.south - dy);

      // The faint envelope, nucleus and stellar halo share a single origin.
      let tint = tintSprites.get(g.kind);
      if (!tint) {
        const rgb = g.tint.join(',');
        tint = radialSprite(128, [
          [0, rgb, 0.18],
          [0.5, rgb, 0.055],
          [1, rgb, 0],
        ]);
        tintSprites.set(g.kind, tint);
      }
      const r = size * 1.18;
      ctx.globalAlpha = alpha;
      ctx.drawImage(tint, x - r, y - r, r * 2, r * 2);
      let image = disc;
      if (hologram && !reduced) {
        // About has only one panel on desktop. Hold the ring until it leaves.
        const assembly = g.last - g.first === 1
          ? smooth(-.34, .31, travel) * (1 - smooth(1, 1.96, travel))
          : smooth(-.47, .19, travel) * (1 - smooth(.75, 1.39, travel));
        // The first grains drift free before settling into Sombrero's ring.
        const bound = g.kind === 'sombrero' ? assembly * smooth(.86, 1.31, u) : assembly;
        image = hologram.draw(g.kind, g.angle, g.tilt, clock, travel, bound, x, y, size) ?? disc;
      }
      ctx.drawImage(image, x - size / 2, y - size / 2, size, size);
      clusters(g, x, y, size, alpha);
    }
    ctx.restore();
  }

  function drawStars(time: number, dim: number, twinkle: number, reach = 1) {
    const parallax = 1 - smooth(0.4, 1, end);
    const eyeX = dx + parallax * w * .005 * leanX;
    const eyeY = dy + parallax * h * .004 * leanY;
    const near = NEAR * F;
    // How far off screen to keep stars: farther while the view is scaled down around the center
    // (the beginning), so the shrunken field never shows a straight edge
    const left = cx - (cx + 60) * reach;
    const right = cx + (w - cx + 60) * reach;
    const top = cy - (cy + 60) * reach;
    const bottom = cy + (h - cy + 60) * reach;
    const span = (FAR - NEAR) * F;
    // Blend pinpoints into streaks as the camera picks up speed.
    const warp = smooth(1.2 * F, 9 * F, Math.abs(speed));
    const lag = speed * EXPOSURE;
    ctx.lineCap = 'round';
    // First where each star in view is and how bright, then the drawing, group by group (LEVELS)
    let n = 0;
    let streaks = 0;
    for (let i = 0; i < X.length; i++) {
      // Stars that fall behind the camera come around again far ahead
      let d = (D0[i] - near - z - dz) % span;
      if (d < 0) d += span;
      d += near;
      const x = cx + (F * (X[i] - eyeX)) / d;
      const y = cy + (F * (Y[i] - eyeY)) / d;
      if (x < left || x > right || y < top || y > bottom) continue;
      const m = M[i] + 5 * Math.log10(d / D0[i]);
      if (m > LIMIT) continue;
      const tw = twinkle > 0 && m > 1 ? 1 - twinkle * 0.22 * (0.5 - 0.5 * Math.sin(time * (1.2 + (i % 7) * 0.25) + phase[i])) : 1;
      const alpha =
        clamp(1.15 - 0.13 * m, 0.2, 1) *
        clamp((LIMIT - m) / 0.6) *
        smooth(FAR * F, (FAR - 5) * F, d) *
        smooth(near, near * 2.5, d) *
        dim * tw;
      if (alpha <= 0.01) continue;
      const r = clamp(1.9 - 0.29 * m, 0.43, 2.65);
      const color = C[i];

      if (warp > 0.02 && m < 5) {
        // The streak: where this star was a moment ago, at its old depth
        const d2 = Math.max(near, d + lag);
        let x2 = cx + (F * (X[i] - eyeX)) / d2;
        let y2 = cy + (F * (Y[i] - eyeY)) / d2;
        const len = Math.hypot(x2 - x, y2 - y);
        if (len > MAX_STREAK) {
          x2 = x + ((x2 - x) * MAX_STREAK) / len;
          y2 = y + ((y2 - y) * MAX_STREAK) / len;
        }
        const lv = level(alpha * 0.55 * warp);
        if (len > 1.5 && lv) {
          sx1[streaks] = x2;
          sy1[streaks] = y2;
          sx2[streaks] = x;
          sy2[streaks] = y;
          // Width in 0.25 px steps from 0.7
          const width = Math.min(WIDTHS - 1, Math.round((Math.max(0.7, r * 0.9) - 0.7) * 4));
          sk[streaks++] = (width * STAR_COLORS.length + color) * (LEVELS + 1) + lv;
        }
      }
      qx[n] = x;
      qy[n] = y;
      qr[n] = r;
      qm[n] = m;
      qk[n++] = color * (LEVELS + 1) + level(alpha);
    }

    // The streaks, behind every star
    if (streaks) {
      byGroup(sk, streaks, STREAK_GROUPS);
      let current = -1;
      for (let j = 0; j < streaks; j++) {
        const i = order[j];
        const key = sk[i];
        if (key !== current) {
          current = key;
          const lv = key % (LEVELS + 1);
          const rest = (key - lv) / (LEVELS + 1);
          ctx.globalAlpha = LEVEL_ALPHA[lv];
          ctx.strokeStyle = STAR_COLORS[rest % STAR_COLORS.length];
          ctx.lineWidth = 0.7 + Math.floor(rest / STAR_COLORS.length) * 0.25;
        }
        ctx.beginPath();
        ctx.moveTo(sx1[i], sy1[i]);
        ctx.lineTo(sx2[i], sy2[i]);
        ctx.stroke();
      }
    }

    byGroup(qk, n, GROUPS);
    let current = -1;
    let color = -1;
    for (let j = 0; j < n; j++) {
      const i = order[j];
      const key = qk[i];
      const lv = key % (LEVELS + 1);
      if (key !== current) {
        current = key;
        ctx.globalAlpha = LEVEL_ALPHA[lv];
        const c = (key - lv) / (LEVELS + 1);
        if (c !== color) {
          color = c;
          ctx.fillStyle = STAR_COLORS[color];
        }
      }
      const x = qx[i];
      const y = qy[i];
      const r = qr[i];
      const m = qm[i];
      if (m < .7) {
        // The brightest few: beams and a glint, then the group's own state again
        const beam = (1.65 - m) * 4;
        const alpha = LEVEL_ALPHA[lv];
        ctx.globalAlpha = alpha * .38;
        ctx.fillStyle = '#cceaff';
        ctx.fillRect(x - beam, y - .35, 2 * beam, .7);
        ctx.fillRect(x - .35, y - beam, .7, 2 * beam);
        ctx.globalAlpha = alpha;
        ctx.drawImage(glint, x - 18, y - 18, 36, 36);
        ctx.fillStyle = STAR_COLORS[color];
      }
      if (m < 2.2) {
        const g = Math.min(44, r * 8);
        ctx.drawImage(glows[color], x - g / 2, y - g / 2, g, g);
      }
      if (r < 1) ctx.fillRect(x - r, y - r, r * 2, r * 2);
      else {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function render(now: number) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    clock = now / 1000;
    // The beginning (GENESIS), on the first leg only: the void with its first light swelling, then
    // the blast and the new universe growing out of the center (`scale`, 1 when nothing happens)
    const first = u < 1.2;
    const before = first && u < GENESIS.bang;
    const glow = before ? smooth(GENESIS.glow[0], GENESIS.glow[1], u) : 0;
    const banged = first && u >= GENESIS.bang;
    const blast = banged ? clamp((u - GENESIS.bang) / GENESIS.blast) : 0;
    const grown = banged ? 1 - (1 - smooth(GENESIS.bang, GENESIS.born, u)) ** 3 : 1;
    // Only a reader's fast flick is too fast to watch it: then the beginning steps aside, as
    // galaxies dim in fast flight. A menu jump slows down through it (journey.ts::flyTo), so it
    // plays in full
    const intact = 1 - smooth(6 * F, 20 * F, Math.abs(speed));
    // Smooth out speed spikes at stop boundaries instead of pulsing the exposure.
    flightDim += (smooth(8 * F, 28 * F, Math.abs(speed)) - flightDim) * (1 - Math.exp(-dt / 0.14));
    // The new universe's stars light up through the blast
    const born = banged ? 1 - (1 - smooth(GENESIS.bang + 0.1 * GENESIS.blast, GENESIS.bang + 0.85 * GENESIS.blast, u)) * intact : 1;
    const scale = 1 - (1 - (0.06 + 0.94 * grown)) * intact;
    // The gas after the blast has the stage to itself: no galaxies from the bang until it thins
    // (GENESIS.cosmos), and the stars dimmed behind it, so the Sombrero appears only after it
    const cosmos = banged ? smooth(GENESIS.cosmos[0], GENESIS.cosmos[1], u) : 1;
    const behindGas = 1 - 0.75 * smooth(GENESIS.dust[0], GENESIS.dust[0] + 0.06, u) * (1 - cosmos);
    const genesis = first && u > GENESIS.glow[0] - 0.02 && u < Math.max(GENESIS.born, GENESIS.dust[1]) + 0.04;
    // Landing back in Amman's air at the end, where the stars twinkle again
    const pre = smooth(0, 0.6, end);
    const landed = smooth(0.4, 1, end);
    const twinkle = reduced ? 0 : .4 + .6*landed;
    if (now - lightAt > 30_000) {
      lightAt = now;
      light = daylight(clockNow());
      descent = blend(DESCENT);
      homeSky = blend(HOME);
      starlight = LOOKS.reduce((sum, k) => sum + STARLIGHT[k] * light[k], 0);
      drawnKey = '';
    }
    // Prepare the homecoming a little at a time, long before it is needed: a thin slice of each
    // frame while the camera moves, more while it rests, and whatever it takes once Earth is near
    if (globe.busy && u > .5) globe.step(u > lastStop - 1 ? 12 : Math.abs(speed) > 1 ? 1.5 : 3);
    // The beginning's gas and the galaxies, prepared ahead while the reader is still at the hero
    if (!nebula.ready) nebula.step();
    prepareGalaxies();
    // The Earth's photographs, fetched once the journey is under way (sky/earth.ts)
    if (!photosAsked && u > 1.5) {
      photosAsked = true;
      loadEarthPhotos(EARTH_DAY, EARTH_NIGHT).then((p) => p && globe.usePhotos(p));
    }
    if (u > lastStop - 5 && !requested.has('milkyway')) {
      void requestMap('milkyway');
      void requestMap('sun');
    }
    if (!milkyWay && !textures.has('milkyway') && u > lastStop - 1) {
      milkyWay = paintGalaxy('milkyway', makeCanvas);
    }
    // The drift: in open space, none over Amman
    const drift = reduced ? 0 : 1 - landed;
    const T = 2 * Math.PI * clock;
    dz = drift * 0.1 * F * Math.sin(T / 16);
    dx = drift * w * .012 * Math.sin(T / 21);
    dy = drift * h * .009 * Math.sin(T / 27 + 1);
    breath = 1 + drift * 0.015 * Math.sin(T / 16);
    const L = homeLevel(home);
    if (L > 0.3 && L < 2.5) orbitClock += dt;

    const stirring = hologram?.advance(dt) && !reduced && !before && cosmos > 0 && L < .57;
    // Do not repaint the black, covered canvas while the hero is idle.
    if (u === 0 && drawnKey === 'covered') return;
    if (u === 0) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0,0,w,h);
      drawnKey = 'covered';
      return;
    }
    // A globe still being painted counts only once it is on screen
    const moving = Math.abs(speed) > 1 || meteors.active() || (globe.busy && L > 0.1) || leaned || stirring || weatherScene.busy();
    leaned = false;
    const key = `${z.toFixed(1)}|${speed.toFixed(0)}|${home.toFixed(4)}|${end.toFixed(4)}|${w}|${h}`;
    // While only the slow drift moves, half the frame rate is plenty
    if (!moving && key === drawnKey && now - lastDraw < 30) return;
    drawnKey = key;
    lastDraw = now;

    if (before) {
      // The void: nothing yet, not even darkness's color
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      if (genesis) drawGenesis(glow, 0, 1, dt, intact);
      return;
    }
    const camera = home > 0 ? lastStop + home : z / stride;
    // Leave a stretch of open stars after Cosmic Dawn. Fade the entire
    // hybrid together, including its clustered stars and reflected light.
    const reveal = !reduced && (dustRequested || hologram)
      ? smooth(GENESIS.cosmos[1] + .08, 1.04, u)
      : cosmos;
    const galaxyLight = born * reveal * (1 - pre) * (1 - 0.32 * flightDim);
    const spill = reflectedLight(camera, galaxyLight);
    const space = (base: number[], amount: number) => base.map((v, i) => v + amount * spill[i]);
    // Amman's weather tints its sky as the camera comes down into it
    const [top, low] = weatherSky(
      mix(mix(space(SPACE[0], 0.046), descent[0], pre), homeSky[0], landed),
      mix(mix(space(SPACE[1], 0.155), descent[1], pre), homeSky[1], landed),
      weather,
      light,
      Math.max(0.5 * pre, landed),
    );
    // How much of the starlight and the shooting stars the weather hides over Amman
    const veil = veilOf(weather) * landed;
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, rgb(top));
    sky.addColorStop(0.55, rgb(mix(top, low, 0.25)));
    sky.addColorStop(1, rgb(low));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // In the beginning the whole view shrinks toward the center, then grows out of it
    const scaled = scale < 0.999;
    if (scaled) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);
    }
    // Galaxies and their color dim in a fast flight (a jump), so they never flash past
    drawSpace(camera, galaxyLight);
    // Home fades into Amman's sky as the city comes into view; by day the stars go with it
    const homeFade = 1 - smooth(.09, .56, end);
    drawHomeBack(L, homeFade);
    drawStars(now / 1000, born * behindGas * (1 - (1 - starlight) * landed) * (1 - veil), twinkle, 1 / scale);
    drawHomeFront(L, homeFade);
    if (scaled) ctx.restore();

    if (!reduced) {
      const area = clamp((w * h) / (1440 * 900), 0.4, 1.5);
      // None in deep space, more and more over Amman while its sky is dark; once its sky is half
      // daylight, only the rare dim daytime ones
      const dark = Math.max(0, 1 - 2 * light.day);
      // By day, now and then a faint one still crosses (DAY_METEORS a second, drawn dim)
      const rate = ((0.25 + 2.1 * end ** 1.5) * area * pre * dark + DAY_METEORS * area * pre * (1 - dark)) * (1 - veil);
      const floor = end > 0.05 && Number.isFinite(horizonY) ? clamp(horizonY / h, 0.3, 0.95) : 0.92;
      spawnDebt += dt * rate;
      while (spawnDebt >= 1) {
        meteors.spawn(w, h, false, floor, 0.5 * landed);
        spawnDebt -= 1;
      }
      nextBolide -= dt * pre * dark * (1 - veil);
      if (nextBolide <= 0) {
        meteors.spawn(w, h, true, floor, 0.5 * landed);
        nextBolide = rand(7, 12);
      }
      meteors.update(dt);
      meteors.draw(ctx, (DAY_METEOR_DIM + (1 - DAY_METEOR_DIM) * dark) * (1 - veil));
    }
    weatherScene.draw(ctx, { w, h, horizon: horizonY, text: textY, weather, light, alpha: landed, dt, still: reduced });
    if (genesis) {
      drawDust(intact);
      drawGenesis(0, blast, scale, dt, intact);
    } else flash = 0;
  }

  /** The young universe's gas (GENESIS.dust; nebula.ts), thinning out before the first title. */
  function drawDust(strength: number) {
    const [d0, d1] = GENESIS.dust;
    nebula.draw(ctx, {
      w, h, cx, cy, F, dx, dy,
      k: (u - d0) / (d1 - d0),
      amount: smooth(d0, d0 + 0.07, u) * (1 - smooth(d1 - 0.12, d1, u)) * strength,
      turn: 0.012 * clock + .31 * u,
    });
  }

  /**
   * The beginning, over everything else on the canvas: the afterglow of the young universe, the
   * new universe's reach, the first light (`glow`, 0..1 as it swells in the void), and the blast's
   * flash, shock and sparks. All centered where the camera looks.
   */
  function drawGenesis(glow: number, blast: number, scale: number, dt: number, strength: number) {
    const reach = Math.hypot(w, h) / 2;
    ctx.globalCompositeOperation = 'lighter';
    // The afterglow: the young universe still glowing as it cools, mottled like the cosmic
    // microwave background, growing with everything else
    // It lingers into the gas (GENESIS.dust), whose first clouds take its colors over
    const embers = smooth(0.12, 0.3, blast) * (1 - smooth(0.5, 0.95, blast)) * 0.3 * strength;
    if (embers > 0.01) {
      afterglow ??= paintAfterglow();
      const size = reach * 1.3 * scale;
      ctx.globalAlpha = embers;
      ctx.drawImage(afterglow, cx - size, cy - size * 0.62, size * 2, size * 1.24);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    // The edge: the new universe reaching out, which also hides where the shrunken star field ends
    const edge = reach * (0.06 + 1.3 * scale);
    if (blast > 0 && edge < reach * 1.2) {
      const e = Math.max(edge, 1);
      ctx.globalAlpha = strength;
      ctx.drawImage(edgeSprite, cx - e, cy - e, e * 2, e * 2);
      // Beyond the sprite, the void
      ctx.fillStyle = 'rgb(3,4,12)';
      const top = Math.max(0, cy - e);
      const bottom = Math.min(h, cy + e);
      if (top > 0) ctx.fillRect(0, 0, w, top);
      if (bottom < h) ctx.fillRect(0, bottom, w, h - bottom);
      if (cx - e > 0) ctx.fillRect(0, top, cx - e, bottom - top);
      if (cx + e < w) ctx.fillRect(cx + e, top, w - cx - e, bottom - top);
      ctx.globalAlpha = 1;
    }

    ctx.globalCompositeOperation = 'lighter';
    // The first light: a point that appears as soon as the page moves and swells, brighter and
    // more restless, until it bursts; the flash takes over from it
    const point = ((glow > 0 ? smooth(0, 0.06, glow) : 0) + (blast > 0 ? 1 - smooth(0, 0.06, blast) : 0)) * strength;
    if (point > 0.01) {
      const k = blast > 0 ? 1 : glow;
      const pulse = reduced ? 1 : 1 + (0.06 + 0.14 * k) * Math.sin(clock * (2 + 5 * k));
      const g = (12 + 150 * k ** 1.6) * pulse;
      const a = Math.min(1, point);
      ctx.globalAlpha = a;
      ctx.drawImage(coreSprite, cx - g, cy - g, g * 2, g * 2);
      // A thin corona converges into the seed before the expanding front
      // takes over. Use the same scroll position on the way back.
      const corona = smooth(.57, .88, k) * (1 - smooth(.88, 1, k));
      if (corona > .01) {
        const ring = Math.min(reach * .48, 240) * (1 - k * .84);
        ctx.globalAlpha = a * corona * .32;
        ctx.drawImage(shockSprite, cx - ring, cy - ring, 2 * ring, 2 * ring);
      }
      // Faint spikes, as the eye sees around a bright point
      const spike = (16 + 240 * k ** 1.5) * pulse;
      ctx.globalAlpha = a * (0.15 + 0.35 * k);
      for (const [dx1, dy1] of [[1, 0], [0, 1]]) {
        const ray = ctx.createLinearGradient(cx - dx1 * spike, cy - dy1 * spike, cx + dx1 * spike, cy + dy1 * spike);
        ray.addColorStop(0, 'rgba(255,246,230,0)');
        ray.addColorStop(0.5, 'rgba(255,246,230,1)');
        ray.addColorStop(1, 'rgba(255,246,230,0)');
        ctx.fillStyle = ray;
        if (dx1) ctx.fillRect(cx - spike, cy - 0.7, spike * 2, 1.4);
        else ctx.fillRect(cx - 0.7, cy - spike, 1.4, spike * 2);
      }
      ctx.globalAlpha = a;
      ctx.fillStyle = '#fffbf4';
      ctx.beginPath();
      ctx.arc(cx, cy, (1.4 + 4.5 * k ** 1.5) * pulse, 0, Math.PI * 2);
      ctx.fill();
    }

    // The blast: a flash from the point, white to gold to ember red, and a shock ring racing out.
    // The flash may only brighten at FLASH_RISE a second, however fast the scroll. Played
    // backwards (toward the hero) it implodes: the ring closes in, the sparks fall back and the
    // light gathers into the point
    const burst = strength;
    const target = blast > 0 ? smooth(0, 0.1, blast) * (1 - smooth(0.1, 1, blast)) * burst : 0;
    flash = target > flash ? Math.min(target, flash + dt * FLASH_RISE) : Math.max(target, flash - dt * FLASH_FALL);
    if (flash > 0.005) {
      const R = reach * (0.04 + 1.25 * (1 - (1 - blast) ** 3));
      ctx.globalAlpha = Math.min(1, flash);
      ctx.drawImage(flashSprite, cx - R, cy - R, R * 2, R * 2);
      // The core lingers as a streak of white light within the amber shell.
      ctx.globalAlpha = flash * .58;
      ctx.drawImage(coreSprite, cx - R, cy - R * .028, R * 2, R * .056);
      ctx.globalAlpha = 1;
    }
    // The shock: a soft shell of light racing out ahead of the flash
    const shock = blast > 0 ? 0.68 * (1 - blast) * smooth(0, 0.04, blast) * Math.min(1, flash / Math.max(target, 0.01)) * burst : 0;
    if (shock > 0.01) {
      const r = reach * 1.5 * (1 - (1 - blast) ** 2);
      ctx.globalAlpha = Math.min(1, shock);
      ctx.drawImage(shockSprite, cx - r, cy - r, r * 2, r * 2);
      ctx.globalAlpha = 1;
    }
    // Sparks: matter thrown out of the point, slowing as space grows, gone before the first title
    // gathers (sparks are the one streak here, and never behind text)
    const spark = blast > 0 ? (1 - blast) ** 1.5 * (1 - smooth(0.25, 0.45, blast)) * burst : 0;
    if (spark > 0.01) {
      const travel = 1 - (1 - blast) ** 2.2;
      ctx.lineCap = 'round';
      for (const p of SPARKS) {
        const r = p.speed * reach * travel;
        const tail = r * (1 - 0.16 * (1 - blast));
        const cos = Math.cos(p.angle);
        const sin = Math.sin(p.angle);
        ctx.globalAlpha = spark * p.bright;
        ctx.strokeStyle = SPARK_COLORS[p.color];
        ctx.lineWidth = p.size;
        ctx.beginPath();
        ctx.moveTo(cx + cos * tail, cy + sin * tail);
        ctx.lineTo(cx + cos * r, cy + sin * r);
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /**
   * The young universe's afterglow: overlapping soft blotches of ember light, thinning toward the
   * edges so the texture never shows a border.
   */
  function paintAfterglow(): Canvas {
    const W = 320;
    const H = 200;
    const c = makeCanvas(W, H);
    const g = c.getContext('2d') as Ctx;
    // Every blotch stays inside the canvas (center within 0.28 of it, radius under 0.18 of its
    // height), or the stretched texture would show its straight edges
    for (let i = 0; i < 90; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * 0.28;
      const x = W / 2 + Math.cos(a) * d * W;
      const y = H / 2 + Math.sin(a) * d * H;
      const r = (0.08 + 0.1 * Math.random()) * H;
      const v = Math.random();
      const color = `${Math.round(220 + 35 * v)},${Math.round(90 + 90 * v)},${Math.round(50 + 50 * v)}`;
      const blot = g.createRadialGradient(x, y, 0, x, y, r);
      blot.addColorStop(0, `rgba(${color},${0.22 + 0.2 * Math.random()})`);
      blot.addColorStop(1, `rgba(${color},0)`);
      g.fillStyle = blot;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    return c;
  }

  function loop(now: number) {
    render(now);
    frame = raf(loop);
  }

  function sync() {
    caf(frame);
    if (!started) return;
    drawnKey = '';
    if (!visible) return;
    last = performance.now();
    frame = raf(loop);
  }

  return {
    handle(msg: JourneyMessage) {
      switch (msg.type) {
        case 'init':
          lang = msg.lang;
          dustRequested = msg.dust;
          reduced = msg.reducedMotion;
        // falls through
        case 'resize':
          w = msg.width;
          h = msg.height;
          dpr = msg.dpr;
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          cx = w / 2;
          if (!cy) cy = h / 2;
          if (msg.type === 'init') F = 0.72 * w;
          buildField();
          started = true;
          break;
        case 'route': {
          const changed = F !== msg.focal || cy !== msg.cy;
          F = msg.focal;
          stride = msg.stride;
          cy = msg.cy;
          compact = msg.compact ?? false;
          placeGalaxies(msg.legs);
          lastStop = Math.max(0, ...msg.legs.map((l) => l.last));
          if (changed) buildField();
          break;
        }
        case 'camera':
          z = msg.z;
          speed = msg.speed;
          u = msg.u;
          home = msg.home;
          end = msg.end;
          horizonY = msg.horizonY;
          textY = msg.textY;
          return;
        case 'weather': {
          const { type: _, ...rest } = msg;
          weather = rest;
          drawnKey = '';
          return;
        }
        case 'dust-move':
          if (!reduced && visible) hologram?.move(msg.x, msg.y);
          return;
        case 'dust-leave':
          hologram?.release();
          return;
        case 'lean':
          leanX = msg.x;
          leanY = msg.y;
          leaned = true;
          return;
        case 'motion':
          reduced = msg.reduced;
          if (reduced) meteors.clear();
          break;
        case 'visible':
          visible = msg.visible;
          break;
        case 'wish': {
          // Nothing to wish on in the void before the beginning
          if (reduced || !visible || (u < 1.2 && u < GENESIS.bang)) return;
          const floorY = end > 0.2 && Number.isFinite(horizonY) ? Math.min(h, horizonY) : h;
          meteors.launch(msg.x, msg.y, w, floorY);
          return;
        }
      }
      sync();
    },
  };
}

