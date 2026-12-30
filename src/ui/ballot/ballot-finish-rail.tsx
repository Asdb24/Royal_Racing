import styles from './ballot-proof.module.css';

export function BallotFinishRail({ verified }: { verified: boolean }) {
  return (
    <div
      className={styles.railWrap}
      data-verified={verified ? 'true' : 'false'}
      aria-hidden="true"
    >
      <svg viewBox="0 0 640 48" className="block h-12 w-full" fill="none">
        <line x1="0" y1="18" x2="640" y2="18" stroke="var(--color-rule)" strokeWidth="2" />
        <line x1="0" y1="32" x2="640" y2="32" stroke="var(--color-rule)" strokeWidth="2" />
        <g className={styles.runner}>
          <line x1="24" y1="18" x2="548" y2="18" stroke="var(--color-ink)" strokeWidth="2.2" />
          <line x1="24" y1="32" x2="548" y2="32" stroke="var(--color-ink)" strokeWidth="1.2" />
          <circle cx="548" cy="25" r="5" fill="var(--color-ink)" />
        </g>
        <g className={styles.finishPost}>
          <line x1="560" y1="8" x2="560" y2="42" stroke="var(--color-finish)" strokeWidth="3.5" />
          <circle cx="560" cy="8" r="5" fill="var(--color-finish)" />
        </g>
      </svg>
    </div>
  );
}
