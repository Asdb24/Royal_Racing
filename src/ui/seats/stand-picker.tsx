'use client';

import { memo, useId } from 'react';
import { formatMoneyMinor } from './format-money';
import { formatLabel, type SeatLabels } from './labels';
import shared from './shared.module.css';
import styles from './stand-picker.module.css';
import type { SeatLocale, StandCode, StandSummary } from './types';

function safeCount(count: number): number {
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

export interface StandPickerProps {
  stands: readonly StandSummary[];
  selectedCode: StandCode;
  onSelect: (code: StandCode) => void;
  locale: SeatLocale;
  labels: SeatLabels['standPicker'];
  headingId?: string;
}

export const StandPicker = memo(function StandPicker({
  stands,
  selectedCode,
  onSelect,
  locale,
  labels,
  headingId,
}: StandPickerProps) {
  const groupName = useId();

  return (
    <div className={styles.pickerContainer}>
      <fieldset className={styles.pickerFieldset}>
        <legend id={headingId} className={styles.pickerLegend}>
          {labels.legend}
        </legend>

        {stands.length === 0 ? (
          <p className={shared.emptyBox}>{labels.empty}</p>
        ) : (
          <>
            <div className={styles.pickerHeader} aria-hidden="true">
              <span />
              <span>{labels.colStand}</span>
              <span className={styles.standPriceCol}>{labels.colPrice}</span>
              <span>{labels.colRoof}</span>
              <span>{labels.colView}</span>
              <span>{labels.colSeats}</span>
              <span>{labels.colWheelchair}</span>
            </div>

            <div className={styles.pickerList}>
              {stands.map((stand) => {
                const isSelected = stand.code === selectedCode;
                const free = safeCount(stand.freeCount);
                const wheelchair = safeCount(stand.wheelchairFreeCount);
                const priceText = formatMoneyMinor(stand.priceMinor, stand.currency, locale);
                const roofText = stand.covered ? labels.coveredYes : labels.coveredNo;
                const seatsText =
                  free > 0
                    ? formatLabel(labels.seatsLeft, { count: free })
                    : labels.soldOut;
                const wcText =
                  wheelchair > 0
                    ? formatLabel(labels.wheelchairLeft, { count: wheelchair })
                    : labels.wheelchairNone;

                const optionClass = isSelected
                  ? `${styles.standOption} ${styles.standOptionSelected}`
                  : styles.standOption;

                return (
                  <label key={stand.code} className={optionClass}>
                    <input
                      type="radio"
                      name={groupName}
                      value={stand.code}
                      checked={isSelected}
                      onChange={() => onSelect(stand.code)}
                      className={styles.standRadio}
                    />
                    <div className={styles.standBody}>
                      <div className={styles.standTitleCol}>
                        <div className={styles.standTitleRow}>
                          <span className={styles.standName}>{stand.name}</span>
                          <span className={styles.standBadge}>
                            {stand.kind === 'general'
                              ? labels.standingBadge
                              : labels.reservedBadge}
                          </span>
                        </div>
                        <small className={styles.standDesc}>{stand.description}</small>
                      </div>

                      <div className={styles.standPriceCol}>
                        <b className={styles.standPrice}>{priceText}</b>
                      </div>

                      <div className={styles.standMeta}>
                        <span className={styles.standMetaItem}>
                          <span className={styles.standMetaLabel}>{labels.colRoof}:</span>
                          <span className={styles.standMetaValue}>{roofText}</span>
                        </span>
                        <span className={styles.standMetaItem}>
                          <span className={styles.standMetaLabel}>{labels.colView}:</span>
                          <span className={styles.standMetaValue}>{stand.viewLabel}</span>
                        </span>
                        <span className={styles.standMetaItem}>
                          <span className={styles.standMetaLabel}>{labels.colSeats}:</span>
                          <span
                            className={
                              free > 0 ? styles.standMetaValue : styles.standSoldOut
                            }
                          >
                            {seatsText}
                          </span>
                        </span>
                        <span className={styles.standMetaItem}>
                          <span className={styles.standMetaLabel}>{labels.colWheelchair}:</span>
                          <span className={styles.standMetaValue}>{wcText}</span>
                        </span>
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </>
        )}
      </fieldset>
    </div>
  );
});
