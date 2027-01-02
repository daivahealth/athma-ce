'use client';

import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { formatNumberList, parseNumberList } from '@/plugins/oncology/lib/protocol-phases';

interface Props {
  value: number[];
  onChange: (value: number[]) => void;
  placeholder?: string;
  className?: string;
  'aria-label'?: string;
}

/** Text input for "1, 8, 15" / "1–4" lists; commits on blur so typing a trailing comma works. */
export function NumberListInput({ value, onChange, placeholder, className, ...rest }: Props) {
  const formatted = formatNumberList(value);
  const [text, setText] = useState(formatted);
  // [NaN] stands for text that could not be read; it fails validation, so it can't be saved
  const unclear = value.some(Number.isNaN);
  useEffect(() => { if (!unclear) setText(formatted); }, [formatted, unclear]);
  const commit = () => {
    const parsed = parseNumberList(text);
    if (!parsed) { onChange([NaN]); return; }
    onChange(parsed);
    setText(formatNumberList(parsed));
  };
  return (
    <Input
      className={cn(className, unclear && 'border-destructive')}
      aria-invalid={unclear || undefined}
      title={unclear ? 'Use numbers and ranges, e.g. 1, 8 or 1-4' : undefined}
      value={text}
      placeholder={placeholder}
      aria-label={rest['aria-label']}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
    />
  );
}
