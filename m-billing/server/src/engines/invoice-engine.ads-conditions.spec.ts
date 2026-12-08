import { Types } from 'mongoose';
import { InvoiceEngineService } from './invoice-engine.service';
import { buildAdsAnnexureTable } from './ads-equipment-annexure.util';

/** ADS rules that depend on standby, the bay, scheduled ground time or a monthly pool. */
describe('InvoiceEngineService ADS contract conditions', () => {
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
  const engineWithFlights = (flights: unknown[]) =>
    new InvoiceEngineService(
      taxEngine,
      currencyEngine,
      { find: () => ({ select: () => ({ lean: async () => flights }) }) } as never,
      emptyModel,
    );
  const service = engineWithFlights([]);

  const use = (opts: {
    serial: string;
    equipment: string;
    serviceCode?: string;
    uom: string;
    unitPrice?: number;
    date?: string;
    qty?: number;
    usageHours?: number;
    remarks?: string;
    customerCode?: string;
  }) => ({
    _id: new Types.ObjectId(),
    customerCode: opts.customerCode ?? 'G9',
    customerName: 'Airline',
    billingPeriodStart: new Date('2026-09-01'),
    billingPeriodEnd: new Date('2026-09-30'),
    sourceType: 'ads',
    sourceRef: { serialNo: opts.serial, usageRowId: `${opts.serial}:${opts.equipment}`, flightNo: 'XX1' },
    operationalSnapshot: {
      aircraftType: 'A320',
      equipment_name: opts.equipment,
      adsParticular: opts.equipment,
      qty: opts.qty ?? 1,
      usageHours: opts.usageHours,
      remarks: opts.remarks,
      billingDateYmd: opts.date ?? '2026-09-01',
      serialNumber: opts.serial,
    },
    rateMatch: {
      serviceCode: opts.serviceCode ?? `ADS - Equipment - ${opts.equipment}`,
      unitPrice: opts.unitPrice ?? 0,
      usedUnits: opts.qty ?? 1,
      freeAllowance: 0,
      particular: opts.equipment,
      aircraftType: 'A320',
      uom: opts.uom,
      pricingBasis: 'rate_card',
    },
  });

  const compose = (
    engine: InvoiceEngineService,
    records: unknown[],
    contract: unknown,
    stationCode = 'DEL',
  ) =>
    engine.composeFromPreparation(
      { stationCode } as never,
      records as never,
      new Date('2026-10-01'),
      'INR',
      contract as never,
    );

  describe('standby equipment', () => {
    const rules = [
      {
        serviceCode: 'Ground Power Unit-140 KV',
        includedForAds: true,
        alwaysChargeable: true,
        unitPriceINR: 7800,
        uom: 'Per Turnaround',
        aircraftTypes: [],
      },
    ];
    const records = [
      use({ serial: '1', equipment: 'Ground Power Unit - 140KV', uom: 'Per Turnaround', remarks: '00:30' }),
      use({
        serial: '2',
        equipment: 'Ground Power Unit - 140KV',
        uom: 'Per Turnaround',
        remarks: '00:30 (STAND BY ON ARR)',
      }),
    ];

    it('bills standby units at the contract standby percent on their own line', async () => {
      const composed = await compose(service, records, {
        adsBillingEnabled: true,
        conditionalCharges: { standbyChargesPercent: 50 },
        adsEquipmentRules: rules,
      });
      expect(composed.lines).toHaveLength(2);
      const normal = composed.lines.find((line) => line.description === 'Ground Power Unit - 140KV')!;
      const standby = composed.lines.find((line) => line.description !== 'Ground Power Unit - 140KV')!;
      expect(normal.quantity).toBe(1);
      expect(normal.unitPrice).toBe(7800);
      expect(standby.description).toBe('Ground Power Unit - 140KV [50% stand by charged]');
      expect(standby.quantity).toBe(1);
      expect(standby.unitPrice).toBe(7800);
      expect(standby.lineAmountExclTax).toBe(3900);
      expect(standby.sourceRef?.standbyChargePercent).toBe(50);
      expect(standby.sourceRef?.standbyListedRate).toBe(true);
      expect(composed.subtotalExclTax).toBe(11700);
    });

    it('bills S/BY and SBY remarks at the standby percent', async () => {
      const composed = await compose(
        service,
        [
          use({
            serial: '1',
            equipment: 'Air Start Unit - Wide Body',
            uom: 'Per Turnaround',
            remarks: '00:15(S/BY ON DEP REF BY KLM ENG)',
          }),
          use({
            serial: '2',
            equipment: 'Air Start Unit - Wide Body',
            uom: 'Per Turnaround',
            remarks: '00:10',
          }),
          use({
            serial: '3',
            equipment: 'Air Start Unit - Wide Body',
            uom: 'Per Turnaround',
            remarks: '00:06 SBY',
          }),
        ],
        {
          adsBillingEnabled: true,
          conditionalCharges: { standbyChargesPercent: 50 },
          adsEquipmentRules: [
            {
              serviceCode: 'Air Start Unit - Wide Body',
              includedForAds: true,
              alwaysChargeable: true,
              unitPriceINR: 10000,
              uom: 'Per Turnaround',
              aircraftTypes: [],
            },
          ],
        },
        'MAA',
      );
      expect(composed.lines).toHaveLength(2);
      const normal = composed.lines.find((line) => line.description === 'Air Start Unit - Wide Body')!;
      const standby = composed.lines.find((line) => line.description !== 'Air Start Unit - Wide Body')!;
      expect(normal.quantity).toBe(1);
      expect(normal.lineAmountExclTax).toBe(10000);
      expect(standby.description).toBe('Air Start Unit - Wide Body [50% stand by charged]');
      expect(standby.quantity).toBe(2);
      expect(standby.unitPrice).toBe(10000);
      expect(standby.lineAmountExclTax).toBe(10000);
      expect(standby.sourceRef?.standbyChargePercent).toBe(50);
    });

    it('bills standby in full when the contract has no standby percent', async () => {
      const composed = await compose(service, records, {
        adsBillingEnabled: true,
        adsEquipmentRules: rules,
      });
      expect(composed.lines).toHaveLength(1);
      expect(composed.lines[0].quantity).toBe(2);
      expect(composed.lines[0].unitPrice).toBe(7800);
    });

    it('does not price a pushback waiting for ATC or a cancelled departure as standby', async () => {
      const composed = await compose(
        service,
        [
          use({
            serial: '1',
            equipment: 'Push Back Narrow Body',
            uom: 'Per Push',
            remarks: '00:27 (STAND BY AT BAY B18 FOR A/C TOW DUE TO ATC CLEARANCE)',
          }),
          use({
            serial: '1',
            equipment: 'Push Back Narrow Body',
            uom: 'Per Push',
            remarks: '00:40 (STAND BY AT BAY B18 FOR DEP FINALLY DEP CANCELLED)',
          }),
        ],
        {
          adsBillingEnabled: true,
          conditionalCharges: { standbyChargesPercent: 50 },
          adsEquipmentRules: [
            {
              serviceCode: 'Push Back Narrow Body',
              includedForAds: true,
              unitPriceINR: 140,
              uom: 'Per Push',
              freePerFlight: 1,
              aircraftTypes: [],
            },
          ],
        },
      );
      expect(composed.lines).toHaveLength(1);
      expect(composed.lines[0].description).toBe('Push Back Narrow Body');
      expect(composed.lines[0].unitPrice).toBe(140);
      expect(composed.lines[0].quantity).toBe(1);
      expect(composed.lines[0].lineAmountExclTax).toBe(140);
    expect(composed.lines[0].sourceRef?.standbyChargePercent).toBeUndefined();
  });

  it('bills a BME ground power unit as GPU-140KV only when the contract ADS clause is on', async () => {
    const contract = {
      adsBillingEnabled: true,
      billBmeEquipment: false,
      conditionalCharges: {},
      adsEquipmentRules: [
        {
          serviceCode: 'Ground Power Unit-140 KV',
          includedForAds: true,
          unitPriceINR: 6600,
          uom: 'Per Hour',
          aircraftTypes: [],
        },
      ],
    };
    await expect(
      compose(
        service,
        [
          use({
            serial: '1',
            equipment: 'Ground Power Unit (BME)',
            uom: 'Per Hour',
            usageHours: 1.5,
            remarks: '01:30',
          }),
        ],
        contract,
      ),
    ).rejects.toThrow(/No billable invoice lines/);

    const onlyBmeBilled = await compose(
      service,
      [
        use({
          serial: '1',
          equipment: 'Ground Power Unit (BME)',
          uom: 'Per Hour',
          usageHours: 1.5,
          remarks: '01:30',
        }),
      ],
      { ...contract, billBmeEquipment: true },
    );
    expect(onlyBmeBilled.lines).toHaveLength(1);
    expect(onlyBmeBilled.lines[0].description).toBe('Ground Power Unit (BME)');
    expect(onlyBmeBilled.lines[0].unitPrice).toBe(6600);

    const besideNamedGpu = await compose(
      service,
      [
        use({
          serial: '2',
          equipment: 'Ground Power Unit (BME)',
          uom: 'Per Hour',
          usageHours: 1,
          remarks: '01:00',
        }),
        {
          ...use({
            serial: '2',
            equipment: 'Ground Power Unit - 140KV',
            uom: 'Per Hour',
            usageHours: 1,
            remarks: '01:00',
          }),
          sourceRef: { serialNo: '2', usageRowId: '2:gpu140', flightNo: 'XX1' },
        },
      ],
      contract,
    );
    expect(besideNamedGpu.lines).toHaveLength(1);
    expect(besideNamedGpu.lines[0].description).toBe('Ground Power Unit - 140KV');
    expect(besideNamedGpu.lines[0].sourceRef?.usedQuantity).toBe(1);
  });
  });

  it('charges a per-turnaround passenger coach once per flight', async () => {
    const contract = {
      adsBillingEnabled: true,
      adsEquipmentRules: [
        {
          serviceCode: 'Passenger Coach',
          includedForAds: true,
          alwaysChargeable: true,
          unitPriceINR: 190,
          uom: 'Per Turnaround',
          aircraftTypes: [],
        },
      ],
    };
    const composed = await compose(
      service,
      [
        use({ serial: '1', equipment: 'Passenger Coach', uom: 'Per Turnaround', qty: 3 }),
        use({ serial: '2', equipment: 'Passenger Coach', uom: 'Per Turnaround', qty: 2 }),
      ],
      contract,
    );
    expect(composed.lines).toHaveLength(1);
    expect(composed.lines[0].sourceRef?.usedQuantity).toBe(5);
    // Two flights, one charge each.
    expect(composed.lines[0].quantity).toBe(2);
    expect(composed.lines[0].lineAmountExclTax).toBe(380);
  });

  it('does not charge a second copy of the same step-ladder engagement', async () => {
    const contract = {
      adsBillingEnabled: true,
      adsEquipmentRules: [
        {
          serviceCode: 'Pax Step Ladder (remote bay) Motorized - Narrow Body',
          includedForAds: true,
          unitPriceINR: 120,
          uom: 'Per Flight',
          freePerFlight: 1,
          aircraftTypes: [],
        },
      ],
    };
    const ladder = (
      serial: string,
      row: string,
      from: string,
      to: string,
      remarks: string,
    ) => ({
      ...use({
        serial,
        equipment: 'Motorized Passenger Step Ladder',
        uom: 'Per Flight',
        remarks,
      }),
      sourceRef: { serialNo: serial, usageRowId: `${serial}:${row}`, flightNo: 'KU383' },
      operationalSnapshot: {
        aircraftType: 'A321-200',
        equipment_name: 'Motorized Passenger Step Ladder',
        adsParticular: 'Motorized Passenger Step Ladder',
        qty: 1,
        remarks,
        from_time: from,
        to_time: to,
        serialNumber: serial,
      },
    });
    const composed = await compose(
      service,
      [
        // One use, saved twice with the same times.
        ladder('1', '7', '06:30', '07:35', '01:05'),
        ladder('1', '8', '06:30', '07:35', '01:05'),
        // Three different positions on one flight. One is free.
        ladder('2', '9', '06:30', '07:10', '00:40 (AT BAY B18)'),
        ladder('2', '19', '23:25', '01:45', '02:20 (USED AT BAY 246)'),
        ladder('2', '22', '14:50', '14:55', '00:05 (USED AT BAY 246)'),
      ],
      contract,
    );
    expect(composed.lines).toHaveLength(1);
    expect(composed.lines[0].sourceRef?.usedQuantity).toBe(4);
    expect(composed.lines[0].quantity).toBe(2);
    expect(composed.lines[0].lineAmountExclTax).toBe(240);
  });

  it('charges any per-turnaround equipment once per flight', async () => {
    const composed = await compose(
      service,
      [
        // Six GPU entries on three flights, as on the Air Arabia September invoice.
        use({ serial: '1', equipment: 'Ground Power Unit - 140KV', uom: 'Per Turnaround', remarks: '00:58' }),
        ...['a', 'b'].map((suffix) => ({
          ...use({ serial: '2', equipment: 'Ground Power Unit - 140KV', uom: 'Per Turnaround', remarks: '02:30' }),
          sourceRef: { serialNo: '2', usageRowId: `2:${suffix}`, flightNo: 'XX1' },
        })),
        ...['a', 'b', 'c'].map((suffix) => ({
          ...use({ serial: '3', equipment: 'Ground Power Unit - 140KV', uom: 'Per Turnaround', remarks: '00:52' }),
          sourceRef: { serialNo: '3', usageRowId: `3:${suffix}`, flightNo: 'XX1' },
        })),
      ],
      {
        adsBillingEnabled: true,
        adsEquipmentRules: [
          {
            serviceCode: 'Ground Power Unit-140 KV',
            includedForAds: true,
            alwaysChargeable: true,
            unitPriceINR: 7800,
            uom: 'Per Turnaround',
            aircraftTypes: [],
          },
        ],
      },
    );
    expect(composed.lines).toHaveLength(1);
    expect(composed.lines[0].sourceRef?.usedQuantity).toBe(6);
    expect(composed.lines[0].quantity).toBe(3);
  });

  it('never bills a row marked "Charged on request only"', async () => {
    const contract = {
      adsBillingEnabled: true,
      adsEquipmentRules: [
        {
          serviceCode: 'Ramp Car',
          includedForAds: true,
          alwaysChargeable: true,
          unitPriceINR: 2200,
          uom: 'Per Hour',
          remarks: 'Charged on request only',
          aircraftTypes: [],
        },
        {
          serviceCode: 'Crew Coach',
          includedForAds: true,
          alwaysChargeable: true,
          unitPriceINR: 5400,
          uom: 'Per Trip',
          aircraftTypes: [],
        },
      ],
    };
    const composed = await compose(
      service,
      [
        use({ serial: '1', equipment: 'Ramp Car', uom: 'Per Hour', usageHours: 2 }),
        use({ serial: '1', equipment: 'Crew Coach', uom: 'Per Trip' }),
      ],
      contract,
    );
    expect(composed.lines.map((line) => line.description)).toEqual(['Crew Coach']);
  });

  it('does not charge a pushback that was kept in hold', async () => {
    const contract = {
      adsBillingEnabled: true,
      adsEquipmentRules: [
        {
          serviceCode: 'Push Back-Narrow Body',
          includedForAds: true,
          alwaysChargeable: false,
          freePerFlight: 1,
          unitPriceINR: 27800,
          uom: 'Per Push',
          aircraftTypes: [],
        },
        {
          serviceCode: 'Crew Coach',
          includedForAds: true,
          alwaysChargeable: true,
          unitPriceINR: 5400,
          uom: 'Per Trip',
          aircraftTypes: [],
        },
      ],
    };
    const push = (serial: string, remarks: string) =>
      use({
        serial,
        equipment: 'Push Back Narrow Body',
        uom: 'Per Push',
        remarks,
        customerCode: 'KB',
      });
    const composed = await compose(
      service,
      [
        push('1', '00:25 (P/BACK CONNECTED BUT KEPT IN HOLD DUE TO ATC CLEARANCE)'),
        push('2', '00:20'),
        use({ serial: '2', equipment: 'Crew Coach', uom: 'Per Trip', customerCode: 'KB' }),
      ],
      contract,
    );
    // The held push is not a use. The other flight's one pushback is inside the free count.
    expect(composed.lines.map((line) => line.description)).toEqual(['Crew Coach']);
  });

  it('keeps charging every trip when the passenger coach is priced per trip', async () => {
    const composed = await compose(
      service,
      [use({ serial: '1', equipment: 'Passenger Coach', uom: 'Per Trip', qty: 3 })],
      {
        adsBillingEnabled: true,
        adsEquipmentRules: [
          {
            serviceCode: 'Passenger Coach',
            includedForAds: true,
            alwaysChargeable: true,
            unitPriceINR: 579,
            uom: 'Per Trip',
            aircraftTypes: [],
          },
        ],
      },
    );
    expect(composed.lines[0].quantity).toBe(3);
  });

  describe('free at a remote bay', () => {
    const contract = {
      adsBillingEnabled: true,
      adsEquipmentRules: [
        {
          serviceCode: 'Passenger Coach',
          includedForAds: true,
          alwaysChargeable: false,
          unitPriceINR: 190,
          uom: 'Per Turnaround',
          remarks: 'FOC for Remote Bay',
          aircraftTypes: [],
        },
      ],
    };
    const records = [
      use({ serial: '1', equipment: 'Passenger Coach', uom: 'Per Turnaround', qty: 2 }),
      use({ serial: '2', equipment: 'Passenger Coach', uom: 'Per Turnaround', qty: 3 }),
      use({ serial: '3', equipment: 'Passenger Coach', uom: 'Per Turnaround', qty: 1 }),
    ];
    const flights = [
      { SerialNo: 1, stationCode: 'DEL', rampDetails1: { BayFinal: 'R-04' } },
      { SerialNo: 2, stationCode: 'DEL', rampDetails1: { BayFinal: 'A08' } },
      { SerialNo: 3, stationCode: 'DEL', rampDetails1: { BayFinal: '' } },
    ];

    it('bills only flights that were not at a remote bay', async () => {
      const composed = await compose(engineWithFlights(flights), records, contract);
      expect(composed.lines).toHaveLength(1);
      expect(composed.lines[0].sourceRef?.usedQuantity).toBe(6);
      // Remote flight is free. Contact flight and the flight with no bay are charged once each.
      expect(composed.lines[0].quantity).toBe(2);
      expect(composed.lines[0].sourceRef?.chargedByFlight).toEqual({ '2': 1, '3': 1 });
    });

    it('prints the same per-flight counts on the annexure', async () => {
      const composed = await compose(engineWithFlights(flights), records, contract);
      const table = buildAdsAnnexureTable(records as never, contract.adsEquipmentRules, composed.lines);
      const key = table.columns[0].key;
      expect(table.rows.map((row) => row.serialNo)).toEqual(['2', '3']);
      expect(table.totals[key]).toBe(2);
    });
  });

  describe('free for the scheduled ground time', () => {
    const contract = {
      adsBillingEnabled: true,
      adsEquipmentRules: [
        {
          serviceCode: 'Ground Power Unit-140 KV',
          includedForAds: true,
          alwaysChargeable: false,
          unitPriceINR: 6600,
          uom: 'Per Hour',
          remarks: 'FOC for SGT time',
          aircraftTypes: [],
        },
      ],
    };
    const scheduled = (serial: number) => ({
      SerialNo: serial,
      stationCode: 'DEL',
      mainDetails: {
        STADate: '01/09/2026',
        STATime: '10:00',
        STDDate: '01/09/2026',
        STDTime: '11:30',
      },
    });

    it('bills only the hours beyond the scheduled ground time', async () => {
      const composed = await compose(
        engineWithFlights([scheduled(1), scheduled(2)]),
        [
          // 3 h used, 1 h 30 scheduled → 1 h 30 beyond → 2 hours.
          use({
            serial: '1',
            equipment: 'Ground Power Unit - 140KV',
            uom: 'Per Hour',
            usageHours: 3,
            customerCode: 'CX',
          }),
          // Inside the scheduled ground time → free.
          use({
            serial: '2',
            equipment: 'Ground Power Unit - 140KV',
            uom: 'Per Hour',
            usageHours: 1,
            customerCode: 'CX',
          }),
        ],
        contract,
      );
      expect(composed.lines).toHaveLength(1);
      expect(composed.lines[0].quantity).toBe(2);
      expect(composed.lines[0].sourceRef?.usedQuantity).toBe(4);
      expect(composed.lines[0].lineAmountExclTax).toBe(13200);
    });

    it('bills the whole use when the flight has no scheduled times', async () => {
      const composed = await compose(
        engineWithFlights([{ SerialNo: 1, stationCode: 'DEL', mainDetails: {} }]),
        [
          use({
            serial: '1',
            equipment: 'Ground Power Unit - 140KV',
            uom: 'Per Hour',
            usageHours: 3,
            customerCode: 'CX',
          }),
        ],
        contract,
      );
      expect(composed.lines[0].quantity).toBe(3);
    });
  });

  it('bills Cathay wheelchairs from the combined contract name after 900 free', async () => {
    const contract = {
      adsBillingEnabled: true,
      adsEquipmentRules: [
        {
          serviceCode: 'Wheel Chair-WCHR/WCHC/WCHS',
          includedForAds: true,
          unitPriceINR: 600,
          uom: 'Per Service',
          remarks: '900 Per month based on double daily flights',
          aircraftTypes: [],
        },
      ],
    };
    const composed = await compose(service, [
      use({
        serial: '1',
        equipment: 'WCHR',
        serviceCode: 'Scheduled Flight - WCHR',
        uom: 'Per Service',
        qty: 950,
        date: '2026-11-02',
        customerCode: 'CX',
      }),
      use({
        serial: '2',
        equipment: 'WCHS',
        serviceCode: 'Scheduled Flight - WCHS',
        uom: 'Per Service',
        qty: 40,
        date: '2026-11-03',
        customerCode: 'CX',
      }),
      use({
        serial: '3',
        equipment: 'WCHC',
        serviceCode: 'Scheduled Flight - WCHC',
        uom: 'Per Service',
        qty: 20,
        date: '2026-11-04',
        customerCode: 'CX',
      }),
    ], contract);
    const charged = composed.lines.reduce((sum, line) => sum + line.quantity, 0);
    const used = composed.lines.reduce(
      (sum, line) => sum + Number(line.sourceRef?.usedQuantity ?? 0),
      0,
    );
    expect(used).toBe(1010);
    expect(charged).toBe(110);
    expect(composed.lines.every((line) => line.unitPrice === 600)).toBe(true);
  });

  it('gives one monthly pool of free wheelchairs to WCHR, WCHS and WCHC together', async () => {
    const contract = {
      adsBillingEnabled: true,
      adsEquipmentRules: [
        {
          serviceCode: 'Wheel Chair - WCHR/S',
          includedForAds: true,
          alwaysChargeable: true,
          unitPriceINR: 600,
          uom: 'Per Service',
          remarks: '5 Per month based on double daily flights',
          aircraftTypes: [],
        },
        {
          // No price: these chairs are not billed, but they use up the pool.
          serviceCode: 'WCHC',
          includedForAds: true,
          alwaysChargeable: true,
          uom: 'Per Service',
          remarks: '5 Per month based on double daily flights',
          aircraftTypes: [],
        },
      ],
    };
    const chair = (serial: string, code: 'WCHR' | 'WCHS' | 'WCHC', qty: number, date: string) =>
      use({
        serial,
        equipment: code,
        serviceCode: `Scheduled Flight - ${code}`,
        uom: 'Per Service',
        qty,
        date,
        customerCode: 'CX',
      });
    const records = [
      // Given out of date order on purpose.
      chair('3', 'WCHR', 4, '2026-09-03'),
      chair('1', 'WCHS', 3, '2026-09-01'),
      chair('2', 'WCHC', 1, '2026-09-02'),
    ];
    const composed = await compose(service, records, contract);
    // Separate WCHC does not use the WCHR/S pool. 3 + 4 against 5 free charges 2.
    expect(composed.lines).toHaveLength(1);
    expect(composed.lines[0].quantity).toBe(2);
    expect(composed.lines[0].unitPrice).toBe(600);
    expect(composed.lines[0].sourceRef?.usedQuantity).toBe(7);
    expect(composed.lines[0].sourceRef?.freeAllowance).toBe(5);
    expect(composed.lines[0].sourceRef?.chargedByFlight).toEqual({ '3': 2 });

    const table = buildAdsAnnexureTable(records as never, contract.adsEquipmentRules, composed.lines);
    expect(table.rows.map((row) => row.serialNo)).toEqual(['3']);
    expect(Object.values(table.totals)).toEqual([2]);
  });

  it('keeps a separate WCHC free count even when the number matches WCHR/S', async () => {
    const contract = {
      adsBillingEnabled: true,
      adsEquipmentRules: [
        {
          serviceCode: 'Wheel Chair - WCHR',
          includedForAds: true,
          unitPriceINR: 600,
          freePerFlight: 2,
          uom: 'Per Service',
          aircraftTypes: [],
        },
        {
          serviceCode: 'WCHC',
          includedForAds: true,
          unitPriceINR: 900,
          freePerFlight: 2,
          uom: 'Per Service',
          aircraftTypes: [],
        },
      ],
    };
    const composed = await compose(
      service,
      [
        use({
          serial: '1',
          equipment: 'WCHR',
          serviceCode: 'Scheduled Flight - WCHR',
          uom: 'Per Service',
          qty: 3,
          customerCode: 'CX',
        }),
        use({
          serial: '1',
          equipment: 'WCHC',
          serviceCode: 'Scheduled Flight - WCHC',
          uom: 'Per Service',
          qty: 2,
          customerCode: 'CX',
        }),
      ],
      contract,
    );
    const wchr = composed.lines.find((line) => line.description.includes('WCHR'))!;
    const wchc = composed.lines.find((line) => line.description.includes('WCHC'));
    expect(wchr.quantity).toBe(1);
    expect(wchr.unitPrice).toBe(600);
    expect(wchc).toBeUndefined();
  });

  it('bills nothing while the month stays inside the wheelchair pool', async () => {
    const contract = {
      adsBillingEnabled: true,
      adsEquipmentRules: [
        {
          serviceCode: 'Wheel Chair - WCHR/S',
          includedForAds: true,
          alwaysChargeable: true,
          unitPriceINR: 600,
          uom: 'Per Service',
          remarks: '900 Per month based on double daily flights',
          aircraftTypes: [],
        },
      ],
    };
    // 900 used against a pool of 900: nothing is left to invoice.
    const chairs = (serial: string, qty: number, date: string) =>
      use({
        serial,
        equipment: 'WCHR',
        serviceCode: 'Scheduled Flight - WCHR',
        uom: 'Per Service',
        qty,
        date,
        customerCode: 'CX',
      });
    await expect(
      compose(service, [chairs('1', 400, '2026-09-01'), chairs('2', 500, '2026-09-02')], contract),
    ).rejects.toThrow('No billable invoice lines');
  });
});
