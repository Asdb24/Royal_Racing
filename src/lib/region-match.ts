export interface RegionPair {
  country: string;
  region: string;
}

export type CanonicalRegionResolution =
  | { kind: 'none'; region: undefined }
  | { kind: 'matched'; region: string }
  | { kind: 'dropped'; region: undefined }
  | { kind: 'unknown'; region: undefined };

export function resolveCanonicalRegion(
  venues: readonly RegionPair[],
  country: string | undefined,
  regionRaw: string | undefined,
): CanonicalRegionResolution {
  if (!regionRaw) return { kind: 'none', region: undefined };
  const lower = regionRaw.toLowerCase();
  if (country) {
    const inCountry = venues.find(
      (v) => v.country === country && v.region.toLowerCase() === lower,
    );
    if (inCountry) return { kind: 'matched', region: inCountry.region };
    const elsewhere = venues.some((v) => v.region.toLowerCase() === lower);
    return elsewhere
      ? { kind: 'dropped', region: undefined }
      : { kind: 'unknown', region: undefined };
  }
  const anyMatch = venues.find((v) => v.region.toLowerCase() === lower);
  return anyMatch
    ? { kind: 'matched', region: anyMatch.region }
    : { kind: 'unknown', region: undefined };
}

export function dropMismatchedRegion(
  country: string | undefined,
  region: string | undefined,
  regions: readonly RegionPair[],
): string | undefined {
  const res = resolveCanonicalRegion(regions, country, region);
  return res.kind === 'matched' ? res.region : undefined;
}
