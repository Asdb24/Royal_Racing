import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { buttonClasses } from '@/ui/button';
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
    expect(html).not.toMatch(/\sdisabled=/);
  });
});

describe('button variant styles', () => {
  it('uses aria-busy wait cursor, guarded hover/active, and solid aria-disabled styles across button variants', () => {
    const primary = buttonClasses('primary');
    const quiet = buttonClasses('quiet');
    const disabledHoverGuard = "[&:not(:disabled):not([aria-disabled='true'])]:";

    for (const classes of [primary, quiet, DANGER_BUTTON_CLASSES]) {
      expect(classes).toContain('aria-busy:cursor-wait');
      expect(classes).toContain(":not([aria-busy='true'])]:cursor-not-allowed");
      expect(classes).not.toContain('aria-disabled:cursor-not-allowed');
      expect(classes).toContain(`${disabledHoverGuard}motion-safe:active:scale-[0.98]`);
      expect(classes).toContain('aria-disabled:border-dashed');
      expect(classes).toContain('aria-disabled:bg-mist');
      expect(classes).toContain('aria-disabled:text-ink');
      expect(classes).not.toContain('opacity-60');
    }

    expect(primary).toContain(`${disabledHoverGuard}hover:bg-turf`);
    expect(quiet).toContain(`${disabledHoverGuard}hover:bg-mist`);
    expect(DANGER_BUTTON_CLASSES).toContain(`${disabledHoverGuard}hover:bg-finish`);
    expect(DANGER_BUTTON_CLASSES).toContain(`${disabledHoverGuard}hover:text-paper`);
  });
});

describe('guardFormSubmit', () => {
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
