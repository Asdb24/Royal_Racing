import type { SeatLabels } from './labels';
import { SeatLegendIcon } from './seat-glyphs';
import styles from './seat-legend.module.css';

export interface SeatLegendProps {
  labels: SeatLabels['legend'];
}

export function SeatLegend({ labels }: SeatLegendProps) {
  return (
    <ul className={styles.legend} aria-label={labels.aria}>
      <li className={styles.legendItem}>
        <span className={styles.legendIcon}>
          <SeatLegendIcon state="free" type="standard" />
        </span>
        <span>{labels.free}</span>
      </li>
      <li className={styles.legendItem}>
        <span className={styles.legendIcon}>
          <SeatLegendIcon state="held" type="standard" />
        </span>
        <span>{labels.held}</span>
      </li>
      <li className={styles.legendItem}>
        <span className={styles.legendIcon}>
          <SeatLegendIcon state="waitlist_held" type="standard" />
        </span>
        <span>{labels.waitlist_held}</span>
      </li>
      <li className={styles.legendItem}>
        <span className={styles.legendIcon}>
          <SeatLegendIcon state="sold" type="standard" />
        </span>
        <span>{labels.sold}</span>
      </li>
      <li className={styles.legendItem}>
        <span className={styles.legendIcon}>
          <SeatLegendIcon state="mine" type="standard" />
        </span>
        <span>{labels.mine}</span>
      </li>
      <li className={styles.legendItem}>
        <span className={styles.legendIcon}>
          <SeatLegendIcon state="free" type="wheelchair" />
        </span>
        <span>{labels.wheelchair}</span>
      </li>
      <li className={styles.legendItem}>
        <span className={styles.legendIcon}>
          <SeatLegendIcon state="free" type="companion" />
        </span>
        <span>{labels.companion}</span>
      </li>
    </ul>
  );
}
