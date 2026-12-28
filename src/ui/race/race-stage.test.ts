import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('RaceStage reduced-motion and RaceCanvas lazy workspace (L10)', () => {
  it('checks prefers-reduced-motion directly in RaceStage', () => {
    const src = readFileSync(path.resolve(process.cwd(), 'src/ui/race/race-stage.tsx'), 'utf8');
    expect(src).toContain("prefers-reduced-motion: reduce");
    expect(src).toContain('matchMedia');
  });

  it('lazy-initializes DrawWorkspace in RaceCanvas useEffect instead of on every render', () => {
    const src = readFileSync(path.resolve(process.cwd(), 'src/ui/race/race-canvas.tsx'), 'utf8');
    expect(src).not.toMatch(/useRef\(createDrawWorkspace/);
    expect(src).toContain('wsRef.current ??= createDrawWorkspace(8)');
  });
});
