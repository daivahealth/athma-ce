import { fromLocalInput, toLocalInput } from './datetime-local';

describe('datetime-local inputs', () => {
  it('round-trips an instant to the minute, whatever the time zone', () => {
    const iso = '2026-03-04T21:45:00.000Z';
    expect(fromLocalInput(toLocalInput(iso))).toBe(iso);
  });
  it('treats blank and invalid values as blank', () => {
    expect(toLocalInput(null)).toBe('');
    expect(toLocalInput('nonsense')).toBe('');
    expect(fromLocalInput('')).toBeUndefined();
  });
});
