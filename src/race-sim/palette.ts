export type RaceSurface = 'dirt' | 'turf';
export type RaceCountry = 'US' | 'JP';
export type SurfacePalette = { a: string; b: string; dust: string };
export type ColorPair = readonly [fill: string, ink: string];

export const SURFACES: Record<RaceSurface, SurfacePalette> = {
  dirt: { a: '#B08257', b: '#A4774D', dust: '120,80,44' },
  turf: { a: '#83C47A', b: '#93D08A', dust: '92,70,38' },
};

export const RUNNER_COLORS: Record<RaceCountry, readonly ColorPair[]> = {
  US: [
    ['#D7263D', '#fff'],
    ['#FFFFFF', '#15193B'],
    ['#1B3FD6', '#fff'],
    ['#FFD23F', '#15193B'],
    ['#0C7A4D', '#fff'],
    ['#17181C', '#FFD23F'],
    ['#FF8A1F', '#15193B'],
    ['#FF9EC0', '#15193B'],
  ],
  JP: [
    ['#FFFFFF', '#15193B'],
    ['#17181C', '#fff'],
    ['#D7263D', '#fff'],
    ['#1B3FD6', '#fff'],
    ['#FFD23F', '#15193B'],
    ['#0C7A4D', '#fff'],
    ['#FF8A1F', '#15193B'],
    ['#FF9EC0', '#15193B'],
  ],
};

export const COATS: readonly string[] = [
  '#8A4320',
  '#5B321C',
  '#7A4526',
  '#2E1D14',
  '#8F8478',
  '#6A3A1F',
  '#94592F',
  '#4A2A1A',
];
