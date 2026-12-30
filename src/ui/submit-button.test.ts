import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  DANGER_BUTTON_CLASSES,
  PendingButton,
  SubmitButton,
  guardFormSubmit,
} from '@/ui/submit-button';

describe('SubmitButton and PendingButton', () => {
  it('renders SubmitButton with aria-disabled and aria-busy (no native disabled) when pending', () => {
    const html = renderToStaticMarkup(
      createElement(
        SubmitButton,
        { pending: true, pendingLabel: 'Saving...' },
        'Save',
      ),
    );
    expect(html).toContain('type="submit"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Saving...');
    expect(html).not.toMatch(/\sdisabled=""/);
    expect(html).not.toMatch(/\sdisabled=/);
  });

  it('keeps native disabled on SubmitButton for non-pending missing-condition disables', () => {
    const html = renderToStaticMarkup(
      createElement(
        SubmitButton,
        { disabled: true, pending: false, pendingLabel: 'Saving...' },
        'Save',
      ),
    );
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('aria-disabled="true"');
    expect(html).toContain('Save');
  });

  it('renders PendingButton with aria-disabled and aria-busy (no native disabled) when pending', () => {
    const html = renderToStaticMarkup(
      createElement(
        PendingButton,
        { pending: true, pendingLabel: 'Refreshing...' },
        'Refresh now',
      ),
    );
    expect(html).toContain('type="button"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Refreshing...');
    expect(html).not.toMatch(/\sdisabled=""/);
  });

  it('includes solid aria-disabled styles in DANGER_BUTTON_CLASSES without opacity dimming', () => {
    expect(DANGER_BUTTON_CLASSES).toContain('aria-disabled:border-dashed');
    expect(DANGER_BUTTON_CLASSES).toContain('aria-disabled:bg-mist');
    expect(DANGER_BUTTON_CLASSES).toContain('aria-disabled:text-ink');
    expect(DANGER_BUTTON_CLASSES).not.toContain('opacity-60');
  });

  it('guardFormSubmit prevents default and skips callback when pending', () => {
    const preventDefault = vi.fn();
    const next = vi.fn();
    const event = { preventDefault } as unknown as Parameters<ReturnType<typeof guardFormSubmit>>[0];

    guardFormSubmit(true, next)(event);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();

    guardFormSubmit(false, next)(event);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(event);
  });
});
