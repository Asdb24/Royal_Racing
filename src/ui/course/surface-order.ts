import type { CourseSurface } from './course-geometry';

// Outer to inner, only where a source describes the layout. Others keep the default drawing order.
const SOURCED_SURFACE_ORDER: Readonly<Record<string, readonly CourseSurface[]>> = {
  // https://en.wikipedia.org/wiki/Churchill_Downs
  'churchill-downs': ['dirt', 'turf'],
};

export function sourcedSurfaceOrder(venueSlug: string): readonly CourseSurface[] | undefined {
  return Object.hasOwn(SOURCED_SURFACE_ORDER, venueSlug) ? SOURCED_SURFACE_ORDER[venueSlug] : undefined;
}
