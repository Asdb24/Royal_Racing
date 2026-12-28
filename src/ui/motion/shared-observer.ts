'use client';

type Callback = (entry: IntersectionObserverEntry) => void;

const callbacks = new WeakMap<Element, Callback>();
const observers = new Map<string, IntersectionObserver>();

function getObserver(key: string, rootMargin: string, threshold: number): IntersectionObserver {
  let observer = observers.get(key);
  if (observer) return observer;

  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        callbacks.get(entry.target)?.(entry);
      }
    },
    { rootMargin, threshold },
  );
  observers.set(key, observer);
  return observer;
}

export function observeElement(
  el: Element,
  callback: Callback,
  rootMargin = '0px 0px -8% 0px',
  threshold = 0.01,
): () => void {
  const key = `${rootMargin}|${threshold}`;
  const observer = getObserver(key, rootMargin, threshold);
  callbacks.set(el, callback);
  observer.observe(el);

  return () => {
    callbacks.delete(el);
    observer.unobserve(el);
  };
}
