/**
 * React resets a form after every action. It carries typed text over, but not the choice in a
 * controlled select, checkbox or radio: those fall back to what the page opened with, while the
 * component still believes in the visitor's choice, and the next submit sends the wrong one.
 * Making the current choice the default just before the reset keeps the two the same.
 */
function makeChoicesDefault(form: HTMLFormElement): void {
  for (const control of form.elements) {
    if (control instanceof HTMLSelectElement) {
      const chosen = [...control.options].map((option) => option.selected);
      [...control.options].forEach((option, index) => {
        option.defaultSelected = chosen[index] ?? false;
      });
    } else if (
      control instanceof HTMLInputElement &&
      (control.type === 'checkbox' || control.type === 'radio')
    ) {
      control.defaultChecked = control.checked;
    }
  }
}

export function keepChosenOptions(form: HTMLFormElement): () => void {
  const onReset = () => makeChoicesDefault(form);
  form.addEventListener('reset', onReset);
  return () => form.removeEventListener('reset', onReset);
}
