import {
  pickBhsPackagePriceEntry,
  resolveBhsScheduledUnitPrice,
  selectBhsEntriesForFlightOperation,
} from './bhs-package-price.util';

describe('resolveBhsScheduledUnitPrice', () => {
  it('prefers BHS rate card USD over package D/E for USD airlines', () => {
    expect(
      resolveBhsScheduledUnitPrice({
        bhsPackagePrice: 765,
        unitPriceFromRateCard: 750,
        billingCurrency: 'USD',
      }),
    ).toEqual({ unitPrice: 750, pricingBasis: 'rate_card' });
  });

  it('keeps package D/E for INR airlines when set', () => {
    expect(
      resolveBhsScheduledUnitPrice({
        bhsPackagePrice: 21662,
        unitPriceFromRateCard: 20000,
        billingCurrency: 'INR',
      }),
    ).toEqual({ unitPrice: 21662, pricingBasis: 'bhs_package' });
  });

  it('falls back to rate card for INR when package missing', () => {
    expect(
      resolveBhsScheduledUnitPrice({
        unitPriceFromRateCard: 20000,
        billingCurrency: 'INR',
      }),
    ).toEqual({ unitPrice: 20000, pricingBasis: 'rate_card' });
  });

  it('matches Int flight to Dom-tagged B787 package', () => {
    const hit = pickBhsPackagePriceEntry(
      [{ aircraftType: 'B787-900', category: 'Dom', price: 180000, validFrom: '2026-01-20' }],
      'B787-900',
      'International',
    );
    expect(hit?.price).toBe(180000);
  });

  it('matches B737-800 to B737-DOM family package', () => {
    const hit = pickBhsPackagePriceEntry(
      [{ aircraftType: 'B737-DOM', category: 'Dom', price: 22000, validFrom: '2026-04-01' }],
      'B737-800',
      'International',
    );
    expect(hit?.price).toBe(22000);
  });

  it('keeps the widest opening comprehensive band when step bands are on the card', () => {
    const rows = [
      { aircraftType: 'Flight Per Month 1-400 (Comprehensive)', category: 'Dom', price: 20545, validFrom: '2026-06-01' },
      { aircraftType: 'Flight Per Month 1-500 (Comprehensive)', category: 'Dom', price: 25603, validFrom: '2026-06-01' },
      { aircraftType: 'Flight Per Month 501-600 (Comprehensive)', category: 'Dom', price: 24834, validFrom: '2026-06-01' },
      { aircraftType: 'Flight Per Month 601 and above (Comprehensive)', category: 'Dom', price: 24322, validFrom: '2026-06-01' },
      { aircraftType: 'Flight Per Month 1-500 (Ramp)', category: 'Dom', price: 20900, validFrom: '2026-06-01' },
      { aircraftType: 'Flight Per Month 1-150 (Comprehensive)', category: 'Int', price: 24140, validFrom: '2026-06-01' },
    ];
    expect(pickBhsPackagePriceEntry(rows, 'B737-800', 'Domestic')?.price).toBe(25603);
    expect(pickBhsPackagePriceEntry(rows, 'B737-800', 'International')?.price).toBe(24140);
  });

  it('prefers Dom 1-500 comprehensive when aircraft name is shared across band rows', () => {
    const rows = [
      {
        aircraftType: 'B737-800',
        category: 'Dom',
        price: 20545,
        validFrom: '2026-06-01',
        remarks: 'Comprehensive Handling Charges — Flight Per Month 1-400',
      },
      {
        aircraftType: 'B737-800',
        category: 'Dom',
        price: 25603,
        validFrom: '2026-06-01',
        remarks: 'Comprehensive Handling Charges — Flight Per Month 1-500',
      },
      {
        aircraftType: 'B737-800',
        category: 'Dom',
        price: 24834,
        validFrom: '2026-06-01',
        remarks: 'Comprehensive Handling Charges — Flight Per Month 501-600',
      },
      {
        aircraftType: 'B737-800',
        category: 'Dom',
        price: 20900,
        validFrom: '2026-06-01',
        remarks: 'Ramp Handling Charges — Flight Per Month 1-500',
      },
      {
        aircraftType: 'B737-800',
        category: 'Int',
        price: 24140,
        validFrom: '2026-06-01',
        remarks: 'Comprehensive Handling Charges — Flight Per Month 1-150',
      },
    ];
    expect(pickBhsPackagePriceEntry(rows, 'B737-800', 'Domestic')?.price).toBe(25603);
    expect(pickBhsPackagePriceEntry(rows, 'B737-800', 'International')?.price).toBe(24140);
  });

  it('uses flight-per-month handling band when no aircraft token matches', () => {
    const hit = pickBhsPackagePriceEntry(
      [
        { aircraftType: 'Pax Coach', category: 'Dom', price: 500, validFrom: '2026-06-01' },
        { aircraftType: 'Flight Per Month 1-500', category: 'Dom', price: 18500, validFrom: '2026-06-01' },
      ],
      'B737-800',
      'Domestic',
    );
    expect(hit?.price).toBe(18500);
  });

  it('bills a cargo B777 on the freighter card and a passenger B777 on the passenger card', () => {
    const rows = [
      {
        aircraftType: 'B777-300',
        category: 'Int',
        price: 1190,
        validFrom: '2025-04-01',
        remarks: 'Comprehensive per flight.',
      },
      {
        aircraftType: 'B777F',
        category: 'Int',
        price: 1500,
        validFrom: '2025-04-01',
        remarks: 'Freighter comprehensive per flight.',
      },
    ];
    expect(pickBhsPackagePriceEntry(rows, 'B777', 'International')?.price).toBe(1190);
    expect(pickBhsPackagePriceEntry(rows, 'B777-300', 'International')?.price).toBe(1190);
    expect(pickBhsPackagePriceEntry(rows, 'B777', 'International-Cargo')?.price).toBe(1500);
  });

  it('prefers TRND/Turnaround over Transit/Technical freighter packages', () => {
    const rows = [
      {
        aircraftType: 'B777F',
        category: 'Int',
        price: 163994.81,
        validFrom: '2026-02-01',
        remarks: 'Tansit — Transit',
      },
      {
        aircraftType: 'B777F',
        category: 'Int',
        price: 204994.08,
        validFrom: '2026-02-01',
        remarks: 'TRND — B777F (TRND)',
      },
      {
        aircraftType: 'B777F',
        category: 'Int',
        price: 102497.6,
        validFrom: '2026-02-01',
        remarks: 'Technical — Technical',
      },
    ];
    expect(pickBhsPackagePriceEntry(rows, 'B777-200F', 'International-Cargo')?.price).toBe(
      204994.08,
    );
    expect(pickBhsPackagePriceEntry(rows, 'B777F', 'International')?.price).toBe(204994.08);
    expect(pickBhsPackagePriceEntry(rows, 'B77F', 'International')?.price).toBe(204994.08);
  });

  it('prices A330-200 from the parent A330 group when no subtype row exists', () => {
    const rows = [
      {
        aircraftType: 'A330/B777/B747',
        category: 'Int',
        price: 3350,
        validFrom: '2025-11-15',
      },
      {
        aircraftType: 'A319/A320/A321/B737',
        category: 'Int',
        price: 1690,
        validFrom: '2025-11-15',
      },
    ];
    expect(pickBhsPackagePriceEntry(rows, 'A330-200', 'International')?.price).toBe(3350);
    expect(pickBhsPackagePriceEntry(rows, 'A330-300', 'International')?.price).toBe(3350);
    expect(pickBhsPackagePriceEntry(rows, 'B777-300ER', 'International')?.price).toBe(3350);
    expect(pickBhsPackagePriceEntry(rows, 'A320-200', 'International')?.price).toBe(1690);
  });

  it('uses the A320 price for A321-200 when both store the same ICAO', () => {
    const rows = [
      { aircraftType: 'A320', category: 'Int', price: 1608, validFrom: '2026-07-01' },
      { aircraftType: 'A330', category: 'Int', price: 3282, validFrom: '2026-07-01' },
    ];
    const icaoOf = (aircraftType: string) => {
      const compact = aircraftType.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (compact.startsWith('A32')) return 'C';
      if (compact.startsWith('A330')) return 'A330';
      return null;
    };
    expect(pickBhsPackagePriceEntry(rows, 'A321-200', 'International', null, icaoOf)?.price).toBe(
      1608,
    );
    expect(pickBhsPackagePriceEntry(rows, 'A321-200', 'International')?.price).toBe(1608);
  });

  it('prices A330-300 from the A330 card when they are the same aircraft', () => {
    const rows = [
      { aircraftType: 'A330', category: 'Int', price: 2349, validFrom: '2026-07-01' },
      { aircraftType: 'B777', category: 'Dom', price: 2349, validFrom: '2026-07-01' },
      { aircraftType: 'B787', category: 'Dom', price: 2349, validFrom: '2026-07-01' },
    ];
    expect(pickBhsPackagePriceEntry(rows, 'A330-300', 'International')?.aircraftType).toBe('A330');
    expect(pickBhsPackagePriceEntry(rows, 'A330', 'International')?.aircraftType).toBe('A330');
    expect(pickBhsPackagePriceEntry(rows, 'A330-300', 'International')?.price).toBe(2349);
  });

  it('prices A321-200 from A320-200 when the airline has no A321 rate', () => {
    const rows = [
      { aircraftType: 'A320', category: 'Int', price: 2000, validFrom: '2026-01-01' },
      { aircraftType: 'B767', category: 'Int', price: 2850, validFrom: '2026-01-01' },
    ];
    expect(pickBhsPackagePriceEntry(rows, 'A321-200', 'International')?.price).toBe(2000);
    expect(pickBhsPackagePriceEntry(rows, 'A320-200', 'International')?.price).toBe(2000);
    const onlyA321 = [
      { aircraftType: 'A321-200', category: 'Int', price: 2000, validFrom: '2026-01-01' },
    ];
    expect(pickBhsPackagePriceEntry(onlyA321, 'A320-200', 'International')?.price).toBe(2000);
    expect(pickBhsPackagePriceEntry(rows, 'A321-NEO', 'International')).toBeNull();
  });

  it('does not mix different prices that share only a wake-letter ICAO', () => {
    const rows = [
      { aircraftType: 'A320', category: 'Int', price: 1608, validFrom: '2026-07-01' },
      { aircraftType: 'A321', category: 'Int', price: 2100, validFrom: '2026-07-01' },
      { aircraftType: 'Q400', category: 'Int', price: 900, validFrom: '2026-07-01' },
    ];
    const icaoOf = () => 'C';
    expect(pickBhsPackagePriceEntry(rows, 'A321-200', 'International', 'C', icaoOf)?.price).toBe(
      2100,
    );
    expect(pickBhsPackagePriceEntry(rows, 'A32N', 'International', null, icaoOf)).toBeNull();
  });

  it('uses the ICAO code card when the flight type is not on the rate card', () => {
    const rows = [
      { aircraftType: 'Code C', category: 'Int', price: 58000, validFrom: '2025-05-15' },
      { aircraftType: 'Code E', category: 'Int', price: 100000, validFrom: '2025-05-15' },
    ];
    expect(pickBhsPackagePriceEntry(rows, 'B737-800', 'International', 'C')?.price).toBe(58000);
    expect(pickBhsPackagePriceEntry(rows, 'B777-300ER', 'International', 'E')?.price).toBe(100000);
  });

  it('keeps an exact aircraft row ahead of the ICAO code card', () => {
    const rows = [
      { aircraftType: 'B737-800', category: 'Int', price: 61190, validFrom: '2025-05-15' },
      { aircraftType: 'Code C', category: 'Int', price: 58000, validFrom: '2025-05-15' },
    ];
    expect(pickBhsPackagePriceEntry(rows, 'B737-800', 'International', 'C')?.price).toBe(61190);
  });
});

describe('selectBhsEntriesForFlightOperation', () => {
  const rows = [
    { aircraftType: 'B777F', price: 100, flightOperation: 'scheduled' as const },
    { aircraftType: 'B777F', price: 80, flightOperation: 'additional' as const },
  ];

  it('uses the additional package for additional flights and keeps scheduled otherwise', () => {
    expect(selectBhsEntriesForFlightOperation(rows, true).map((row) => row.price)).toEqual([80]);
    expect(selectBhsEntriesForFlightOperation(rows, false).map((row) => row.price)).toEqual([100]);
  });

  it('falls back to the scheduled package when no additional card exists', () => {
    expect(
      selectBhsEntriesForFlightOperation([rows[0]], true).map((row) => row.price),
    ).toEqual([100]);
  });
});
