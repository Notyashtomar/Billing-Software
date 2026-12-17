import {
  aircraftTokenMatchesFlight,
  normalizeFlightCategory,
  normalizeStoredFlightCategory,
  pickBestRateCardForFlight,
  rateCardMatchesFlightAircraft,
  rateCardMatchesFlightCategory,
  selectSharedIcaoRateCards,
} from './aircraft-type-match.util';

describe('aircraft-type-match.util', () => {
  it('matches B777F rate cards to IATA and hyphenated flight codes', () => {
    const card = { aircraftType: 'B777F', category: 'Int' };
    expect(rateCardMatchesFlightAircraft(card, 'B77F')).toBe(true);
    expect(rateCardMatchesFlightAircraft(card, 'B777-F')).toBe(true);
    expect(rateCardMatchesFlightAircraft(card, '77F')).toBe(true);
    expect(pickBestRateCardForFlight([card], 'B77F', 'International')?.aircraftType).toBe(
      'B777F',
    );
  });

  it('prices a newly listed contract aircraft from the shared contract rate', () => {
    const cards = [
      { aircraftType: 'A320', category: 'Int', unitPriceINR: 5000, validFrom: '2026-01-01' },
      { aircraftType: 'A321', category: 'Int', unitPriceINR: 5000, validFrom: '2026-01-01' },
    ];
    expect(
      pickBestRateCardForFlight(cards, 'B777-300', 'Int', undefined, ['A320', 'A321', 'B777'])
        ?.unitPriceINR,
    ).toBe(5000);
    expect(
      pickBestRateCardForFlight(cards, 'B777-300', 'Int', undefined, ['A320', 'A321']),
    ).toBeNull();
  });

  it('does not borrow a contract rate when listed aircraft have different prices', () => {
    const cards = [
      { aircraftType: 'A320', category: 'Int', unitPriceINR: 5000, validFrom: '2026-01-01' },
      { aircraftType: 'A380', category: 'Int', unitPriceINR: 9000, validFrom: '2026-01-01' },
    ];
    expect(
      pickBestRateCardForFlight(cards, 'B777-300', 'Int', undefined, ['A320', 'A380', 'B777']),
    ).toBeNull();
  });

  it('matches parent aircraft tokens inside flight equipment strings', () => {
    expect(aircraftTokenMatchesFlight('A320-800', 'A320')).toBe(true);
    expect(aircraftTokenMatchesFlight('B737/A320', 'A320')).toBe(true);
    expect(aircraftTokenMatchesFlight('B737/A320', 'B737')).toBe(true);
    expect(aircraftTokenMatchesFlight('B737 MAX-8', 'B737 MAX')).toBe(true);
    expect(aircraftTokenMatchesFlight('A321-200', 'A320')).toBe(false);
  });

  it('uses the airline parent or similar price-card type for a flight variant', () => {
    expect(aircraftTokenMatchesFlight('A321', 'A321-200')).toBe(true);
    expect(aircraftTokenMatchesFlight('A320-200', 'A320')).toBe(true);
    expect(aircraftTokenMatchesFlight('A330-300', 'A330')).toBe(true);
    expect(aircraftTokenMatchesFlight('A330', 'A330-300')).toBe(true);
    expect(aircraftTokenMatchesFlight('B787-9', 'B787-900')).toBe(true);
    expect(aircraftTokenMatchesFlight('A20N', 'A320')).toBe(true);
    expect(aircraftTokenMatchesFlight('B38M', 'B737-800')).toBe(true);
    expect(aircraftTokenMatchesFlight('B777F', 'B777')).toBe(true);
    expect(aircraftTokenMatchesFlight('B737-800', 'B737 MAX')).toBe(false);
    expect(
      pickBestRateCardForFlight(
        [
          { aircraftType: 'A320', category: 'Int', validFrom: '2026-01-01' },
          { aircraftType: 'A321-200', category: 'Int', validFrom: '2026-01-01' },
        ],
        'A321',
        'Int',
      )?.aircraftType,
    ).toBe('A321-200');
  });

  it('prefers the longest matching aircraft token', () => {
    const cards = [
      { aircraftType: 'B737', serviceCode: 'TRND', validFrom: '2026-01-01' },
      { aircraftType: 'B737 MAX', serviceCode: 'TRND', validFrom: '2026-01-01' },
    ];
    const picked = pickBestRateCardForFlight(cards, 'B737 MAX-8', 'Dom');
    expect(picked?.aircraftType).toBe('B737 MAX');
  });

  it('matches slash-separated legacy category bands', () => {
    const card = { category: 'A320/B737/B737MAX', serviceCode: 'Scheduled Flight' };
    expect(rateCardMatchesFlightAircraft(card, 'IX · A320-251N')).toBe(true);
    expect(rateCardMatchesFlightAircraft(card, 'B737-800')).toBe(true);
  });

  it('matches AF-style grouped aircraftType with slash tokens', () => {
    const card = { aircraftType: 'A330/A350/B777-200/B787', category: 'Int' };
    expect(rateCardMatchesFlightAircraft(card, 'B777-200')).toBe(true);
    expect(rateCardMatchesFlightAircraft(card, 'A330')).toBe(true);
    expect(rateCardMatchesFlightAircraft(card, 'B737-800')).toBe(false);
  });

  it('forces a subtype onto the parent rate and keeps a specific subtype rate', () => {
    const parent = {
      aircraftType: 'A330/B777/B747',
      category: 'Int',
      price: 3350,
      validFrom: '2025-11-15',
    };
    const specific = {
      aircraftType: 'A330-200',
      category: 'Int',
      price: 4000,
      validFrom: '2025-11-15',
    };
    expect(rateCardMatchesFlightAircraft(parent, 'A330-200')).toBe(true);
    expect(pickBestRateCardForFlight([parent], 'A330-200', 'International')?.price).toBe(3350);
    expect(pickBestRateCardForFlight([parent], 'B747-400', 'International')?.price).toBe(3350);
    expect(pickBestRateCardForFlight([parent, specific], 'A330-200', 'International')?.price).toBe(
      4000,
    );
    expect(pickBestRateCardForFlight([parent, specific], 'B777-300ER', 'International')?.price).toBe(
      3350,
    );
  });

  it('strips flight-count notes before matching grouped aircraft', () => {
    const card = {
      aircraftType: 'A330/A350/B777-200/B787 (Flight less than 35)',
      category: 'Dom',
    };
    expect(rateCardMatchesFlightAircraft(card, 'B777-200')).toBe(true);
  });

  it('resolves mixed domestic/international labels by departure side', () => {
    expect(normalizeFlightCategory('domestic-international')).toBe('Int');
    expect(normalizeFlightCategory('international-domestic')).toBe('Dom');
  });

  it('keeps cargo rows distinct and falls back to the parent sector', () => {
    const international = { aircraftType: 'A330', category: 'Int', validFrom: '2026-01-01' };
    const cargo = { aircraftType: 'A330', category: 'IntCargo', validFrom: '2026-01-01' };
    expect(normalizeStoredFlightCategory('International-Cargo')).toBe('IntCargo');
    expect(normalizeFlightCategory('International-Cargo')).toBe('Int');
    expect(rateCardMatchesFlightCategory(cargo, 'International-Cargo')).toBe(true);
    expect(rateCardMatchesFlightCategory(cargo, 'International')).toBe(false);
    expect(rateCardMatchesFlightCategory(international, 'International-Cargo')).toBe(true);
    expect(pickBestRateCardForFlight([international, cargo], 'A330', 'International-Cargo')?.category).toBe(
      'IntCargo',
    );
    expect(pickBestRateCardForFlight([international], 'A330', 'International-Cargo')?.category).toBe(
      'Int',
    );
    expect(pickBestRateCardForFlight([international, cargo], 'A330', 'International')?.category).toBe(
      'Int',
    );
  });

  it('borrows the same-ICAO price when the airline has one stem on that code', () => {
    const icaoOf = (aircraftType: string) => {
      const compact = aircraftType.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (compact.startsWith('A32')) return 'C';
      if (compact.startsWith('A330')) return 'A330';
      if (compact.startsWith('Q400')) return 'C';
      return null;
    };
    const cards = [
      { aircraftType: 'A320', category: 'Int', validFrom: '2026-07-01', price: 1608 },
      { aircraftType: 'A330', category: 'Int', validFrom: '2026-07-01', price: 3282 },
      { aircraftType: 'Q400', category: 'Int', validFrom: '2026-07-01', price: 900 },
    ];
    expect(selectSharedIcaoRateCards(cards, 'A321-200', icaoOf).map((card) => card.aircraftType)).toEqual([
      'A320',
    ]);
    expect(pickBestRateCardForFlight(cards, 'A321-200', 'International', icaoOf)?.aircraftType).toBe(
      'A320',
    );
    expect(pickBestRateCardForFlight(cards, 'A321-200', 'International')?.aircraftType).toBeUndefined();
    expect(
      pickBestRateCardForFlight(cards, 'A321-200', 'International', undefined, undefined, {
        narrowBody200Sibling: true,
      })?.aircraftType,
    ).toBe('A320');
    expect(
      pickBestRateCardForFlight(
        [
          ...cards,
          { aircraftType: 'A321', category: 'Int', validFrom: '2026-07-01', price: 2100 },
        ],
        'A321-200',
        'International',
        undefined,
        undefined,
        { narrowBody200Sibling: true },
      )?.price,
    ).toBe(2100);
  });

  it('keeps separate prices when two stems on the same ICAO are priced apart', () => {
    const icaoOf = () => 'C';
    const cards = [
      { aircraftType: 'A320', category: 'Int', validFrom: '2026-07-01', price: 1608 },
      { aircraftType: 'A321', category: 'Int', validFrom: '2026-07-01', price: 2100 },
    ];
    expect(selectSharedIcaoRateCards(cards, 'A32N', icaoOf)).toEqual([]);
    expect(pickBestRateCardForFlight(cards, 'A321-200', 'Int', icaoOf)?.aircraftType).toBe('A321');
  });

  it('matches rate-card category using departure-side resolution', () => {
    const domesticCard = { category: 'Dom' };
    const internationalCard = { category: 'Int' };
    expect(
      rateCardMatchesFlightCategory(domesticCard, 'international-domestic'),
    ).toBe(true);
    expect(
      rateCardMatchesFlightCategory(internationalCard, 'domestic-international'),
    ).toBe(true);
  });
});
