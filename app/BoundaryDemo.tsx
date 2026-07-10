'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { addDays, daysBetween, resolveStatus, type ComputedStatus } from '../lib/status';
import { DEMO_FACTS, DEMO_RANGE, DEMO_DEFAULT_TODAY } from '../lib/content';

function buildDays(from: string, to: string): string[] {
  const n = daysBetween(from, to);
  return Array.from({ length: n + 1 }, (_, i) => addDays(from, i));
}

const STATUS_LABEL: Record<ComputedStatus, string> = {
  future: 'Future',
  active: 'Active now',
  past: 'Past',
  cancelled: 'Cancelled',
  superseded: 'Superseded',
  unknown: 'Unknown',
};

export default function BoundaryDemo() {
  const days = useMemo(() => buildDays(DEMO_RANGE.from, DEMO_RANGE.to), []);
  const [factKey, setFactKey] = useState(DEMO_FACTS[0].key);
  const [todayIdx, setTodayIdx] = useState(() => daysBetween(DEMO_RANGE.from, DEMO_DEFAULT_TODAY));
  const [grabbing, setGrabbing] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);

  const fact = DEMO_FACTS.find((f) => f.key === factKey)!;
  const today = days[todayIdx];
  const result = resolveStatus(fact, today);

  // Which calendar days the fact occupies, and which cell is its inclusive boundary.
  const { occupied, boundaryIdx } = useMemo(() => {
    const occ = new Set<number>();
    const point = fact.fact_type === 'deadline' || fact.fact_type === 'appointment';
    let bIdx = -1;
    days.forEach((d, i) => {
      const afterStart = fact.start_date === null || d >= fact.start_date;
      const beforeEnd =
        fact.end_date !== null ? d <= fact.end_date : point ? d === fact.start_date : true;
      if (afterStart && beforeEnd) occ.add(i);
    });
    const boundaryDate = fact.end_date ?? fact.start_date;
    if (boundaryDate) bIdx = daysBetween(DEMO_RANGE.from, boundaryDate);
    return { occupied: occ, boundaryIdx: bIdx };
  }, [days, fact]);

  const setFromClientX = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const ratio = (clientX - rect.left) / rect.width;
      const idx = Math.round(ratio * days.length - 0.5);
      setTodayIdx(Math.max(0, Math.min(days.length - 1, idx)));
    },
    [days.length],
  );

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setGrabbing(true);
    setFromClientX(e.clientX);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!grabbing) return;
    setFromClientX(e.clientX);
  };
  const endDrag = () => setGrabbing(false);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') {
      setTodayIdx((i) => Math.max(0, i - 1));
      e.preventDefault();
    } else if (e.key === 'ArrowRight') {
      setTodayIdx((i) => Math.min(days.length - 1, i + 1));
      e.preventDefault();
    }
  };

  const todayLeft = ((todayIdx + 0.5) / days.length) * 100;

  return (
    <div className="card demo" aria-label="Interactive boundary-day resolver">
      <div className="demo__head">
        <span className="demo__title">Resolve status</span>
        <div className="seg" role="tablist" aria-label="Example fact">
          {DEMO_FACTS.map((f) => (
            <button
              key={f.key}
              role="tab"
              aria-selected={f.key === factKey}
              data-on={f.key === factKey}
              onClick={() => setFactKey(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div
        className="track"
        ref={trackRef}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
      >
        <div className="track__days" onPointerDown={onPointerDown}>
          {days.map((d, i) => {
            const dayNum = d.slice(8);
            const band = occupied.has(i) ? result.computed_status : 'none';
            const isTick = i % 2 === 0;
            return (
              <div
                key={d}
                className="day"
                data-band={band}
                data-edge={i === boundaryIdx}
                data-tick={isTick}
                style={i === boundaryIdx ? { color: 'inherit' } : undefined}
              >
                {isTick ? dayNum : ''}
              </div>
            );
          })}
        </div>

        <div
          className="today"
          data-grabbing={grabbing}
          style={{ left: `${todayLeft}%` }}
          role="slider"
          tabIndex={0}
          aria-label="Today"
          aria-valuemin={0}
          aria-valuemax={days.length - 1}
          aria-valuenow={todayIdx}
          aria-valuetext={`Today is ${today}`}
          onPointerDown={onPointerDown}
          onKeyDown={onKeyDown}
        >
          <span className="today__label">TODAY · {today.slice(5)}</span>
          <span className="today__stem" />
          <span className="today__grip" />
        </div>
      </div>

      <div className="demo__readout">
        <span className="pill" data-status={result.computed_status}>
          <span className="pill__dot" />
          {STATUS_LABEL[result.computed_status]}
        </span>
        <p className="demo__explain">{result.explanation}</p>
      </div>

      <p className="demo__note">
        <span className="demo__hint">drag TODAY ← → </span>&nbsp; {fact.note}
      </p>
    </div>
  );
}
