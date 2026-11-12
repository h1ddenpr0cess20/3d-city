import { onCanvas } from 'madness-engine/textures/pixel-kit';

/**
 * The surfaces of the ground, painted by the engine's own painters
 * (textures/road, textures/ground) in workers, all at once. Each is a tile
 * that wraps, `tile` metres across, with a bump map in the same pixels.
 */
export const SURFACES = {
  asphalt: { painter: 'asphalt', tile: 2, bump: 2.2, rough: 0.93, options: { age: 0.55, cracks: 0.12, stains: 0.3, seed: 1 } },
  lot: { painter: 'asphalt', tile: 2, bump: 2.4, rough: 0.95, small: true, options: { age: 0.8, cracks: 0.35, stains: 0.45, seed: 2 } },
  concrete: { painter: 'concrete', tile: 3, bump: 1.6, rough: 0.9, options: { finish: 'aged', slabs: 1, cracks: 0.3, stains: 0.4, seed: 3 } },
  sidewalk: { painter: 'concrete', tile: 3, bump: 1.6, rough: 0.88, small: true, options: { finish: 'broom', slabs: 2, cracks: 0.25, stains: 0.3, seed: 4 } },
  turf: { painter: 'turf', tile: 1.5, bump: 1.8, rough: 1, options: { health: 0.8, length: 0.35, clover: 0.3, seed: 1 } },
};

/** The pixel size the surfaces are painted at: `?texture=2048` for the best, 1024 to load quickly. */
export const SIZE = Number(new URLSearchParams(globalThis.location?.search ?? '').get('texture')) || 1536;

/** Paints every surface in its own worker; resolves with { name: { size, color, height } }. */
export function paintSurfaces(onEach = () => {}) {
  const painted = {};
  return Promise.all(Object.entries(SURFACES).map(([name, def]) => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./paint.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { painted[name] = data.pixels; worker.terminate(); onEach(name); resolve(); };
    worker.onerror = (e) => { reject(new Error(`painting ${name}: ${e.message}`)); };
    worker.postMessage({ name, painter: def.painter, options: { ...def.options, size: def.small ? Math.min(SIZE, 1024) : SIZE } });
  }))).then(() => painted);
}

/** The textures of a painted surface, on canvases, wrapping. */
export const texturesOf = (GFX, pixels) => onCanvas(GFX, pixels);
