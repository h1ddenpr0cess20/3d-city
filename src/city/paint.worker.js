import { paintAsphalt, paintConcrete } from 'madness-engine/textures/road';
import { paintTurf } from 'madness-engine/textures/ground';

const PAINTERS = { asphalt: paintAsphalt, concrete: paintConcrete, turf: paintTurf };

/** Paints one surface off the main thread: the painters are plain pixel maths, so the page keeps moving while they work. */
self.onmessage = ({ data: { name, painter, options } }) => {
  const pixels = PAINTERS[painter](options);
  self.postMessage({ name, pixels }, [pixels.color.buffer, pixels.height.buffer]);
};
