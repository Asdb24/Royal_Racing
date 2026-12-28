'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';

export interface SectionBillingProps {
  companyName: string;
  address: string;
  taxId: string;
  onCompanyNameChange: (value: string) => void;
  onAddressChange: (value: string) => void;
  onTaxIdChange: (value: string) => void;
  fieldErrors: Record<string, string>;
  defaultOpen: boolean;
}

export function SectionBilling({
  companyName,
  address,
  taxId,
  onCompanyNameChange,
  onAddressChange,
  onTaxIdChange,
  fieldErrors,
  defaultOpen,
}: SectionBillingProps) {
  const t = useTranslations('checkout');
  const companyError = fieldErrors['billing-company'];
  const addressError = fieldErrors['billing-address'];
  const taxIdError = fieldErrors['billing-tax-id'];
  const hasError = Boolean(companyError || addressError || taxIdError);
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <section
      aria-labelledby="checkout-step-2"
      className="border-t border-rule pt-6"
    >
      <h2 id="checkout-step-2" className="text-[1.45rem] font-semibold text-ink">
        {t('step2Heading')}
      </h2>
      <p className="mt-1 max-w-[65ch] text-sm text-muted">{t('step2Hint')}</p>

      <details
        open={isOpen || hasError}
        onToggle={(event) => setIsOpen(event.currentTarget.open)}
        className="group mt-4 rounded-[6px] border border-field bg-surface"
      >
        <summary className="flex min-h-[48px] cursor-pointer items-center justify-between gap-3 px-4 py-3 text-base font-medium text-ink">
          <span>{t('step2Toggle')}</span>
          <span aria-hidden="true" className="text-lg leading-none group-open:hidden">
            +
          </span>
          <span aria-hidden="true" className="hidden text-lg leading-none group-open:inline">
            −
          </span>
        </summary>

        <div className="space-y-4 border-t border-rule p-4">
          <Field
            id="billing-company"
            label={t('companyNameLabel')}
            error={companyError}
          >
            <input
              id="billing-company"
              name="companyName"
              type="text"
              autoComplete="organization"
              dir="auto"
              maxLength={200}
              value={companyName}
              onChange={(event) => onCompanyNameChange(event.target.value)}
              aria-invalid={companyError ? true : undefined}
              aria-describedby={fieldDescribedBy('billing-company', {
                hasError: Boolean(companyError),
              })}
              className={inputClasses(Boolean(companyError))}
            />
          </Field>

          <Field
            id="billing-address"
            label={t('addressLabel')}
            error={addressError}
          >
            <textarea
              id="billing-address"
              name="address"
              rows={3}
              autoComplete="street-address"
              dir="auto"
              maxLength={400}
              value={address}
              onChange={(event) => onAddressChange(event.target.value)}
              aria-invalid={addressError ? true : undefined}
              aria-describedby={fieldDescribedBy('billing-address', {
                hasError: Boolean(addressError),
              })}
              className={inputClasses(Boolean(addressError))}
            />
          </Field>

          <Field id="billing-tax-id" label={t('taxIdLabel')} error={taxIdError}>
            <input
              id="billing-tax-id"
              name="taxId"
              type="text"
              dir="auto"
              maxLength={64}
              value={taxId}
              onChange={(event) => onTaxIdChange(event.target.value)}
              aria-invalid={taxIdError ? true : undefined}
              aria-describedby={fieldDescribedBy('billing-tax-id', {
                hasError: Boolean(taxIdError),
              })}
              className={inputClasses(Boolean(taxIdError))}
            />
          </Field>
        </div>
      </details>
    </section>
  );
}
