import { paintAsphalt, paintConcrete } from 'madness-engine/textures/road';
import { paintGravel, paintPavers, paintTurf } from 'madness-engine/textures/ground';
import { paintMembrane, paintShingles } from 'madness-engine/textures/roofing';
import { paintFacade } from 'madness-engine/textures/facades';

const PAINTERS = { asphalt: paintAsphalt, concrete: paintConcrete, turf: paintTurf, gravel: paintGravel, pavers: paintPavers, shingles: paintShingles, membrane: paintMembrane, facade: paintFacade };

/** Paints one surface off the main thread: the painters are plain pixel maths, so the page keeps moving while they work. */
self.onmessage = ({ data: { name, painter, options } }) => {
  const pixels = PAINTERS[painter](options);
  self.postMessage({ name, pixels }, [pixels.color.buffer, pixels.height.buffer]);
};
