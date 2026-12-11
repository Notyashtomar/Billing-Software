import {
  buildAdsEquipmentRulesPayload,
  defaultAdsRuleAirline,
  listStationAdsRuleAirlines,
  pickAdsRuleContract,
} from '../../../../m-platform/client/lib/billing-shared/ads-equipment-rules-payload';

describe('ADS equipment rules payload', () => {
  it('lists station airlines A to Z and keeps the first as the default', () => {
    const airlines = listStationAdsRuleAirlines({
      customers: [
        { customerCode: '6E', name: 'IndiGo' },
        { customerCode: 'AI', name: 'Air India' },
        { customerCode: 'SG', name: 'spicejet' },
      ],
      contracts: [
        { customerCode: 'sg' },
        { customerCode: '6E' },
        { customerCode: 'AI' },
        { customerCode: 'AI' },
      ],
    });

    expect(airlines.map((row) => row.name)).toEqual(['Air India', 'IndiGo', 'spicejet']);
    expect(airlines[0]?.customerCode).toBe('AI');
  });

  it('defaults to the first active airline, skipping an earlier expired name', () => {
    const airlines = listStationAdsRuleAirlines({
      customers: [
        { customerCode: 'KA', name: 'Aero Nomad Airlines' },
        { customerCode: 'AI', name: 'Air India' },
      ],
      contracts: [{ customerCode: 'KA' }, { customerCode: 'AI' }],
    });
    const contracts = [
      { customerCode: 'KA', status: 'expired' },
      { customerCode: 'AI', status: 'active' },
    ];

    expect(defaultAdsRuleAirline(airlines, contracts)).toBe('AI');
  });

  it('picks the active agreement, then the latest start date', () => {
    const contracts = [
      { customerCode: 'ai', status: 'draft', priceValidFrom: '2026-06-01', id: 'draft' },
      { customerCode: 'AI', status: 'active', priceValidFrom: '2025-01-01', id: 'older' },
      { customerCode: 'AI', status: 'active', priceValidFrom: '2026-04-01', id: 'current' },
    ];

    expect(pickAdsRuleContract('ai', contracts)?.id).toBe('current');
  });

  it('writes the same rule fields the contract save sends to invoice generation', () => {
    const rows = buildAdsEquipmentRulesPayload({
      rules: [
        {
          serviceCode: '  GPU  ',
          freePerFlight: 2,
          alwaysChargeable: false,
          cumulativeMonthlyBasis: true,
          includedForAds: true,
          unitPriceINR: 10.126,
          unitPriceUSD: 0.1,
          uom: ' Per Hour ',
          aircraftTypes: [],
          remarks: '  bay  ',
        },
        {
          serviceCode: 'ASU',
          freePerFlight: 1,
          alwaysChargeable: true,
          cumulativeMonthlyBasis: true,
          unitPriceINR: 5,
          aircraftTypes: ['b737'],
        },
        { serviceCode: '   ', freePerFlight: 1 },
      ],
      validFrom: '2026-04-01',
      validTo: '2027-03-31',
      contractAircraftTypes: ['a320', 'a321'],
      contractCategory: 'Int',
    });

    expect(rows).toEqual([
      {
        serviceCode: 'GPU',
        freePerFlight: 2,
        freePerFlightNb: undefined,
        freePerFlightWb: undefined,
        alwaysChargeable: false,
        cumulativeMonthlyBasis: true,
        includedForAds: true,
        unitPriceINR: 10.13,
        unitPriceUSD: 0.1,
        uom: 'Per Hour',
        aircraftTypes: ['A320', 'A321'],
        aircraftType: undefined,
        effectiveMonth: undefined,
        category: 'Int',
        remarks: 'bay',
      },
      {
        serviceCode: 'ASU',
        freePerFlight: 1,
        freePerFlightNb: undefined,
        freePerFlightWb: undefined,
        alwaysChargeable: true,
        cumulativeMonthlyBasis: false,
        includedForAds: true,
        unitPriceINR: 5,
        unitPriceUSD: undefined,
        uom: 'EA',
        aircraftTypes: ['B737'],
        aircraftType: 'B737',
        effectiveMonth: undefined,
        category: 'Int',
        remarks: undefined,
      },
    ]);
  });
});
