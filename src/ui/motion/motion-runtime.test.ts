import { describe, expect, it, vi } from 'vitest';
import { mutationsContainRevealNode, REVEAL_SELECTOR } from './motion-runtime';

function makeElement(matchesReveal: boolean, containsReveal: boolean): Node {
  return {
    nodeType: 1,
    matches: vi.fn((sel: string) => sel === REVEAL_SELECTOR && matchesReveal),
    querySelector: vi.fn((sel: string) => (sel === REVEAL_SELECTOR && containsReveal ? ({} as Element) : null)),
  } as unknown as Node;
}

describe('mutationsContainRevealNode (C-32)', () => {
  it('ignores non-element nodes and elements without reveal targets', () => {
    const textNode = { nodeType: 3 } as unknown as Node;
    const plainEl = makeElement(false, false);

    expect(
      mutationsContainRevealNode([{ addedNodes: [textNode, plainEl] }], REVEAL_SELECTOR),
    ).toBe(false);
  });

  it('returns true when an added element itself matches the reveal selector', () => {
    const revealEl = makeElement(true, false);

    expect(
      mutationsContainRevealNode([{ addedNodes: [revealEl] }], REVEAL_SELECTOR),
    ).toBe(true);
  });

  it('returns true when an added element contains a descendant matching the reveal selector', () => {
    const wrapperEl = makeElement(false, true);

    expect(
      mutationsContainRevealNode([{ addedNodes: [wrapperEl] }], REVEAL_SELECTOR),
    ).toBe(true);
  });
});
