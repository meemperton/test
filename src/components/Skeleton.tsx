// Placeholder shapes shown while content loads, so the layout appears straight away.
export function Skeleton({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={`skeleton ${className}`} style={style} aria-hidden="true" />;
}

/** A grid of cover-shaped placeholders. */
export function GridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="grid" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <Skeleton className="sk-cover" />
          <Skeleton className="sk-line" style={{ width: `${60 + ((i * 17) % 35)}%` }} />
        </div>
      ))}
    </div>
  );
}

/** Rows like the history and continue-reading lists. */
export function RowsSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className="rows-skeleton" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div className="sk-row" key={i}>
          <Skeleton className="sk-thumb" />
          <div className="grow">
            <Skeleton className="sk-line" style={{ width: `${40 + ((i * 23) % 40)}%` }} />
            <Skeleton className="sk-line small" style={{ width: `${25 + ((i * 13) % 30)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}
