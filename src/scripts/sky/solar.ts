import type { ORBITERS } from './astro';

type Body = (typeof ORBITERS)[number];
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Locale = 'en' | 'ar';

// Exaggerated apparent radii keep the inner planets visible at system scale.
const bodies: Record<Body, [string, string, string, number]> = {
  mercury: ['Mercury', 'عطارد', '#bbb4ac', 3.5],
  venus: ['Venus', 'الزهرة', '#ffdda4', 6],
  earth: ['Earth', 'الأرض', '#7ccaff', 7],
  mars: ['Mars', 'المريخ', '#ff8459', 5],
  jupiter: ['Jupiter', 'المشتري', '#ffddbb', 22],
  saturn: ['Saturn', 'زحل', '#e7bf83', 15],
  uranus: ['Uranus', 'أورانوس', '#91f1f2', 11],
  neptune: ['Neptune', 'نبتون', '#659aff', 10],
};

const tau = 2 * Math.PI;
const belt = Array.from({ length: 1400 }, () => ({
  a: Math.random() * tau,
  r: 1.43 + Math.random() * 0.37,
  y: (Math.random() - 0.5) * 0.07,
  size: 0.3 + Math.random() * 0.98,
}));

export function asteroidBelt(ctx: Context, x: number, y: number, scale: number, tilt: number, time: number) {
  ctx.fillStyle = '#c5c9e5';
  for (const b of belt) {
    const a = b.a + (time * 0.025) / b.r;
    const size = b.size * Math.min(2, scale / 120);
    ctx.fillRect(x + scale * b.r * Math.cos(a), y + scale * (tilt * b.r * Math.sin(a) + b.y), size, size);
  }
}

export function drawSun(ctx: Context, x: number, y: number, r: number, clock: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.globalCompositeOperation = 'lighter';
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 10);
  for (const [k, c] of [
    [0, '#fffbe7'],
    [0.096, '#fff3ab'],
    [0.115, '#ff9d3aee'],
    [0.19, '#ff753992'],
    [0.42, '#fe62392c'],
    [1, '#c8491200'],
  ] as const)
    halo.addColorStop(k, c);
  ctx.fillStyle = halo;
  ctx.fillRect(-10 * r, -10 * r, 20 * r, 20 * r);
  const flare = ctx.createLinearGradient(-14 * r, 0, 14 * r, 0);
  flare.addColorStop(0, '#ff9b4100');
  flare.addColorStop(0.5, '#ffe4bdb0');
  flare.addColorStop(1, '#ff9b4100');
  ctx.fillStyle = flare;
  ctx.fillRect(-14 * r, -0.65, 28 * r, 1.3);
  ctx.rotate(clock * 0.035);
  ctx.strokeStyle = '#ffbd4a55';
  ctx.lineWidth = r * 0.013;
  ctx.beginPath();
  for (let i = 0; i < 300; i++) {
    const a = (i * tau) / 300;
    const extent = r * (1.21 + 0.21 * Math.sin(19 * a + clock * 0.8) + 0.09 * Math.cos(85 * a + clock));
    ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    ctx.quadraticCurveTo(
      Math.cos(a + 0.15) * extent,
      Math.sin(a + 0.15) * extent,
      Math.cos(a + 0.18) * r,
      Math.sin(a + 0.18) * r,
    );
  }
  ctx.stroke();
  ctx.restore();
}

export function drawPlanet(ctx: Context, key: Body, x: number, y: number, k: number, sun: number) {
  const [, , color, base] = bodies[key];
  const r = base * k;
  ctx.save();
  ctx.translate(x, y);
  const rings = (front: boolean) => {
    if (key !== 'saturn') return;
    ctx.save();
    ctx.rotate(-0.42);
    ctx.scale(1, 0.34);
    for (const [rad, width, c] of [
      [1.56, 0.54, '#f4d9a99e'],
      [1.95, 0.14, '#ddd2aeeb'],
      [2.09, 0.075, '#e4cda9ae'],
    ] as const) {
      ctx.beginPath();
      ctx.arc(0, 0, r * rad, front ? 0 : Math.PI, front ? Math.PI : tau);
      ctx.lineWidth = r * width;
      ctx.strokeStyle = c;
      ctx.stroke();
    }
    ctx.restore();
  };
  rings(false);
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, tau);
  ctx.clip();
  ctx.fillStyle = color;
  ctx.fill();
  if (key === 'jupiter' || key === 'saturn') {
    ctx.save();
    ctx.rotate(key === 'jupiter' ? 0.16 : -0.42);
    ctx.fillStyle = key === 'jupiter' ? '#9a4b27b0' : '#92613165';
    for (const y of [-0.84, -0.57, -0.36, 0.26, 0.51, 0.75]) {
      ctx.beginPath();
      ctx.moveTo(-r, y * r);
      ctx.quadraticCurveTo(0, (y + 0.21) * r, r, y * r);
      ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = r * (Math.abs(y) < 0.4 ? 0.17 : 0.075);
      ctx.stroke();
    }
    if (key === 'jupiter') {
      ctx.beginPath();
      ctx.ellipse(-0.19 * r, 0.37 * r, 0.19 * r, 0.104 * r, 0, 0, tau);
      ctx.fillStyle = '#bf5e40';
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.rotate(sun);
  const shade = ctx.createRadialGradient(0.74 * r, 0, 0, 0.64 * r, 0, 1.5 * r);
  shade.addColorStop(0, '#fff6df44');
  shade.addColorStop(0.36, '#04071a18');
  shade.addColorStop(0.75, '#04061ad9');
  shade.addColorStop(1, '#020417f9');
  ctx.fillStyle = shade;
  ctx.fillRect(-r, -r, 2 * r, 2 * r);
  ctx.restore();
  rings(true);
  ctx.restore();
}

export type Planet = { key: Body; x: number; y: number };
export function labels(
  ctx: Context,
  planets: Planet[],
  w: number,
  h: number,
  k: number,
  lang: Locale,
  sx: number,
  sy: number,
) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.font = lang === 'ar' ? '14px sans-serif' : '12px system-ui';
  ctx.shadowColor = '#000';
  ctx.shadowBlur = 5;
  const placed: [number, number][] = [];
  // Prioritise the destination, then try the opposite side of a planet
  // before dropping a name during a conjunction.
  for (const { key, x, y } of planets
    .slice()
    .sort((a, b) => Number(b.key === 'earth') - Number(a.key === 'earth'))) {
    const [en, ar, , base] = bodies[key];
    if (x < 36 || x > w - 36 || y < 78 || y > h - 60) continue;
    if (w < 600 && (key === 'mercury' || key === 'mars' || key === 'venus')) continue;
    const ly = [y + base * k + 21, y - base * k - 12].find(
      (ty) =>
        ty > 78 &&
        ty < h - 55 &&
        (Math.abs(x - sx) > 48 || Math.abs(ty - sy - 5) > 31 * k) &&
        !placed.some(([px, py]) => Math.abs(px - x) < 74 && Math.abs(py - ty) < 21) &&
        !planets.some((p) => Math.abs(p.x - x) < 42 && Math.abs(p.y - ty + 4) < 10 + bodies[p.key][3] * k),
    );
    if (ly === undefined) continue;
    placed.push([x, ly]);
    ctx.fillStyle = key === 'earth' ? '#abe3ff' : '#e2e8ff';
    ctx.fillText(lang === 'ar' ? ar : en, x, ly);
  }
  ctx.restore();
}
