import {
  dayBeforeEnd,
  planPriceCardRevision,
  revisionInputError,
  roundRevisedPrice,
  stripAnnualIncreaseTag,
  type RevisionCard,
} from './price-card-revision.util';

const card = (over: Partial<RevisionCard> & { id: string }): RevisionCard => ({
  aircraftType: 'A320',
  category: 'Int',
  flightOperation: 'scheduled',
  currencyCode: 'INR',
  price: 10000,
  validFrom: new Date('2026-01-01T00:00:00.000Z'),
  validTo: new Date('2026-12-31T23:59:59.999Z'),
  ...over,
});

describe('planPriceCardRevision', () => {
  it('splits a card that is in force on the effective date', () => {
    const [row] = planPriceCardRevision([card({ id: 'a' })], { effectiveDate: '2026-07-01', percent: 5 });
    expect(row).toMatchObject({ action: 'split', currentPrice: 10000, newPrice: 10500, reason: '' });
  });

  it('reprices in place when the card already starts on the effective date', () => {
    const [row] = planPriceCardRevision(
      [card({ id: 'a', validFrom: '2026-07-01T00:00:00.000Z' })],
      { effectiveDate: '2026-07-01', percent: 10 },
    );
    expect(row).toMatchObject({ action: 'reprice', newPrice: 11000 });
  });

  it('leaves cards that ended earlier or start later', () => {
    const rows = planPriceCardRevision(
      [
        card({ id: 'old', validTo: '2026-06-30T23:59:59.000Z' }),
        card({ id: 'future', aircraftType: 'B737', validFrom: '2026-09-01T00:00:00.000Z' }),
      ],
      { effectiveDate: '2026-07-01', percent: 5 },
    );
    expect(rows.find((row) => row.id === 'old')).toMatchObject({ action: 'skip', newPrice: null });
    expect(rows.find((row) => row.id === 'future')).toMatchObject({ action: 'skip', newPrice: null });
  });

  it('a card ending on the effective date is still in force that day', () => {
    const [row] = planPriceCardRevision(
      [card({ id: 'a', validTo: '2026-07-01T23:59:59.000Z' })],
      { effectiveDate: '2026-07-01', percent: 5 },
    );
    expect(row.action).toBe('split');
  });

  it('does not split twice when a price from that date already exists', () => {
    const rows = planPriceCardRevision(
      [
        card({ id: 'before', validTo: '2026-12-31T23:59:59.999Z' }),
        card({ id: 'after', validFrom: '2026-07-01T00:00:00.000Z', price: 10500 }),
      ],
      { effectiveDate: '2026-07-01', percent: 5 },
    );
    expect(rows.find((row) => row.id === 'before')?.action).toBe('skip');
    expect(rows.find((row) => row.id === 'after')?.action).toBe('reprice');
  });

  it('a typed price wins over the percent, and unticked rows are left out', () => {
    const rows = planPriceCardRevision(
      [card({ id: 'a' }), card({ id: 'b', aircraftType: 'B777', price: 50000 })],
      { effectiveDate: '2026-07-01', percent: 5, overrides: { a: 12345 }, excludeIds: ['b'] },
    );
    expect(rows.find((row) => row.id === 'a')).toMatchObject({ action: 'split', newPrice: 12345 });
    expect(rows.find((row) => row.id === 'b')).toMatchObject({ action: 'skip', newPrice: null });
  });

  it('skips rows with no price, and rows whose price would not change', () => {
    const rows = planPriceCardRevision(
      [card({ id: 'ads', price: null }), card({ id: 'same', aircraftType: 'B737', price: 10 })],
      { effectiveDate: '2026-07-01', percent: 1 },
    );
    expect(rows.find((row) => row.id === 'ads')?.action).toBe('skip');
    // Rs 10 + 1% rounds back to Rs 10.
    expect(rows.find((row) => row.id === 'same')?.action).toBe('skip');
  });

  it('keeps cents for dollars and whole rupees for INR', () => {
    expect(roundRevisedPrice(675 * 1.045, 'USD')).toBe(705.38);
    expect(roundRevisedPrice(92700 * 1.035, 'INR')).toBe(95945);
    const [row] = planPriceCardRevision(
      [card({ id: 'usd', currencyCode: 'USD', price: 675 })],
      { effectiveDate: '2026-07-01', percent: 4.5 },
    );
    expect(row.newPrice).toBe(705.38);
  });

  it('a first preview with no percent lists which rows can be revised', () => {
    const rows = planPriceCardRevision(
      [card({ id: 'live' }), card({ id: 'old', aircraftType: 'B737', validTo: '2026-03-31T23:59:59.000Z' })],
      { effectiveDate: '2026-07-01', percent: 0 },
    );
    expect(rows.find((row) => row.id === 'live')).toMatchObject({ action: 'skip', eligible: true });
    expect(rows.find((row) => row.id === 'old')).toMatchObject({ action: 'skip', eligible: false });
    expect(revisionInputError({ effectiveDate: '2026-07-01', percent: 0 }, { requireChange: false })).toBeNull();
  });

  it('supports a price cut', () => {
    const [row] = planPriceCardRevision([card({ id: 'a' })], { effectiveDate: '2026-07-01', percent: -10 });
    expect(row).toMatchObject({ action: 'split', newPrice: 9000 });
  });
});

describe('revisionInputError', () => {
  it('needs a date and either a percent or a typed price', () => {
    expect(revisionInputError({ effectiveDate: '', percent: 5 })).toMatch(/date/);
    expect(revisionInputError({ effectiveDate: '2026-07-01' })).toMatch(/percent/);
    expect(revisionInputError({ effectiveDate: '2026-07-01', percent: 0, overrides: { a: 100 } })).toBeNull();
    expect(revisionInputError({ effectiveDate: '2026-07-01', percent: 5 })).toBeNull();
  });

  it('rejects out-of-range percents and non-positive prices', () => {
    expect(revisionInputError({ effectiveDate: '2026-07-01', percent: 500 })).toMatch(/between/);
    expect(revisionInputError({ effectiveDate: '2026-07-01', percent: 5, overrides: { a: 0 } })).toMatch(/greater than zero/);
  });
});

describe('helpers', () => {
  it('ends the old price on the last instant of the previous day', () => {
    expect(dayBeforeEnd('2026-07-01').toISOString()).toBe('2026-06-30T23:59:59.999Z');
  });

  it('drops the yearly-increase tag and keeps the rest of the remark', () => {
    expect(stripAnnualIncreaseTag('A320 CYI:I5-COK-SGHA:2026-07-20:5%x2')).toBe('A320');
    expect(stripAnnualIncreaseTag('CYI:X:2026-07-20:5%x2')).toBeUndefined();
    expect(stripAnnualIncreaseTag('Plain note')).toBe('Plain note');
  });
});
