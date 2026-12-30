import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FormErrorSummary, FormStatusBanner } from './form-error';

describe('FormErrorSummary', () => {
  it('always pre-mounts an empty assertive alert region when there are no errors', () => {
    const html = renderToStaticMarkup(
      createElement(FormErrorSummary, {
        title: 'Please fix the following',
        errors: [],
      }),
    );

    expect(html).toContain('data-rr-form-error-summary=""');
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-live="assertive"');
    expect(html).toContain('aria-atomic="true"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('sr-only');
    expect(html).not.toContain('Please fix the following');
  });

  it('prepends fieldLabel or fieldLabels lookup without duplicating an existing prefix', () => {
    const html = renderToStaticMarkup(
      createElement(FormErrorSummary, {
        title: 'Fix errors',
        fieldLabels: { 'stand-1': 'Main stand' },
        errors: [
          { fieldId: 'hold-min', fieldLabel: 'Hold duration', message: 'Enter a whole number.' },
          { fieldId: 'stand-1', message: 'Main stand: Price is too low.' },
          { message: 'General error message.' },
        ],
      }),
    );

    expect(html).toContain('href="#hold-min"');
    expect(html).toContain('Hold duration: Enter a whole number.');
    expect(html).toContain('Main stand: Price is too low.');
    expect(html).not.toContain('Main stand: Main stand:');
    expect(html).toContain('General error message.');
    expect(html).toContain('text-sm');
    expect(html).not.toContain('text-[0.9rem]');
    const descMatch = html.match(/aria-describedby="([^"]+)"/);
    expect(descMatch, 'alert container should expose aria-describedby for error list').not.toBeNull();
    expect(html).toContain(`<ul id="${descMatch![1]}"`);
  });
});

describe('FormStatusBanner', () => {
  it('always renders an accessible live status region on empty and populated SSR', () => {
    const emptyHtml = renderToStaticMarkup(createElement(FormStatusBanner, {}));
    expect(emptyHtml).toContain('data-rr-form-status=""');
    expect(emptyHtml).toContain('role="status"');
    expect(emptyHtml).toContain('aria-live="polite"');
    expect(emptyHtml).toContain('aria-atomic="true"');
    expect(emptyHtml).toContain('sr-only');

    const bannerRef = createRef<HTMLDivElement>();
    const fullHtml = renderToStaticMarkup(
      createElement(FormStatusBanner, {
        message: 'Saved changes.',
        bannerRef,
      }),
    );
    expect(fullHtml).toContain('data-rr-form-status=""');
    expect(fullHtml).toContain('role="status"');
    expect(fullHtml).toContain('aria-live="polite"');
    expect(fullHtml).toContain('Saved changes.');
    expect(fullHtml).toContain('text-sm');
    expect(fullHtml).not.toContain('text-[0.9rem]');
    expect(fullHtml).toContain('focus-visible:outline-[3px]');
  });
});
