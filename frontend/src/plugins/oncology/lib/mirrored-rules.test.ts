import { readFileSync } from 'fs';
import { join } from 'path';

// The server decides; these copies let the screens show the same answer before saving.
describe('rules shared with the oncology backend', () => {
  it.each(['dosing', 'fraction-schedule', 'staging-rules'])('%s.ts is identical on both sides', (name) => {
    const backend = join(__dirname, '../../../../../plugins/oncology/backend/src', `${name}.ts`);
    expect(readFileSync(join(__dirname, `${name}.ts`), 'utf8')).toBe(readFileSync(backend, 'utf8'));
  });
});
