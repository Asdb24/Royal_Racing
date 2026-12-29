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
  onHover?: (code: StandCode | null) => void;
  locale: SeatLocale;
  labels: SeatLabels['standPicker'];
  headingId?: string;
  readOnly?: boolean;
  showAvailability?: boolean;
  showPrices?: boolean;
  compareCodes?: readonly StandCode[];
  onToggleCompare?: (code: StandCode) => void;
  maxCompare?: number;
}

export const StandPicker = memo(function StandPicker({
  stands,
  selectedCode,
  onSelect,
  onHover,
  locale,
  labels,
  headingId,
  readOnly = false,
  showAvailability = true,
  showPrices = true,
  compareCodes,
  onToggleCompare,
  maxCompare = 3,
}: StandPickerProps) {
  const groupName = useId();
  const hasCompare = Boolean(onToggleCompare && compareCodes);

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
              <span className={styles.standPriceCol}>{showPrices ? labels.colPrice : null}</span>
              <span>{labels.colRoof}</span>
              <span>{labels.colView}</span>
              {showAvailability ? <span>{labels.colSeats}</span> : null}
              {showAvailability ? <span>{labels.colWheelchair}</span> : null}
            </div>

            <div className={styles.pickerList}>
              {stands.map((stand) => {
                const isSelected = stand.code === selectedCode;
                const free = safeCount(stand.freeCount);
                const wheelchair = safeCount(stand.wheelchairFreeCount);
                const priceText = formatMoneyMinor(stand.priceMinor, stand.currency, locale);
                const roofText = stand.covered ? labels.coveredYes : labels.coveredNo;
                const seatsTemplate = stand.kind === 'general' ? labels.seatsLeftStanding : labels.seatsLeft;
                const seatsText = free > 0 ? formatLabel(seatsTemplate, { count: free }) : labels.soldOut;
                const wcText = wheelchair > 0 ? formatLabel(labels.wheelchairLeft, { count: wheelchair }) : labels.wheelchairNone;
                const isCompared = compareCodes?.includes(stand.code) ?? false;
                const compareDisabled = !isCompared && (compareCodes?.length ?? 0) >= maxCompare;

                return (
                  <div
                    key={stand.code}
                    id={`stand-${stand.code}`}
                    className={styles.standRow}
                    data-stand-code={stand.code}
                    data-selected={isSelected ? 'true' : 'false'}
                    onMouseEnter={() => onHover?.(stand.code)}
                    onMouseLeave={() => onHover?.(null)}
                    onFocus={() => onHover?.(stand.code)}
                    onBlur={(ev) => {
                      if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
                        onHover?.(null);
                      }
                    }}
                  >
                    <label
                      className={
                        isSelected
                          ? `${styles.standOption} ${styles.standOptionSelected}`
                          : styles.standOption
                      }
                    >
                      <input
                        type="radio"
                        name={groupName}
                        value={stand.code}
                        checked={isSelected}
                        disabled={readOnly}
                        onChange={() => onSelect(stand.code)}
                        className={styles.standRadio}
                      />
                      <div className={styles.standBody}>
                        <div className={styles.standTitleCol}>
                          <div className={styles.standTitleRow}>
                            <span className={styles.standName}>{stand.name}</span>
                            <span className={styles.standBadge}>
                              {stand.kind === 'general' ? labels.standingBadge : labels.reservedBadge}
                            </span>
                          </div>
                          <small className={styles.standDesc}>{stand.description}</small>
                        </div>

                        <div className={styles.standPriceCol}>
                          {showPrices ? <b className={styles.standPrice}>{priceText}</b> : null}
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
                          {showAvailability ? (
                            <>
                              <span className={styles.standMetaItem}>
                                <span className={styles.standMetaLabel}>{labels.colSeats}:</span>
                                <span className={free > 0 ? styles.standMetaValue : styles.standSoldOut}>
                                  {seatsText}
                                </span>
                              </span>
                              <span className={styles.standMetaItem}>
                                <span className={styles.standMetaLabel}>{labels.colWheelchair}:</span>
                                <span className={styles.standMetaValue}>{wcText}</span>
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </label>

                    {hasCompare ? (
                      <label className={styles.compareCheckLabel}>
                        <input
                          type="checkbox"
                          checked={isCompared}
                          disabled={compareDisabled}
                          onChange={() => onToggleCompare?.(stand.code)}
                          className={styles.compareCheckbox}
                        />
                        <span>{formatLabel(labels.compareAdd, { stand: stand.name })}</span>
                      </label>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </fieldset>
    </div>
  );
});
