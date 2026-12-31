type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function defaultOptionIndex(select: HTMLSelectElement): number {
  return Math.max(0, [...select.options].findIndex((option) => option.defaultSelected));
}

function replaySelect(select: HTMLSelectElement): (() => void) | null {
  if (select.multiple || select.selectedIndex === defaultOptionIndex(select)) return null;
  const chosen = select.value;
  return () => {
    select.value = chosen;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
}

function replayToggle(input: HTMLInputElement): (() => void) | null {
  const changed = input.checked !== input.defaultChecked;
  if (!changed || (input.type === 'radio' && !input.checked)) return null;
  const chosen = input.checked;
  return () => {
    input.checked = !chosen;
    input.click();
  };
}

function replayText(field: HTMLInputElement | HTMLTextAreaElement): (() => void) | null {
  if (field.value === field.defaultValue) return null;
  const typed = field.value;
  const { selectionStart, selectionEnd } = field;
  return () => {
    // React ignores an input event whose value it has already seen. Its own setter records the
    // default first, so the typed value, set through the prototype, counts as new.
    field.value = field.defaultValue;
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, typed);
    if (document.activeElement === field && selectionStart !== null) {
      field.setSelectionRange(selectionStart, selectionEnd);
    }
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
}

function isDisabled(control: Control): boolean {
  return control.disabled || Boolean(control.matches?.(':disabled'));
}

function replayFor(control: Control): (() => void) | null {
  if (isDisabled(control)) return null;
  if (control instanceof HTMLSelectElement) return replaySelect(control);
  if (control instanceof HTMLTextAreaElement) return replayText(control);
  if (control.type === 'hidden' || control.type === 'file') return null;
  return control.type === 'checkbox' || control.type === 'radio' ? replayToggle(control) : replayText(control);
}

/** Notes what was filled in before now and returns a function that tells React about each one. */
export function captureEarlyInput(scope: ParentNode): () => void {
  const replays = [...scope.querySelectorAll<Control>('input, select, textarea')].flatMap((control) => {
    const replay = replayFor(control);
    return replay ? [{ control, replay }] : [];
  });
  return () => {
    for (const { control, replay } of replays) {
      if (control.isConnected && !isDisabled(control)) replay();
    }
  };
}
