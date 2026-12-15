/** How much of a whole is in use. The number is always written next to it. */
export function Meter({ value, max, label, className = 'bg-info' }: { value: number; max: number; label: string; className?: string }) {
  const share = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className={`h-full rounded-full ${className}`} style={{ width: `${share * 100}%` }} />
    </div>
  );
}
