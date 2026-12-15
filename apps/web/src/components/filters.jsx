import { Search, X } from 'lucide-react';
import { Choice } from '@/components/fields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useDelayedText } from '@/hooks/use-filters';

export function FilterBar({ active, onClear, children }) {
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3" role="search">
      {children}
      {active && (
        <Button variant="ghost" onClick={onClear}>
          <X /> Clear filters
        </Button>
      )}
    </div>
  );
}

export function SearchFilter({ value, onChange, label }) {
  const [text, setText] = useDelayedText(value, onChange);
  return (
    <div className="relative w-full sm:w-60">
      <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden />
      <Input type="search" aria-label={label} placeholder={label} className="pl-9" maxLength={120} value={text} onChange={(e) => setText(e.target.value)} />
    </div>
  );
}

const ANY = 'any';

export function SelectFilter({ label, value, options, onChange }) {
  return (
    <Choice
      aria-label={label}
      className="w-auto min-w-36"
      value={value || ANY}
      onChange={(next) => onChange(next === ANY ? '' : next)}
      options={[[ANY, `${label}: any`], ...options]}
    />
  );
}

export function DateRangeFilter({ label, from, to, onChange }) {
  return (
    <fieldset className="flex flex-wrap items-center gap-2 text-muted-foreground">
      <legend className="sr-only">{label}</legend>
      <span aria-hidden>{label}</span>
      <Input type="date" aria-label={`${label}, from`} className="w-auto text-foreground" value={from} max={to || undefined} onChange={(e) => onChange({ from: e.target.value })} />
      <span aria-hidden>to</span>
      <Input type="date" aria-label={`${label}, to`} className="w-auto text-foreground" value={to} min={from || undefined} onChange={(e) => onChange({ to: e.target.value })} />
    </fieldset>
  );
}
