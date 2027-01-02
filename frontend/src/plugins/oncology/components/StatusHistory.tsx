import { formatInstant } from '@/plugins/oncology/lib/datetime-local';
import type { StatusChange } from '@/plugins/oncology/types';

const label = (s: string) => s.replace(/_/g, ' ');

/** Past status changes with their reasons, newest first. */
export function StatusHistory({ changes }: { changes?: StatusChange[] }) {
  if (!changes?.length) return null;
  return (
    <ul className="space-y-1 text-xs text-muted-foreground">
      {[...changes].reverse().map((c) => (
        <li key={c.at + c.to}>
          {formatInstant(c.at)}: <span className="text-foreground">{c.from ? `${label(c.from)} → ` : ''}{label(c.to)}</span>
          {c.reason ? `, ${c.reason}` : ''}
        </li>
      ))}
    </ul>
  );
}
