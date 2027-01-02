'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { FIELD_CONTROL, FormField } from '@/components/forms/form-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  DEFAULT_MIN_GAP_HOURS, FRACTION_PATTERNS, parsePattern, planFractions, type FractionPattern, type SchedulePattern,
} from '@/plugins/oncology/lib/fraction-schedule';
import { formatShortDate, formatDayMonthYear } from '@/plugins/oncology/lib/treatment-day';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Which days the course is treated on, and the dates it must skip. */
export function FractionScheduleFields({ value, onChange }: { value: SchedulePattern; onChange: (v: SchedulePattern) => void }) {
  const [holiday, setHoliday] = useState('');
  const changePattern = (pattern: FractionPattern) => onChange({
    pattern,
    holidays: value.holidays,
    ...(pattern === 'every_n_days' ? { everyNDays: value.everyNDays ?? 3 } : {}),
    ...(pattern === 'selected_weekdays' ? { weekdays: value.weekdays ?? [1, 3, 5] } : {}),
    ...(pattern === 'twice_daily' ? { minGapHours: value.minGapHours ?? DEFAULT_MIN_GAP_HOURS } : {}),
  });
  const addHoliday = () => {
    if (!holiday) return;
    onChange({ ...value, holidays: [...new Set([...(value.holidays ?? []), holiday])].sort() });
    setHoliday('');
  };
  const { errors } = parsePattern(value);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField id="fractionPattern" label="Treatment Days">
          <Select value={value.pattern} onValueChange={(v) => changePattern(v as FractionPattern)}>
            <SelectTrigger id="fractionPattern"><SelectValue /></SelectTrigger>
            <SelectContent>
              {FRACTION_PATTERNS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        {value.pattern === 'every_n_days' && (
          <FormField id="everyNDays" label="Days between fractions">
            <Input id="everyNDays" type="number" min={1} max={30} value={value.everyNDays || ''} onChange={(e) => onChange({ ...value, everyNDays: Number(e.target.value) })} />
          </FormField>
        )}
        {value.pattern === 'twice_daily' && (
          <FormField id="minGapHours" label="Least hours between the two fractions">
            <Input id="minGapHours" type="number" min={4} max={12} value={value.minGapHours || ''} onChange={(e) => onChange({ ...value, minGapHours: Number(e.target.value) })} />
          </FormField>
        )}
        {value.pattern === 'selected_weekdays' && (
          <div role="group" aria-label="Weekdays" className="flex flex-wrap items-end gap-1">
            {WEEKDAYS.map((name, day) => {
              const on = (value.weekdays ?? []).includes(day);
              return (
                <Button
                  key={name} type="button" size="sm" variant={on ? 'default' : 'outline'} aria-pressed={on}
                  onClick={() => onChange({ ...value, weekdays: on ? (value.weekdays ?? []).filter((d) => d !== day) : [...(value.weekdays ?? []), day].sort() })}
                >
                  {name}
                </Button>
              );
            })}
          </div>
        )}
      </div>
      <FormField id="holiday" label="Holidays and machine downtime">
        <div className="flex flex-wrap items-center gap-2">
          <Input id="holiday" type="date" className={`${FIELD_CONTROL} w-44`} value={holiday} onChange={(e) => setHoliday(e.target.value)} />
          <Button type="button" size="sm" variant="outline" onClick={addHoliday} disabled={!holiday}>Skip this date</Button>
          {(value.holidays ?? []).map((h) => (
            <span key={h} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs">
              {formatDayMonthYear(h)}
              <button type="button" aria-label={`Treat on ${formatDayMonthYear(h)} again`} onClick={() => onChange({ ...value, holidays: value.holidays?.filter((x) => x !== h) })}>
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      </FormField>
      {errors.length > 0 && <p role="alert" className="text-sm text-destructive">{errors.join('. ')}.</p>}
    </div>
  );
}

/** The dates the course would be given on, before anything is saved. */
export function FractionPreview({ startDate, count, dosePerFraction, pattern }: {
  startDate: string; count: number; dosePerFraction: number; pattern: SchedulePattern;
}) {
  if (!startDate || !(count > 0 && count <= 100) || parsePattern(pattern).errors.length) return null;
  const fractions = planFractions({ startDate, count, dosePerFraction, pattern });
  const last = fractions.at(-1);
  if (!last) return null;
  return (
    <div className="space-y-2 rounded-md border bg-muted/20 p-3 text-sm">
      <p>
        {count} fraction{count === 1 ? '' : 's'}, <span className="font-medium">{formatDayMonthYear(fractions[0]!.date)} to {formatDayMonthYear(last.date)}</span>
        {dosePerFraction > 0 && <span className="text-muted-foreground"> · {last.cumulativeDose} Gy in all</span>}
      </p>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">Show every date</summary>
        <ol className="mt-2 grid max-h-48 grid-cols-2 gap-x-4 gap-y-1 overflow-y-auto text-xs md:grid-cols-4">
          {fractions.map((f) => (
            <li key={f.fractionNumber}>
              <span className="font-mono text-muted-foreground">{f.fractionNumber}</span> {formatShortDate(f.date)}
              {pattern.pattern === 'twice_daily' ? ` (${f.session === 1 ? '1st' : '2nd'})` : ''}
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
