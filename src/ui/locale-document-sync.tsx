'use client';

import { useLayoutEffect } from 'react';

export function LocaleDocumentSync({
  locale,
  jaFontClass,
}: {
  locale: string;
  jaFontClass: string;
}) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (root.lang !== locale) {
      root.lang = locale;
    }

    const classes = jaFontClass.split(/\s+/).filter(Boolean);
    if (locale === 'ja') {
      root.classList.add(...classes);
    } else {
      root.classList.remove(...classes);
    }
  }, [locale, jaFontClass]);

  return null;
}
