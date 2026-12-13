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

export function drawSun(ctx: Context, x: number, y: number, r: number, clock: number, portrait?: ImageBitmap) {
  ctx.save();
  ctx.translate(x, y);
  const opacity = ctx.globalAlpha;
  ctx.globalCompositeOperation = 'lighter';
  const halo = ctx.createRadialGradient(0, 0, r, 0, 0, r * 9);
  halo.addColorStop(0, '#ff8731b8');
  halo.addColorStop(0.04, '#ff741969');
  halo.addColorStop(0.15, '#ff56182e');
  halo.addColorStop(0.44, '#f848180e');
  halo.addColorStop(1, '#eb321000');
  ctx.fillStyle = halo;
  ctx.fillRect(-9 * r, -9 * r, 18 * r, 18 * r);

  // A broad, soft diffraction streak falls off well before the outer planets.
  ctx.save();
  ctx.scale(9, 0.08);
  const streak = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  streak.addColorStop(0, '#ffba65a0');
  streak.addColorStop(0.45, '#ff922733');
  streak.addColorStop(1, '#ff813000');
  ctx.fillStyle = streak;
  ctx.fillRect(-r, -r, 2 * r, 2 * r);
  ctx.restore();

  // Block background stars and orbit lines under the photosphere. The map
  // is additive, with a disc one third of its width and a luminous rim.
  ctx.globalCompositeOperation = 'source-over';
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, tau);
  if (portrait) {
    ctx.fillStyle = '#070300';
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingQuality = 'medium';
    ctx.rotate(clock * 0.018);
    ctx.drawImage(portrait, -3 * r, -3 * r, 6 * r, 6 * r);
  } else {
    const sphere = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    sphere.addColorStop(0, '#fffad1');
    sphere.addColorStop(0.82, '#ffbe41');
    sphere.addColorStop(1, '#fa7017');
    ctx.fillStyle = sphere;
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
  }

  // A few independently evolving prominences just above the limb.
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4;
    const pulse = 0.5 + 0.5 * Math.sin(clock * (0.54 + 0.05 * i) + 2 * i);
    const height = r * (1.04 + pulse * 0.36);
    ctx.globalAlpha = opacity * (0.16 + 0.58 * pulse);
    ctx.strokeStyle = '#ffac42';
    ctx.lineWidth = Math.max(0.55, 0.013 * r);
    ctx.beginPath();
    ctx.moveTo(r * Math.cos(a), r * Math.sin(a));
    ctx.quadraticCurveTo(
      height * Math.cos(a + 0.16),
      height * Math.sin(a + 0.16),
      r * Math.cos(a + 0.19),
      r * Math.sin(a + 0.19),
    );
    ctx.stroke();
  }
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
