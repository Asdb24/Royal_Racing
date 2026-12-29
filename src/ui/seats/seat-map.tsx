'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { SEAT_LAYOUT, pickDefaultMobileBlock, seatKey } from './geometry';
import { formatLabel, type SeatLabels } from './labels';
import { SeatLegend } from './seat-legend';
import { SeatMapCanvas } from './seat-map-canvas';
import styles from './seat-map.module.css';
import { SeatMinimap } from './seat-minimap';
import { getInitialActiveSeatKey, resolveSeatKeyMove } from './seat-navigation';
import shared from './shared.module.css';
import type {
  CurrencyCode,
  SeatBlock,
  SeatFocusTarget,
  SeatItem,
  SeatLocale,
  TrackSurface,
} from './types';
import { useBlockSwipe, useIsMobileViewport, useKeyboardHint, useSeatRowHighlight } from './use-seat-map-controls';
import { useSeatToggle } from './use-seat-toggle';

function indexSeatsByKey(seats: readonly SeatItem[]): Map<string, SeatItem> {
  const map = new Map<string, SeatItem>();
  for (const seat of seats) {
    const key = seatKey(seat.row, seat.number);
    if (!map.has(key) && SEAT_LAYOUT.byKey.has(key)) map.set(key, seat);
  }
  return map;
}

function getSeatKeyFromEvent(target: EventTarget | null): string | null {
  return (target as Element | null)?.closest('[data-seat-key]')?.getAttribute('data-seat-key') ?? null;
}

export interface SeatMapProps {
  seats: readonly SeatItem[];
  selectedIds: ReadonlySet<number | string>;
  standName: string;
  priceMinor?: number;
  currency?: CurrencyCode;
  locale: SeatLocale;
  surface: TrackSurface;
  labels: SeatLabels;
  maxSeats?: number;
  activeSeat?: SeatFocusTarget | null;
  onToggleSeat: (seat: SeatItem) => void;
  onActiveSeatChange?: (seat: SeatItem) => void;
  onLimitReached?: (maxSeats: number) => void;
  errorMessage?: string | null;
  showZoomControls?: boolean;
  trackShape?: 'oval' | 'straight';
}

export function SeatMap(props: SeatMapProps) {
  const {
    seats, selectedIds, standName, priceMinor, currency = 'USD',
    locale, surface, labels, maxSeats = DEFAULT_BOOKING_LIMITS.ticketsPerDay, activeSeat = null,
    onToggleSeat, onActiveSeatChange, onLimitReached,
    errorMessage = null, showZoomControls = true, trackShape = 'oval',
  } = props;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const pendingFocusKeyRef = useRef<string | null>(null);
  const isMobile = useIsMobileViewport();
  const { showHint, revealFromKeyboard, handleMapFocus, hideHint } = useKeyboardHint();
  const { statusMessage, limitAttempted, attemptToggle, announceBlock } = useSeatToggle(
    selectedIds, maxSeats, labels, onToggleSeat, onLimitReached,
  );
  const [userZoom, setUserZoom] = useState<{ stand: string; isMobile: boolean; block: SeatBlock | 'all' } | null>(null);
  const [localActiveKey, setLocalActiveKey] = useState<string | null>(null);
  const [pressingKey, setPressingKey] = useState<string | null>(null);

  const seatByKey = useMemo(() => indexSeatsByKey(seats), [seats]);
  const availableKeys = useMemo(() => new Set(seatByKey.keys()), [seatByKey]);
  const validSeats = useMemo(() => [...seatByKey.values()], [seatByKey]);
  const defaultMobileBlock = useMemo(() => pickDefaultMobileBlock(validSeats), [validSeats]);
  const [lastBlock, setLastBlock] = useState<SeatBlock | null>(null);
  const zoomBlock: SeatBlock | 'all' = userZoom && userZoom.stand === standName && userZoom.isMobile === isMobile ? userZoom.block : isMobile ? defaultMobileBlock : 'all';
  const derivedActiveKey = useMemo(
    () => getInitialActiveSeatKey(validSeats, activeSeat, selectedIds),
    [validSeats, activeSeat, selectedIds],
  );
  const visibleSeats = useMemo(
    () => (zoomBlock === 'all' ? validSeats : validSeats.filter((s) => s.block === zoomBlock)),
    [validSeats, zoomBlock],
  );
  const visibleKeys = useMemo(() => new Set(visibleSeats.map((s) => seatKey(s.row, s.number))), [visibleSeats]);
  const rawActiveKey = localActiveKey && availableKeys.has(localActiveKey) ? localActiveKey : derivedActiveKey;
  const activeKey = rawActiveKey && visibleKeys.has(rawActiveKey)
    ? rawActiveKey
    : getInitialActiveSeatKey(visibleSeats, activeSeat, selectedIds);

  const setZoomBlock = useCallback((next: SeatBlock | 'all', announce = true) => {
    setUserZoom({ stand: standName, isMobile, block: next });
    if (next !== 'all') {
      setLastBlock(next);
      if (announce) announceBlock(next);
    }
  }, [standName, isMobile, announceBlock]);

  const stepBlock = useCallback((dir: -1 | 1) => {
    if (zoomBlock === 'all') return;
    const next = Math.max(1, Math.min(4, zoomBlock + dir)) as SeatBlock;
    if (next !== zoomBlock) setZoomBlock(next);
  }, [zoomBlock, setZoomBlock]);

  const swipe = useBlockSwipe(zoomBlock !== 'all' && validSeats.length > 0, stepBlock);

  useEffect(() => {
    const targetKey = pendingFocusKeyRef.current;
    if (!targetKey) return;
    const node = svgRef.current?.querySelector<SVGGElement>(`[data-seat-key="${targetKey}"]`);
    if (node) {
      pendingFocusKeyRef.current = null;
      node.focus();
    }
  }, [zoomBlock]);

  const onSvgPointerDown = useCallback((event: PointerEvent<SVGSVGElement>) => {
    hideHint();
    const key = getSeatKeyFromEvent(event.target);
    if (key && seatByKey.has(key)) setPressingKey(key);
  }, [hideHint, seatByKey]);

  const onSvgClick = useCallback((event: MouseEvent<SVGSVGElement>) => {
    setPressingKey(null);
    if (swipe.consumeSwipeFlag()) return;
    const key = getSeatKeyFromEvent(event.target);
    const seat = key ? seatByKey.get(key) : undefined;
    if (!key || !seat) return;
    setLocalActiveKey(key);
    onActiveSeatChange?.(seat);
    attemptToggle(seat);
  }, [swipe, seatByKey, onActiveSeatChange, attemptToggle]);

  const onSvgKeyDown = useCallback((event: KeyboardEvent<SVGSVGElement>) => {
    const key = getSeatKeyFromEvent(event.target);
    if (!key) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      revealFromKeyboard();
      const seat = seatByKey.get(key);
      if (seat) attemptToggle(seat);
      return;
    }
    const nextKey = resolveSeatKeyMove(key, event.key, event.ctrlKey || event.metaKey, availableKeys);
    if (!nextKey) return;
    event.preventDefault();
    revealFromKeyboard();
    const nextSeat = seatByKey.get(nextKey);
    if (nextKey === key || !nextSeat) return;
    setLocalActiveKey(nextKey);
    onActiveSeatChange?.(nextSeat);
    const pos = SEAT_LAYOUT.byKey.get(nextKey);
    if (zoomBlock !== 'all' && pos && pos.block !== zoomBlock) {
      pendingFocusKeyRef.current = nextKey;
      setZoomBlock(pos.block, false);
    } else {
      svgRef.current?.querySelector<SVGGElement>(`[data-seat-key="${nextKey}"]`)?.focus();
    }
  }, [revealFromKeyboard, seatByKey, availableKeys, attemptToggle, onActiveSeatChange, zoomBlock, setZoomBlock]);

  const onSvgFocus = useCallback((event: FocusEvent<SVGSVGElement>) => {
    handleMapFocus(event);
    const key = getSeatKeyFromEvent(event.target);
    const seat = key ? seatByKey.get(key) : undefined;
    if (key && seat) {
      setLocalActiveKey(key);
      onActiveSeatChange?.(seat);
    }
  }, [handleMapFocus, seatByKey, onActiveSeatChange]);

  const rowHighlight = useSeatRowHighlight(validSeats, selectedIds);

  const isMobileOverview = isMobile && zoomBlock === 'all';
  const shownAlert = errorMessage ?? (limitAttempted && selectedIds.size >= maxSeats
    ? formatLabel(labels.alerts.maxSeatsReached, { max: maxSeats })
    : null);

  return (
    <div className={styles.mapRoot}>
      <SeatLegend labels={labels.legend} />
      {showZoomControls && validSeats.length > 0 && (
        <SeatMinimap
          seats={validSeats} selectedIds={selectedIds} zoomBlock={zoomBlock}
          onZoomChange={setZoomBlock} labels={labels.map} isMobile={isMobile}
          restoreBlock={lastBlock ?? defaultMobileBlock}
        />
      )}
      {validSeats.length === 0 ? (
        <p className={shared.emptyBox}>{labels.map.empty}</p>
      ) : (
        <SeatMapCanvas
          svgRef={svgRef} zoomBlock={zoomBlock} isMobileOverview={isMobileOverview}
          surface={surface} straight={trackShape === 'straight'} validSeats={validSeats} seatByKey={seatByKey}
          selectedIds={selectedIds} activeKey={activeKey} pressingKey={pressingKey}
          highlightedRows={rowHighlight.highlightedRows}
          standName={standName} priceMinor={priceMinor} currency={currency} locale={locale} labels={labels}
          onFramePointerDown={swipe.onPointerDown} onFramePointerUp={swipe.onPointerUp}
          onFramePointerCancel={() => { setPressingKey(null); rowHighlight.clearHover(); swipe.onPointerCancel(); }}
          onFramePointerLeave={() => { setPressingKey(null); rowHighlight.clearHover(); }}
          onSvgPointerDown={onSvgPointerDown} onSvgPointerUp={() => setPressingKey(null)}
          onSvgPointerMove={rowHighlight.onPointerMove}
          onSvgClick={onSvgClick} onSvgKeyDown={onSvgKeyDown} onSvgFocus={onSvgFocus} onSvgBlur={rowHighlight.onBlur}
          onZoomBlock={(block) => setZoomBlock(block)}
        />
      )}
      {isMobileOverview && validSeats.length > 0 && <p className={styles.overviewHint}>{labels.map.overviewTapHint}</p>}
      {!isMobileOverview && validSeats.length > 0 && (
        <p className={showHint ? styles.hintText : `${styles.hintText} ${styles.hintTextHidden}`} aria-hidden={showHint ? undefined : 'true'}>{labels.map.keyboardHint}</p>
      )}
      {shownAlert && <p role="alert" className={shared.alertBox}>{shownAlert}</p>}
      <div role="status" aria-live="polite" aria-atomic="true" className={shared.srOnly}>{statusMessage}</div>
    </div>
  );
}
