import { useId } from 'react';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { TIMEZONES } from '@/lib/time';

/** A labelled control with a hint, replaced by the error when there is one. */
export function Field({ label, hint, error, className, children }) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className={className}>
      <Label htmlFor={id} className="mb-1.5">
        {label}
      </Label>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error || hint ? noteId : undefined })}
      {error ? (
        <p id={noteId} className="mt-1.5 text-xs text-danger-text">
          {error}
        </p>
      ) : (
        hint && (
          <p id={noteId} className="mt-1.5 text-xs text-muted-foreground">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

export function Choice({ value, options, onChange, className = 'w-full', ...control }) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next)}>
      <SelectTrigger className={className} {...control}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([option, label]) => (
          <SelectItem key={option} value={option}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Toggle({ label, hint, checked, onChange }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <Switch id={id} checked={checked} onCheckedChange={onChange} className="mt-0.5" />
      <div>
        <Label htmlFor={id}>{label}</Label>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

export function TimezoneInput({ value, onChange, ...control }) {
  // A native select keeps 400 options quick to open and searchable by typing.
  const known = TIMEZONES.includes(value) ? TIMEZONES : [value, ...TIMEZONES];
  return (
    <select
      {...control}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-9 w-full rounded-md border border-input bg-input/30 px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive [&>option]:bg-popover"
    >
      {known.map((zone) => (
        <option key={zone}>{zone}</option>
      ))}
    </select>
  );
}
