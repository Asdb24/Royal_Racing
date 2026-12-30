import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';

export function ContentTextInput({
  id,
  name,
  label,
  value,
  onChange,
  error,
  hint,
  required,
  readOnly,
  inputMode,
  placeholder,
  list,
  type = 'text',
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  error?: string;
  hint?: string;
  required?: boolean;
  readOnly?: boolean;
  inputMode?: 'text' | 'numeric' | 'decimal' | 'url';
  placeholder?: string;
  list?: string;
  type?: 'text' | 'url';
}) {
  return (
    <Field id={id} label={label} hint={hint} error={error} required={required}>
      <input
        id={id}
        name={name}
        type={type}
        inputMode={inputMode}
        required={required}
        readOnly={readOnly}
        placeholder={placeholder}
        list={list}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={fieldDescribedBy(id, { hasHint: Boolean(hint), hasError: Boolean(error) })}
        className={`${inputClasses(Boolean(error))} text-base read-only:bg-mist read-only:text-muted`}
      />
    </Field>
  );
}

export function ContentSelectInput({
  id,
  name,
  label,
  value,
  onChange,
  options,
  error,
  hint,
  required,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  options: readonly { value: string; label: string }[];
  error?: string;
  hint?: string;
  required?: boolean;
}) {
  return (
    <Field id={id} label={label} hint={hint} error={error} required={required}>
      <select
        id={id}
        name={name}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={fieldDescribedBy(id, { hasHint: Boolean(hint), hasError: Boolean(error) })}
        className={`${inputClasses(Boolean(error))} text-base`}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function ContentTextareaInput({
  id,
  name,
  label,
  value,
  onChange,
  error,
  hint,
  required,
  rows = 3,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  error?: string;
  hint?: string;
  required?: boolean;
  rows?: number;
}) {
  return (
    <Field id={id} label={label} hint={hint} error={error} required={required}>
      <textarea
        id={id}
        name={name}
        rows={rows}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={fieldDescribedBy(id, { hasHint: Boolean(hint), hasError: Boolean(error) })}
        className={`${inputClasses(Boolean(error))} min-h-[5.5rem] py-2.5 text-base`}
      />
    </Field>
  );
}

export function ContentCheckboxField({
  id,
  name,
  label,
  checked,
  onChange,
}: {
  id: string;
  name: string;
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label
      htmlFor={id}
      className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-[6px] border border-field bg-surface px-3 py-2 text-base text-ink has-[:disabled]:cursor-not-allowed has-[:disabled]:bg-mist has-[:disabled]:text-muted"
    >
      <input
        id={id}
        name={name}
        type="checkbox"
        value="true"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-5 w-5 shrink-0 accent-turf"
      />
      <span>{label}</span>
    </label>
  );
}
