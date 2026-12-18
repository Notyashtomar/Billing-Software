import {
  conditionalRateForIndex,
  resolveConditionalRateHits,
  resolveConditionalRatePrices,
  sanitizePriceCardConditionalRates,
} from './price-card-conditional-rates.util';

describe('price card conditional rates', () => {
  const akasa = [
    { terminal: 'T1' as const, category: 'Dom' as const, fromCount: 1, toCount: 500, price: 25603 },
    { terminal: 'T1' as const, category: 'Dom' as const, fromCount: 501, toCount: 600, price: 24834 },
    { terminal: 'T1' as const, category: 'Dom' as const, fromCount: 601, toCount: null, price: 24322 },
  ];

  it('keeps a flat card when no conditions are saved', () => {
    expect(sanitizePriceCardConditionalRates(undefined)).toEqual([]);
    expect(conditionalRateForIndex([], 'domestic_t1', 10)).toBeNull();
  });

  it('prices Domestic T1 flights 501 to 600 at 24834', () => {
    expect(conditionalRateForIndex(akasa, 'domestic_t1', 501)).toBe(24834);
    expect(conditionalRateForIndex(akasa, 'domestic_t1', 600)).toBe(24834);
    expect(conditionalRateForIndex(akasa, 'domestic_t1', 500)).toBe(25603);
    expect(conditionalRateForIndex(akasa, 'domestic_t1', 601)).toBe(24322);
    expect(conditionalRateForIndex(akasa, 'domestic_t2', 520)).toBeNull();
    expect(conditionalRateForIndex(akasa, 'international', 10)).toBeNull();
  });

  it('drops invalid rows and leaves the rest', () => {
    expect(
      sanitizePriceCardConditionalRates([
        { terminal: 'T1', category: 'Dom', fromCount: 501, toCount: 600, price: 24834 },
        { terminal: 'T9', category: 'Dom', fromCount: 0, price: -1 },
      ]),
    ).toEqual([
      { terminal: 'T1', category: 'Dom', fromCount: 501, toCount: 600, price: 24834 },
    ]);
  });

  it('does not price a flight whose card has no conditional rates', () => {
    const hits = resolveConditionalRatePrices([
      {
        id: 'flat',
        sourceType: 'scheduled_flight',
        operationalSnapshot: { categoryOfFlight: 'Domestic', terminal: 'T1' },
        rateMatch: { unitPrice: 1000 } as { conditionalRates?: never },
      },
      {
        id: 'banded',
        sourceType: 'scheduled_flight',
        operationalSnapshot: { categoryOfFlight: 'Domestic', terminal: 'T1' },
        rateMatch: { conditionalRates: akasa },
      },
    ]);
    expect(hits.has('flat')).toBe(false);
    expect(hits.get('banded')).toBe(25603);
  });

  it('keeps the first band start when a later band overlaps the open band', () => {
    const rates = [
      { terminal: 'T1' as const, category: 'Dom' as const, fromCount: 1, toCount: 2, price: 25603 },
      { terminal: 'T1' as const, category: 'Dom' as const, fromCount: 3, toCount: 4, price: 24834 },
      { terminal: 'T1' as const, category: 'Dom' as const, fromCount: 4, toCount: null, price: 24322 },
    ];
    const flights = [1, 2, 3, 4, 5].map((index) => ({
      id: String(index),
      sourceType: 'scheduled_flight' as const,
      operationalSnapshot: {
        categoryOfFlight: 'Domestic',
        terminal: 'T1',
        atdDate: '2026-11-01',
        atdTime: '10:00',
      },
      sourceRef: { serialNo: String(index).padStart(4, '0') },
      rateMatch: { serviceCode: 'Scheduled Flight', conditionalRates: rates },
    }));
    const hits = resolveConditionalRateHits(flights);
    expect(hits.get('1')).toMatchObject({ price: 25603, fromCount: 1, toCount: 2 });
    expect(hits.get('2')).toMatchObject({ price: 25603, fromCount: 1, toCount: 2 });
    expect(hits.get('3')).toMatchObject({ price: 24834, fromCount: 3, toCount: 4 });
    expect(hits.get('4')).toMatchObject({ price: 24834, fromCount: 3, toCount: 4 });
    expect(hits.get('5')).toMatchObject({ price: 24322, fromCount: 5, toCount: 5 });
  });

  it('prints an overlapping open band from the next flight and counts a domestic flight off T1', () => {
    const rates = [
      { terminal: 'T1' as const, category: 'Dom' as const, fromCount: 1, toCount: 2, price: 25603 },
      { terminal: 'T1' as const, category: 'Dom' as const, fromCount: 2, toCount: null, price: 24322 },
    ];
    const flights = ['T3', 'T1', 'CGO'].map((terminal, index) => ({
      id: String(index + 1),
      sourceType: 'scheduled_flight' as const,
      operationalSnapshot: {
        categoryOfFlight: 'Domestic',
        terminal,
        atdDate: '2026-11-01',
        atdTime: `1${index}:00`,
      },
      sourceRef: { serialNo: String(index + 1) },
      rateMatch: { serviceCode: 'Scheduled Flight', conditionalRates: rates },
    }));
    const hits = resolveConditionalRateHits(flights);
    expect(hits.get('1')).toMatchObject({ price: 25603, fromCount: 1, toCount: 2, scopeCount: 3 });
    expect(hits.get('2')).toMatchObject({ price: 25603, fromCount: 1, toCount: 2 });
    expect(hits.get('3')).toMatchObject({ price: 24322, fromCount: 3, toCount: 3 });
  });

  it('does not give a cancelled flight a place in the count', () => {
    const hits = resolveConditionalRateHits([
      {
        id: 'gone',
        sourceType: 'scheduled_flight',
        operationalSnapshot: {
          categoryOfFlight: 'Domestic',
          terminal: 'T1',
          isCancelled: true,
          atdDate: '2026-11-01',
          atdTime: '08:00',
        },
        rateMatch: { serviceCode: 'Scheduled Flight', conditionalRates: akasa },
      },
      {
        id: 'live',
        sourceType: 'scheduled_flight',
        operationalSnapshot: {
          categoryOfFlight: 'Domestic',
          terminal: 'T1',
          atdDate: '2026-11-01',
          atdTime: '09:00',
        },
        rateMatch: { serviceCode: 'Scheduled Flight', conditionalRates: akasa },
      },
    ]);
    expect(hits.has('gone')).toBe(false);
    expect(hits.get('live')).toMatchObject({ price: 25603, scopeCount: 1 });
  });
});
