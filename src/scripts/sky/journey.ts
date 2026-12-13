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
import { createNebula } from './nebula';
import EARTH_DAY from '../../assets/earth/day.jpg?url';
import EARTH_NIGHT from '../../assets/earth/night.jpg?url';
import { createMeteors, DAY_METEOR_DIM, DAY_METEORS } from './meteors';
import { CLEAR_SKY, createWeatherSky, veilOf, weatherSky, type SkyWeather } from './weather';
import { GENESIS } from './genesis';
import { GALAXY_RADIUS, paintGalaxy, SPRITE, SUN_IN_MILKY_WAY, type GalaxyKind } from './galaxies';

export type JourneyMessage =
  | {
      type: 'init';
      canvas?: OffscreenCanvas;
      mode: 'journey';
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
  | { type: 'route'; focal: number; stride: number; cy: number; legs: { id: string; first: number; last: number }[] }
  /**
   * The camera now: distance travelled, its speed (per second), the position along the route in
   * stops, the homecoming's progress in stages (0 at the last stop, 1 the Milky Way, 2 the Sun,
   * 3 the Earth; negative before), how far the final landing has come (0..1), and where the
   * skyline's far hills are, and where the contact text ends (`textY`).
   */
  | { type: 'camera'; z: number; speed: number; u: number; home: number; end: number; horizonY: number; textY: number }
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
const DESTINATIONS: Record<string, { kind: GalaxyKind; side: number; tint: number[] }> = {
  about: { kind: 'sombrero', side: 1, tint: [168, 124, 64] },
  experience: { kind: 'whirlpool', side: -1, tint: [160, 64, 136] },
  projects: { kind: 'triangulum', side: 1, tint: [44, 124, 168] },
  education: { kind: 'andromeda', side: -1, tint: [92, 74, 178] },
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
  x: number;
  y: number;
  z: number;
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

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',');

export function createJourney(canvas: Canvas, _emit: (event: never) => void = () => {}) {
  const ctx = canvas.getContext('2d') as Ctx;
  const glows = STAR_COLORS.map((c) => softSprite(32, hex(c)));
  const meteors = createMeteors(makeCanvas);

  let w = 0, h = 0, dpr = 1;
  let F = 1000, stride = 4000, cx = 0, cy = 0;
  let z = 0, speed = 0, u = 0, home = -9, end = 0, horizonY = NaN, textY = NaN, lastStop = 99;
  let reduced = false, visible = true, started = false;
  let frame = 0, last = 0, spawnDebt = 0, nextBolide = rand(8, 14);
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
  const shockSprite = radialSprite(512, [[0.82, '255,214,170', 0], [0.955, '255,232,206', 1], [1, '255,232,206', 0]]);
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
  // The mouse's lean, which moves the camera a little the same way as the drift
  let leanX = 0, leanY = 0, leaned = false;
  let galaxies: Galaxy[] = [];
  let lang: 'en' | 'ar' = 'en';
  const textures = new Map<string, ImageBitmap>();
  const requested = new Set<string>();
  // Additive emission maps are loaded as each region approaches. Keep the
  // original generated portraits as an offline/decoding fallback.
  async function requestMap(name: string) {
    if (requested.has(name)) return;
    requested.add(name);
    try {
      const response = await fetch('/space/' + name + '.webp');
      if (!response.ok) return;
      textures.set(name, await createImageBitmap(await response.blob()));
      const galaxy = galaxies.find((g) => g.kind === name);
      if (galaxy) galaxy.sprite = undefined;
      if (name === 'milkyway') milkyWay = undefined;
      drawnKey = '';
    } catch {
      /* paintGalaxy and the procedural mist still work */
    }
  }
  const glint = radialSprite(64, [
    [0, '255,255,255', 1],
    [0.1, '186,223,255', 0.68],
    [0.3, '78,142,255', 0.18],
    [1, '60,90,255', 0],
  ]);
  const motes = Array.from({ length: 540 }, () => ({
    a: rand(0, Math.PI * 2),
    r: rand(0.08, 0.46),
    z: rand(-0.19, 0.19),
    size: rand(0.45, 1.35),
    phase: rand(0, Math.PI * 2),
  }));

  // The star field: position across the view (world units), depth when the camera is at 0, and
  // magnitude at that depth. The first `real` stars are the real sky over Amman.
  let real = 0;
  let X = new Float32Array(0), Y = new Float32Array(0), D0 = new Float32Array(0), M = new Float32Array(0);
  let C = new Uint8Array(0), phase = new Float32Array(0);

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
      X[k] = ((Math.random() - 0.5) * w * 1.5 * d) / F;
      Y[k] = ((Math.random() - 0.5) * h * 1.5 * d) / F;
      D0[k] = d;
      // Mostly faint, a few bright, as seen from 10 focal lengths away
      M[k] = 7.6 - 4.8 * Math.random() ** 2.5 + 5 * Math.log10(d / (10 * F));
      C[k] = Math.random() < 0.3 ? 0 : Math.random() < 0.6 ? 1 : Math.random() < 0.7 ? 2 : 3;
    }
    drawnKey = '';
  }

  function placeGalaxies(legs: { id: string; first: number; last: number }[]) {
    const kept = new Map(galaxies.map((g) => [g.kind, g.sprite]));
    galaxies = [];
    for (const leg of legs) {
      const d = DESTINATIONS[leg.id];
      if (!d) continue;
      // Close by (1.6 focal lengths) when the section's last stop is read, off to its side
      const at = 1.6 * F;
      galaxies.push({
        kind: d.kind,
        x: d.side * 0.42 * w * 1.6,
        y: -0.28 * h * 1.6,
        z: stride * leg.last + at,
        tint: d.tint,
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
    const a = smooth(-1.8, -1, L) * (1 - smooth(0.15, 0.6, L)) * fade;
    if (a < 0.01) return;
    const disc = textures.get('milkyway') ?? milkyWay;
    if (!disc) return;
    const k = (Math.min(1.23 * h, 1.06 * w) * ZOOM ** L * breath) / (2 * GALAXY_RADIUS);
    const hx = cx - dx * 0.4;
    const hy = cy - dy * 0.4;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = a;
    ctx.drawImage(disc, hx - SUN_IN_MILKY_WAY.x * k, hy - SUN_IN_MILKY_WAY.y * k, SPRITE * k, SPRITE * k);
    ctx.globalCompositeOperation = 'source-over';
    // You are here
    const mark = smooth(-1, -0.5, L) * (1 - smooth(0.1, 0.6, L)) * fade;
    if (mark > 0.01) ripple(hx, hy, mark);
    ctx.globalAlpha = 1;
  }

  /** The Solar System and the Earth, in front of the stars. */
  function drawHomeFront(L: number, fade: number) {
    const showSystem = smooth(0.3, 0.85, L) * (1 - smooth(1.68, 1.98, L)) * fade;
    const showEarth = smooth(0.27, 0.74, L) * fade;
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
      drawSun(ctx, sx, sy, clamp(0.16 * S, 3, 85), clock);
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

  /** How much a galaxy's section is the current one, for tinting space. */
  const presence = (g: Galaxy) =>
    smooth(g.first - 0.65, g.first - 0.08, u) * (1 - smooth(g.last + 0.12, g.last + 0.8, u));

  /**
   * Paint at most one galaxy a frame, before it is needed: every frame, even while nothing moves,
   * so the first ones are ready while the hero is still on screen. Painted on first use, they all
   * fell into the first frames after the bang (the void before it draws no galaxies), a stutter of
   * about 14 ms each in Safari right as the blast began.
   */
  function prepareGalaxies() {
    for (const g of galaxies) {
      if (!requested.has(g.kind) && g.first < u + 4) void requestMap(g.kind);
      if (!g.sprite && !textures.has(g.kind) && g.first < u + 1.25) {
        g.sprite = paintGalaxy(g.kind, makeCanvas);
        drawnKey = '';
        return;
      }
    }
  }

  // Projection of a tilted volume of stars around each luminous disc.
  // The nearest particles pass the lens faster than the plane of the arms.
  function clusters(g: Galaxy, x: number, y: number, size: number, light: number, angle: number) {
    const edge = g.kind === 'sombrero' || g.kind === 'andromeda';
    const tilt = edge ? 0.21 : 0.75;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const travel = (u - g.first) / (g.last - g.first + 1);
    for (const p of motes) {
      const t = p.a + 0.015 * clock + 0.12 * travel;
      const ax = p.r * Math.cos(t),
        ay = p.r * Math.sin(t);
      const depth = ay * (1 - tilt) + p.z;
      const k = size / (1 + (depth * size) / (F * 2.6));
      const flat = ay * tilt + 0.19 * p.z;
      const sx = x + k * (ax * c - flat * s) + depth * dx;
      const sy = y + k * (ax * s + flat * c) + depth * dy;
      if (sx < 0 || sx > w || sy < 0 || sy > h) continue;
      const r = p.size * clamp(k / 800, 0.55, 1.7);
      ctx.globalAlpha = light * (0.3 + 0.23 * Math.sin(p.phase + clock * 1.7));
      if (p.size > 1.27) ctx.drawImage(glint, sx - 5 * r, sy - 5 * r, 10 * r, 10 * r);
      ctx.fillStyle = '#d4eaff';
      ctx.fillRect(sx - r / 2, sy - r / 2, r, r);
    }
  }

  function drawSpace(fade: number) {
    // Each region of the route has its own color, glowing around its galaxy
    for (const g of galaxies) {
      const k = presence(g) * fade;
      if (k < 0.01) continue;
      const d = Math.max(0.3 * F, g.z - z - dz);
      const x = clamp(cx + (F * (g.x - dx)) / d, 0, w);
      const y = clamp(cy + (F * (g.y - dy)) / d, 0, h);
      const r = Math.max(w, h) * 0.85;
      let tint = tintSprites.get(g.kind);
      if (!tint) {
        const rgb = g.tint.join(',');
        tint = radialSprite(128, [
          [0, rgb, 0.2],
          [0.5, rgb, 0.07],
          [1, rgb, 0],
        ]);
        tintSprites.set(g.kind, tint);
      }
      ctx.globalAlpha = k;
      ctx.drawImage(tint, x - r, y - r, r * 2, r * 2);
      ctx.globalAlpha = 1;
    }

    ctx.globalCompositeOperation = 'lighter';
    // Follow each galaxy for the length of its section instead of flying
    // past a tiny point on the last card. Overlap adjacent approaches.
    const angles = { sombrero: -0.18, whirlpool: 0.25, triangulum: 0.5, andromeda: -0.62, milkyway: -0.35 };
    for (const g of galaxies) {
      const disc = textures.get(g.kind) ?? g.sprite;
      const alpha = presence(g) * fade;
      if (!disc || alpha < 0.005) continue;
      const t = clamp((u - g.first + 0.5) / (g.last - g.first + 1));
      const leave = smooth(g.last, g.last + 0.9, u);
      const enter = smooth(g.first - 0.7, g.first + 0.4, u);
      const angle = 0.085 * Math.sin(t * 4 + clock * 0.026) - 0.19 * leave;
      const portrait = w < h;
      const reach = Math.min(w * (portrait ? 1.52 : 1.08), h * 1.6);
      const size = reach * (0.44 + 0.45 * t + 0.19 * enter + 0.98 * leave) * breath;
      const side = Math.sign(g.x);
      const offset = portrait ? 0.05 + 0.24 * t + 0.46 * leave : 0.12 + 0.13 * enter + 0.06 * t + 0.31 * leave;
      const height = portrait ? -0.04 + 0.22 * t : -0.12 - 0.18 * Math.sin(t * 3.1) + 0.28 * leave;
      const x = cx + side * w * offset - dx * (1 + t);
      const y = cy + h * height - dy * (1 + t);
      ctx.globalAlpha = alpha;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.drawImage(disc, -size / 2, -size / 2, size, size);
      ctx.restore();
      clusters(g, x, y, size, alpha, angles[g.kind] + angle);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // Two broad, distant banks of gas and the much closer mist at launch.
  function vapor(amount: number, depth: number) {
    const veil = textures.get('veil');
    if (!veil || amount < 0.005) return;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const drift = depth * (0.65 + i * 0.25) + clock * 0.019;
      const size = Math.max(h, w) * (1.16 + 0.35 * Math.sin(drift * 0.44));
      const x = cx + side * (0.38 * w + 0.08 * w * Math.sin(drift)) - dx * (1 + i);
      const y = cy + 0.34 * h * Math.cos(drift + i * 3) - dy * (1 + i);
      ctx.save();
      ctx.globalAlpha = clamp(amount * (1 - i * 0.23));
      ctx.translate(x, y);
      ctx.rotate(i * 2.6 + drift * 0.11);
      ctx.drawImage(veil, -size / 2, -size / 2, size, size);
      ctx.restore();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawStars(time: number, dim: number, twinkle: number, reach = 1) {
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
    for (let i = 0; i < X.length; i++) {
      // Stars that fall behind the camera come around again far ahead
      let d = (D0[i] - near - z - dz) % span;
      if (d < 0) d += span;
      d += near;
      const x = cx + (F * (X[i] - dx)) / d;
      const y = cy + (F * (Y[i] - dy)) / d;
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
        let x2 = cx + (F * (X[i] - dx)) / d2;
        let y2 = cy + (F * (Y[i] - dy)) / d2;
        const len = Math.hypot(x2 - x, y2 - y);
        if (len > MAX_STREAK) {
          x2 = x + ((x2 - x) * MAX_STREAK) / len;
          y2 = y + ((y2 - y) * MAX_STREAK) / len;
        }
        if (len > 1.5) {
          ctx.globalAlpha = alpha * 0.55 * warp;
          ctx.strokeStyle = STAR_COLORS[color];
          ctx.lineWidth = Math.max(0.7, r * 0.9);
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
      }

      ctx.globalAlpha = alpha;
      if (m < .7) {
        const beam = (1.65 - m) * 4;
        ctx.globalAlpha = alpha * .38;
        ctx.fillStyle = '#cceaff';
        ctx.fillRect(x-beam,y-.35,2*beam,.7);
        ctx.fillRect(x-.35,y-beam,.7,2*beam);
        ctx.globalAlpha = alpha;
        ctx.drawImage(glint,x-18,y-18,36,36);
      }
      if (m < 2.2) {
        const g = Math.min(44, r * 8);
        ctx.drawImage(glows[color], x - g / 2, y - g / 2, g, g);
      }
      ctx.fillStyle = STAR_COLORS[color];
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
    // Prepare the homecoming a little at a time, long before it is needed
    if (globe.busy && u > .5) globe.step();
    // The beginning's gas and the galaxies, prepared ahead while the reader is still at the hero
    if (!nebula.ready) nebula.step();
    prepareGalaxies();
    // The Earth's photographs, fetched once the journey is under way (sky/earth.ts)
    if (!photosAsked && u > 1.5) {
      photosAsked = true;
      loadEarthPhotos(EARTH_DAY, EARTH_NIGHT).then((p) => p && globe.usePhotos(p));
    }
    if (u > lastStop - 5 && !requested.has('milkyway')) void requestMap('milkyway');
    if (!milkyWay && !textures.has('milkyway') && u > lastStop - 1) {
      milkyWay = paintGalaxy('milkyway', makeCanvas);
    }
    // The drift: in open space, none over Amman
    const drift = reduced ? 0 : 1 - landed;
    const T = 2 * Math.PI * clock;
    dz = drift * 0.1 * F * Math.sin(T / 16);
    dx = drift * w * (.012 * Math.sin(T / 21) + .032 * leanX + .056 * Math.sin(u * 1.3));
    dy = drift * h * (.009 * Math.sin(T / 27 + 1) + .026 * leanY + .05 * Math.cos(u * 1.5));
    breath = 1 + drift * 0.015 * Math.sin(T / 16);
    const L = homeLevel(home);
    if (L > 0.3 && L < 2.5) orbitClock += dt;

    // Do not repaint the black, covered canvas while the hero is idle.
    if (u === 0 && drawnKey === 'covered') return;
    if (u === 0) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0,0,w,h);
      drawnKey = 'covered';
      return;
    }
    const moving = Math.abs(speed) > 1 || meteors.active() || globe.busy || leaned || weatherScene.busy();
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
      vapor(.18 * smooth(.03,.15,u), u*4);
      if (genesis) drawGenesis(glow, 0, 1, dt, intact);
      return;
    }
    // Amman's weather tints its sky as the camera comes down into it
    const [top, low] = weatherSky(
      mix(mix(SPACE[0], descent[0], pre), homeSky[0], landed),
      mix(mix(SPACE[1], descent[1], pre), homeSky[1], landed),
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
    vapor(born * (1-pre) * (.26 + .44 * (1-cosmos)) * (1-.65*smooth(.3,.9,L)), u*1.6);
    drawSpace(born * cosmos * (1 - pre) * (1 - 0.54 * smooth(6 * F, 20 * F, Math.abs(speed))));
    // Home fades into Amman's sky as the city comes into view; by day the stars go with it
    const homeFade = 1 - smooth(.09, .56, end);
    drawHomeBack(L, homeFade);
    drawStars(now / 1000, born * behindGas * (1 - (1 - starlight) * landed) * (1 - veil), twinkle, 1 / scale);
    drawHomeFront(L, homeFade);
    // Backlit haze as the globe dissolves into the city sky.
    if (end > 0 && veil < 1) {
      const haze = smooth(0, .54, end) * (1 - smooth(.54, 1, end));
      vapor((.74 * haze + .075 * landed) * (1 - veil), 26 + end);
    }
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
      ctx.globalAlpha = 1;
    }
    // The shock: a soft shell of light racing out ahead of the flash
    const shock = blast > 0 ? 0.4 * (1 - blast) * smooth(0, 0.04, blast) * Math.min(1, flash / Math.max(target, 0.01)) * burst : 0;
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
          void requestMap('veil');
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
        case 'route':
          F = msg.focal;
          stride = msg.stride;
          cy = msg.cy;
          placeGalaxies(msg.legs);
          lastStop = Math.max(0, ...msg.legs.map((l) => l.last));
          buildField();
          break;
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

