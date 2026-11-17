import styles from './loading-state.module.css';
import type { CSSProperties } from 'react';

type LoadingStateProps = {
  label?: string;
  variant?: 'page' | 'cards' | 'rows' | 'menu' | 'special';
  count?: number;
};

export function LoadingState({ label = 'Loading DINEX data', variant = 'cards', count = 3 }: LoadingStateProps) {
  const blocks = Array.from({ length: count }, (_, index) => index);
  return <div className={`${styles.region} ${variant === 'page' ? styles.page : ''}`} role="status" aria-live="polite" aria-busy="true">
    <div className={styles.status}><span className={styles.spinner} aria-hidden="true"/><span>{label}</span></div>
    {variant !== 'page' && <div className={`${styles.blocks}${variant === 'special' ? ` ${styles.specialBlocks}` : ''}`} style={{ '--columns': variant === 'rows' || variant === 'special' ? 1 : variant === 'menu' ? 2 : 3 } as CSSProperties}>
      {blocks.map((block) => variant === 'special'
        ? <div className={styles.specialBlock} key={block} aria-hidden="true"><div className={styles.specialIcon}/><div className={styles.specialCopy}><div className={`${styles.line} ${styles.short}`}/><div className={styles.line}/><div className={`${styles.line} ${styles.short}`}/></div></div>
        : <div className={styles.block} key={block} aria-hidden="true"><div className={`${styles.line} ${styles.short}`}/><div className={styles.line}/><div className={styles.line}/><div className={styles.line}/></div>)}
    </div>}
  </div>;
}
