import { OncologyRuleError } from './status-rules';

export interface UpdateColumn {
  column: string;
  /** Postgres cast for the parameter, e.g. 'uuid', 'date', 'jsonb', 'numeric'. */
  cast?: string;
  /** Set for NOT NULL columns: what to call the field when a client tries to clear it. */
  required?: string;
}

/**
 * SET list for a partial update. Only keys present in `data` are touched: a field
 * that was not sent keeps its value, a field sent as null or '' is cleared
 * (rejected for required columns). `params` already holds the WHERE parameters.
 */
export function buildUpdate(data: Record<string, unknown>, columns: Record<string, UpdateColumn>, params: unknown[]): string[] {
  const sets: string[] = [];
  for (const [key, { column, cast, required }] of Object.entries(columns)) {
    const value = data[key];
    if (value === undefined) continue;
    const blank = value === null || (typeof value === 'string' && !value.trim());
    if (blank && required) throw new OncologyRuleError(`${required} cannot be blank`);
    params.push(blank ? null : cast === 'jsonb' ? JSON.stringify(value) : value);
    sets.push(`${column} = $${params.length}${cast ? `::${cast}` : ''}`);
  }
  return sets;
}
