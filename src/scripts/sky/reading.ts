/**
 * The catalog stars keep a fixed bearing. Two distant clouds trace separate
 * paths through the margins and a nearer veil of gas drifts across them.
 * All the fine structure is baked by paint-reading-sky.mjs.
 */
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

async function loadMap(name: string) {
  const response = await fetch('/space/reading-' + name + '.webp');
  if (!response.ok) throw new Error(response.statusText);
  return createImageBitmap(await response.blob());
}

export function readingSky(refresh: () => void) {
  let plates: ImageBitmap[] = [];
  let wisp: ImageBitmap | undefined;
  let time = 0;

  async function load() {
    try {
      plates = await Promise.all(['west', 'east'].map(loadMap));
      refresh();
      wisp = await loadMap('wisp');
    } catch {
      // The star catalog still works offline. The two main clouds also
      // work on their own if the optional foreground layer is unavailable.
    }
  }

  function draw(ctx: Context, w: number, h: number, progress: number, landing: number, dt: number, still: boolean) {
    if (!plates.length || landing >= 1) return;
    if (!still) time += dt;

    const width = Math.min(w * 0.72, Math.max(w * 0.36, h * 0.62));
    const height = Math.min(2.2, Math.max(1.35, h / width)) * plates[0].width;
    const drift = still ? 0 : 1;
    const arc = Math.sin(progress * Math.PI * 2);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let side = 0; side < 2; side++) {
      const plate = plates[side];
      const phase = side * 2.7;
      const wave = Math.sin(phase + time * 0.21 + 7 * progress);
      // Vary the depth and scroll rate independently. The two windows meet
      // the same landmarks at each endpoint, even when scrolling backwards.
      const travel = progress + (side ? -0.062 : 0.062) * arc;
      const depth = 1 + drift * (0.07 * Math.sin(phase + 10 * progress) + 0.019 * wave);
      const span = width * depth;
      const crop = height / depth;
      // Reserve some of the exposure for the descent, so it keeps moving
      // upward as Education gives way to the city.
      const y = still ? 0 : travel * (plate.height - 1.26 * height) + landing * (1.26 * height - crop);
      const x = -span * drift * (0.034 + 0.024 * wave + 0.01 * Math.sin(time * 0.34 + phase));
      const rise = landing * h * 0.62;
      ctx.globalAlpha = 0.79 * (1 - landing) * (1 + drift * 0.045 * wave);
      ctx.drawImage(plate, 0, y, plate.width, crop, x, 0, span, h);

      if (wisp && !still) {
        // A closer, starless layer can move relative to the light behind it.
        for (let i = 0; i < 3; i++) {
          const t = time * (0.13 + i * 0.024) + phase + i * 4;
          const r = Math.min(width * (0.41 + 0.07 * Math.sin(t)), h * 0.46);
          const ry = r * (0.78 + i * 0.22);
          const cx = span * (0.14 + 0.09 * Math.sin(t + 4 * progress));
          const cy = h * (0.18 + i * 0.36 + 0.08 * Math.cos(t) - 0.21 * progress) - rise;
          ctx.globalAlpha = (0.19 + 0.095 * Math.cos(t * 1.7)) * (1 - landing);
          ctx.drawImage(wisp, cx - r, cy - ry, 2 * r, 2 * ry);
        }
      }
      if (!side) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
    }
    ctx.restore();
  }

  return { load, draw };
}
