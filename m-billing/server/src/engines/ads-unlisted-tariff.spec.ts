import { Types } from 'mongoose';
import { InvoiceEngineService } from './invoice-engine.service';
import { lookupExactAdhocRate, type RafAdhocLookupEntry } from '../shared/raf-adhoc-lookup';

describe('ADS equipment not on the contract, charged at the station tariff', () => {
  const tariff: RafAdhocLookupEntry[] = [
    {
      label: 'Conveyor belt loader',
      stationCode: '*',
      validFrom: new Date('2026-04-01'),
      validTo: new Date('2027-03-31'),
      unitPriceINR: 10070,
      unitPriceUSD: 132,
      uom: 'Per Hour',
    },
    {
      label: 'Conveyor belt loader',
      stationCode: 'MAA',
      validFrom: new Date('2026-04-01'),
      validTo: new Date('2027-03-31'),
      unitPriceINR: 9000,
      unitPriceUSD: 120,
      uom: 'Per Hour',
    },
    {
      label: 'Water service',
      stationCode: '*',
      validFrom: new Date('2025-04-01'),
      validTo: new Date('2026-03-31'),
      unitPriceINR: 5000,
      uom: 'Per service',
    },
  ];
  const on = (date: string, stationCode = 'MAA', domestic = true) => ({
    stationCode,
    billingDate: new Date(date),
    domestic,
  });

  describe('exact tariff lookup', () => {
    it('matches the name exactly, ignoring case and punctuation', () => {
      expect(lookupExactAdhocRate(['conveyor-belt  LOADER'], tariff, on('2026-10-05'))?.unitPrice).toBe(9000);
    });

    it('never matches a near name', () => {
      expect(lookupExactAdhocRate(['Baggage Freight Loader'], tariff, on('2026-10-05'))).toBeNull();
      expect(lookupExactAdhocRate(['Loader'], tariff, on('2026-10-05'))).toBeNull();
      expect(lookupExactAdhocRate(['Conveyor belt loader WB'], tariff, on('2026-10-05'))).toBeNull();
      expect(lookupExactAdhocRate(['', null, undefined], tariff, on('2026-10-05'))).toBeNull();
    });

    it("uses the station's own rate first, then the shared one", () => {
      expect(lookupExactAdhocRate(['Conveyor belt loader'], tariff, on('2026-10-05', 'MAA'))?.unitPrice).toBe(9000);
      expect(lookupExactAdhocRate(['Conveyor belt loader'], tariff, on('2026-10-05', 'DEL'))?.unitPrice).toBe(10070);
    });

    it('uses the dollar price for a dollar invoice and skips a rate without one', () => {
      expect(
        lookupExactAdhocRate(['Conveyor belt loader'], tariff, on('2026-10-05', 'MAA', false))?.unitPrice,
      ).toBe(120);
      expect(lookupExactAdhocRate(['Water service'], tariff, on('2026-01-05', 'MAA', false))).toBeNull();
    });

    it('ignores a rate outside its dates', () => {
      expect(lookupExactAdhocRate(['Water service'], tariff, on('2026-10-05'))).toBeNull();
      expect(lookupExactAdhocRate(['Water service'], tariff, on('2026-01-05'))?.unitPrice).toBe(5000);
    });
  });

  describe('on the invoice', () => {
    const taxEngine = {
      calculateLine: jest.fn(async (_ctx, input) => ({
        gstPercent: 18,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        lineAmountInclTax: input.lineAmountExclTax,
      })),
    } as never;
    const currencyEngine = { resolveFactor: jest.fn(async () => 1) } as never;
    const emptyModel = {
      find: () => ({ select: () => ({ lean: async () => [] }) }),
    } as never;
    const service = new InvoiceEngineService(taxEngine, currencyEngine, emptyModel, emptyModel);

    const rules = [
      {
        serviceCode: 'GPU-NB',
        includedForAds: true,
        freePerFlight: 0,
        unitPriceINR: 9500,
        uom: 'Per Hour',
        aircraftTypes: ['A320'],
      },
    ];
    const use = (
      serialNo: string,
      equipment: string,
      rateMatch: Record<string, unknown>,
    ) => ({
      _id: new Types.ObjectId(),
      customerCode: 'TG',
      customerName: 'Thai',
      billingPeriodStart: new Date('2026-09-01'),
      billingPeriodEnd: new Date('2026-09-30'),
      sourceType: 'ads',
      sourceRef: { serialNo, usageRowId: `${serialNo}:0` },
      operationalSnapshot: { aircraftType: 'A320', equipment_name: equipment, qty: 1, usageHours: 1 },
      rateMatch: {
        serviceCode: equipment,
        particular: equipment,
        aircraftType: 'A320',
        usedUnits: 1,
        freeAllowance: 0,
        ...rateMatch,
      },
    });
    const listed = use('1', 'GPU-NB', { unitPrice: 9500, uom: 'Per Hour', pricingBasis: 'rate_card' });
    const unlistedAtTariff = use('1', 'Conveyor belt loader', {
      unitPrice: 9000,
      uom: 'Per Service',
      pricingBasis: 'adhoc',
    });
    const unlistedFree = use('1', 'Wing Walking', {
      unitPrice: 0,
      uom: 'Per Service',
      pricingBasis: 'package_inclusive',
    });

    const compose = (contract: Record<string, unknown>, records: unknown[]) =>
      service.composeFromPreparation(
        {} as never,
        records as never,
        new Date('2026-10-01'),
        'INR',
        contract as never,
      );

    it('bills unlisted equipment at the tariff price when the contract opts in', async () => {
      const composed = await compose(
        { adsBillingEnabled: true, adsEquipmentRules: rules, chargeUnlistedAdsAtTariff: true },
        [listed, unlistedAtTariff, unlistedFree],
      );
      const byName = Object.fromEntries(
        composed.lines.map((row) => [row.description, row.lineAmountExclTax]),
      );
      expect(byName['GPU-NB']).toBe(9500);
      expect(byName['Conveyor belt loader']).toBe(9000);
      // No tariff rate for it, so it stays free.
      expect(byName['Wing Walking']).toBeUndefined();
      expect(composed.subtotalExclTax).toBe(18500);
    });

    it('leaves the same unlisted equipment free when the contract has not opted in', async () => {
      const composed = await compose({ adsBillingEnabled: true, adsEquipmentRules: rules }, [
        listed,
        unlistedAtTariff,
        unlistedFree,
      ]);
      expect(composed.lines.map((row) => row.description)).toEqual(['GPU-NB']);
      expect(composed.subtotalExclTax).toBe(9500);
    });

    it('does not bill unlisted equipment that preparation priced at zero', async () => {
      const composed = await compose(
        { adsBillingEnabled: true, adsEquipmentRules: rules, chargeUnlistedAdsAtTariff: true },
        [listed, unlistedFree],
      );
      expect(composed.lines.map((row) => row.description)).toEqual(['GPU-NB']);
    });

    it('matches Conveyor Belt Loader to a Baggage Freight Loader rule (on request only) instead of falling through to station tariff', async () => {
      const rulesWithBfl = [
        ...rules,
        {
          serviceCode: 'Baggage Freight Loader',
          includedForAds: true,
          alwaysChargeable: true,
          unitPriceINR: 9000,
          uom: 'Per Hour',
          remarks: 'Charged on request only',
        },
      ];
      const composed = await compose(
        { adsBillingEnabled: true, adsEquipmentRules: rulesWithBfl, chargeUnlistedAdsAtTariff: true },
        [listed, unlistedAtTariff],
      );
      expect(composed.lines.map((row) => row.description)).toEqual(['GPU-NB']);
      expect(composed.subtotalExclTax).toBe(9500);
    });
  });
});
