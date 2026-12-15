/**
 * A continuous pair of illustrated nebulae behind the catalog stars. Scroll
 * samples a window in each plate, so the two sides stay in register on the
 * way back up. All the fine structure is baked by paint-reading-sky.mjs.
 */
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function readingSky(refresh: () => void) {
  let plates: ImageBitmap[] = [];

  async function load() {
    try {
      plates = await Promise.all(
        ['west', 'east'].map(async (side) => {
          const response = await fetch('/space/reading-' + side + '.webp');
          if (!response.ok) throw new Error(response.statusText);
          return createImageBitmap(await response.blob());
        }),
      );
      refresh();
    } catch {
      // Offline or missing bitmap support: keep the local star atlas and Milky Way.
    }
  }

  function draw(ctx: Context, w: number, h: number, progress: number, opacity: number) {
    if (!plates.length || opacity <= 0) return;
    const width = Math.min(w * 0.72, Math.max(w * 0.36, h * 0.62));
    const height = Math.min(2.2, Math.max(1.35, h / width)) * plates[0].width;
    const y = progress * (plates[0].height - height);
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(plates[0], 0, y, plates[0].width, height, 0, 0, width, h);
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(plates[1], 0, y, plates[1].width, height, 0, 0, width, h);
    ctx.restore();
  }

  return { load, draw };
}
