// <input type="datetime-local"> works in the browser's time zone without saying so.
// Store ISO instants; convert only at the input.

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO instant (or Date) → "YYYY-MM-DDTHH:mm" in local time; '' when blank or invalid. */
export function toLocalInput(value: string | Date | null | undefined): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Local input value → ISO instant; undefined when blank. */
export function fromLocalInput(value: string): string | undefined {
  const d = new Date(value);
  return value && !Number.isNaN(d.getTime()) ? d.toISOString() : undefined;
}

/** Date and time in the reader's locale, or a dash. */
export const formatInstant = (value: string | null | undefined) => (value ? new Date(value).toLocaleString() : '—');
