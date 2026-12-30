import { isValidElement, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DialogTriggerLink, openDialogAtHeading } from './dialog-trigger-link';

interface TriggerProps {
  href: string;
  'aria-haspopup': string;
  onClick: (event: Partial<MouseEvent>) => void;
  onKeyDown: (event: Partial<KeyboardEvent>) => void;
}

function trigger(onOpen: () => void): TriggerProps {
  const element: unknown = DialogTriggerLink({ href: '/tickets/T1/transfer', onOpen, children: 'Send' });
  expect(isValidElement(element)).toBe(true);
  return (element as ReactElement<TriggerProps>).props;
}

describe('DialogTriggerLink', () => {
  it('opens on a plain click and leaves new-tab clicks to the browser', () => {
    const onOpen = vi.fn();
    const props = trigger(onOpen);
    const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, preventDefault: vi.fn() };
    props.onClick(plain);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(plain.preventDefault).toHaveBeenCalledTimes(1);

    const newTab = { ...plain, ctrlKey: true, preventDefault: vi.fn() };
    props.onClick(newTab);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(newTab.preventDefault).not.toHaveBeenCalled();
    expect(props.href).toBe('/tickets/T1/transfer');
    expect(props['aria-haspopup']).toBe('dialog');
  });

  it('opens once with Space without scrolling the page', () => {
    const onOpen = vi.fn();
    const props = trigger(onOpen);
    const preventDefault = vi.fn();
    props.onKeyDown({ key: ' ', repeat: false, preventDefault });
    props.onKeyDown({ key: ' ', repeat: true, preventDefault });
    props.onKeyDown({ key: 'Tab', repeat: false, preventDefault });
    props.onKeyDown({ key: ' ', shiftKey: true, repeat: false, preventDefault });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalledTimes(2);
  });
});

describe('openDialogAtHeading', () => {
  it('opens once and moves the focus from the confirm button to the heading', () => {
    const steps: string[] = [];
    const heading = { focus: () => steps.push('focus') };
    const dialog = {
      open: false,
      showModal() { this.open = true; steps.push('open'); },
      querySelector: (selector: string) => (selector === '[data-dialog-heading]' ? heading : null),
    };
    openDialogAtHeading(dialog as unknown as HTMLDialogElement);
    openDialogAtHeading(dialog as unknown as HTMLDialogElement);
    openDialogAtHeading(null);
    expect(steps).toEqual(['open', 'focus']);
  });
});
