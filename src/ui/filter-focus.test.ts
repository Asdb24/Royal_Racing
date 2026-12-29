import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelFilterFocus, consumeFilterFocus, requestFilterFocus } from './filter-focus';

function makeElement() {
  return { focus: vi.fn(), scrollIntoView: vi.fn() };
}

const search = makeElement();
const body = makeElement();
let chips: ReturnType<typeof makeElement>[] = [];
const doc = {
  body,
  documentElement: makeElement(),
  activeElement: body as unknown,
  querySelector: (selector: string) => (selector.includes('name="q"') ? search : null),
  querySelectorAll: () => chips,
};
const location = { pathname: '/season' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { location });
  location.pathname = '/season';
  doc.activeElement = body;
  chips = [];
  search.focus.mockClear();
  search.scrollIntoView.mockClear();
  cancelFilterFocus();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('filter focus after a filter link', () => {
  it('moves to the search box and brings it into view when focus was lost', () => {
    requestFilterFocus({ kind: 'search' });
    expect(consumeFilterFocus()).toBe(true);
    expect(search.focus).toHaveBeenCalledTimes(1);
    expect(search.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(consumeFilterFocus()).toBe(false);
  });

  it('moves on when focus is still on the link that was used', () => {
    const link = makeElement() as unknown as Element;
    doc.activeElement = link;
    requestFilterFocus({ kind: 'search' }, link);
    expect(consumeFilterFocus()).toBe(true);
  });

  it('picks the chip that took the removed one’s place', () => {
    chips = [makeElement(), makeElement()];
    requestFilterFocus({ kind: 'chip', index: 5 });
    expect(consumeFilterFocus()).toBe(true);
    expect(chips[1]!.focus).toHaveBeenCalledTimes(1);
    expect(search.focus).not.toHaveBeenCalled();
  });

  it('never takes focus from an element the visitor moved to', () => {
    requestFilterFocus({ kind: 'search' });
    doc.activeElement = makeElement();
    expect(consumeFilterFocus()).toBe(false);
    doc.activeElement = body;
    expect(consumeFilterFocus()).toBe(false);
    expect(search.focus).not.toHaveBeenCalled();
  });

  it('forgets the request on another page or after a long wait', () => {
    requestFilterFocus({ kind: 'search' });
    location.pathname = '/venues';
    expect(consumeFilterFocus()).toBe(false);

    requestFilterFocus({ kind: 'search' });
    vi.advanceTimersByTime(10_001);
    expect(consumeFilterFocus()).toBe(false);
    expect(search.focus).not.toHaveBeenCalled();
  });
});
