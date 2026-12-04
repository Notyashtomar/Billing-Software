import { Types } from 'mongoose';
import { InvoiceEngineService } from '../engines/invoice-engine.service';
import {
  cancellationWindowPercent,
  chargeTiersError,
  cleanChargeTiers,
  delayStepPercent,
  handlingSaysChangeOfLoad,
  normalizeCancellationWindows,
  normalizeDelaySteps,
} from './charge-tiers.util';
import {
  cancellationChargeForLine,
  resolveLineAdditionalChargePercent,
  resolveLineConcessionPercent,
} from './invoice-concession.util';

describe('charge tiers', () => {
  describe('delay steps', () => {
    const steps = normalizeDelaySteps([
      { afterHours: 4, percent: 20 },
      { afterHours: 2, percent: 10 },
      { afterHours: 8, percent: 50 },
    ]);

    it('sorts the steps and drops rows that are not complete', () => {
      expect(steps.map((step) => step.afterHours)).toEqual([2, 4, 8]);
      expect(
        normalizeDelaySteps([{ afterHours: 2 }, { percent: 10 }, { afterHours: -1, percent: 5 }, null]),
      ).toEqual([]);
      expect(normalizeDelaySteps(undefined)).toEqual([]);
    });

    it('charges the highest step the delay has passed', () => {
      expect(delayStepPercent(steps, 90)).toBe(0);
      expect(delayStepPercent(steps, 120)).toBe(0);
      expect(delayStepPercent(steps, 121)).toBe(10);
      expect(delayStepPercent(steps, 4 * 60 + 1)).toBe(20);
      expect(delayStepPercent(steps, 12 * 60)).toBe(50);
    });

    it('charges nothing for no delay or a missing delay', () => {
      expect(delayStepPercent(steps, 0)).toBe(0);
      expect(delayStepPercent(steps, null)).toBe(0);
      expect(delayStepPercent([], 600)).toBe(0);
    });
  });

  describe('cancellation windows', () => {
    const windows = normalizeCancellationWindows([
      { withinHours: 24, percent: 25 },
      { withinHours: 6, percent: 100 },
      { withinHours: 12, percent: 50 },
    ]);

    it('uses the tightest window the notice falls in', () => {
      expect(cancellationWindowPercent(windows, 2)).toBe(100);
      expect(cancellationWindowPercent(windows, 6)).toBe(100);
      expect(cancellationWindowPercent(windows, 6.5)).toBe(50);
      expect(cancellationWindowPercent(windows, 20)).toBe(25);
    });

    it('charges nothing when the notice is earlier than every window', () => {
      expect(cancellationWindowPercent(windows, 30)).toBeNull();
      expect(cancellationWindowPercent(windows, null)).toBeNull();
      expect(cancellationWindowPercent(windows, -1)).toBeNull();
    });
  });

  describe('change of load', () => {
    it('reads the handling wording and refuses the negative form', () => {
      expect(handlingSaysChangeOfLoad('Technical landing with change of load')).toBe(true);
      expect(handlingSaysChangeOfLoad('Return to ramp - physical change of load')).toBe(true);
      expect(handlingSaysChangeOfLoad('Technical landing without change of load')).toBe(false);
      expect(handlingSaysChangeOfLoad('Technical landing - no physical change of load')).toBe(false);
      expect(handlingSaysChangeOfLoad('Technical landing')).toBe(false);
    });
  });

  describe('validation', () => {
    it('accepts an empty or valid set', () => {
      expect(chargeTiersError(null)).toBeNull();
      expect(chargeTiersError({})).toBeNull();
      expect(
        chargeTiersError({
          delaySteps: [{ afterHours: 2, percent: 10 }],
          cancellationWindows: [{ withinHours: 12, percent: 50 }],
          technicalChangeOfLoadPercent: 75,
        }),
      ).toBeNull();
    });

    it('names what is wrong', () => {
      expect(chargeTiersError({ delaySteps: [{ afterHours: 2 }] })).toMatch(/percent/);
      expect(
        chargeTiersError({
          delaySteps: [
            { afterHours: 2, percent: 10 },
            { afterHours: 2, percent: 20 },
          ],
        }),
      ).toMatch(/twice/);
      expect(chargeTiersError({ cancellationWindows: [{ withinHours: 0, percent: 50 }] })).toMatch(
        /hours above 0/,
      );
      expect(chargeTiersError({ cancellationWindows: [{ withinHours: 6, percent: 150 }] })).toMatch(
        /0 to 100/,
      );
      expect(chargeTiersError({ returnToRampChangeOfLoadPercent: 120 })).toMatch(/Return to ramp/);
    });

    it('stores nothing when every part is empty', () => {
      expect(cleanChargeTiers({ delaySteps: [], cancellationWindows: [] })).toBeUndefined();
      expect(cleanChargeTiers({ technicalChangeOfLoadPercent: 0 })).toBeUndefined();
      expect(cleanChargeTiers({ delaySteps: [{ afterHours: 2, percent: 10 }] })).toEqual({
        delaySteps: [{ afterHours: 2, percent: 10 }],
      });
    });
  });

  describe('on a flight line', () => {
    const line = (snapshot: Record<string, unknown>) => ({
      sourceRef: { operationalSnapshot: snapshot, sourceType: 'scheduled_flight' },
    });
    const cancelled = (intimationTime: string) =>
      line({
        isCancelled: true,
        staDate: '2026-09-10',
        staTime: '18:00',
        cancellationIntimationTime: intimationTime,
        categoryOfFlight: 'Int',
      });

    it('a contract without tiers keeps the single six-hour delay percent', () => {
      const contract = { conditionalCharges: { delayChargesPercent: 10 } };
      expect(resolveLineAdditionalChargePercent(line({ delayOnSta: '05:00' }), contract)).toBe(0);
      expect(resolveLineAdditionalChargePercent(line({ delayOnSta: '06:01' }), contract)).toBe(10);
    });

    it('delay steps replace the single percent', () => {
      const contract = {
        conditionalCharges: { delayChargesPercent: 10 },
        chargeTiers: {
          delaySteps: [
            { afterHours: 2, percent: 15 },
            { afterHours: 4, percent: 30 },
          ],
        },
      };
      expect(resolveLineAdditionalChargePercent(line({ delayOnSta: '01:30' }), contract)).toBe(0);
      expect(resolveLineAdditionalChargePercent(line({ delayOnSta: '02:30' }), contract)).toBe(15);
      expect(resolveLineAdditionalChargePercent(line({ delayOnSta: '07:00' }), contract)).toBe(30);
    });

    it('a contract without windows keeps the single cancellation window', () => {
      const contract = {
        cancellationWithinHours: 12,
        conditionalCharges: { cancellationWithinHoursPercent: 50 },
      };
      // Told 8 hours before schedule.
      expect(resolveLineConcessionPercent(cancelled('2026-09-10T10:00:00'), contract)).toBe(50);
      // Told 30 hours before schedule.
      expect(resolveLineConcessionPercent(cancelled('2026-09-09T12:00:00'), contract)).toBe(0);
    });

    it('cancellation windows replace the single window', () => {
      const contract = {
        cancellationWithinHours: 12,
        conditionalCharges: { cancellationWithinHoursPercent: 50 },
        chargeTiers: {
          cancellationWindows: [
            { withinHours: 6, percent: 100 },
            { withinHours: 24, percent: 25 },
          ],
        },
      };
      expect(resolveLineConcessionPercent(cancelled('2026-09-10T14:00:00'), contract)).toBe(100);
      expect(resolveLineConcessionPercent(cancelled('2026-09-10T10:00:00'), contract)).toBe(25);
      expect(cancellationChargeForLine(cancelled('2026-09-08T10:00:00'), contract)).toEqual({
        charged: false,
        percent: null,
        stepped: true,
      });
      // A flight that is not cancelled is never charged from the windows.
      expect(
        cancellationChargeForLine(line({ staDate: '2026-09-10', staTime: '18:00' }), contract).charged,
      ).toBe(false);
    });

    it('technical landing and return to ramp use the second percent only with a change of load', () => {
      const contract = {
        conditionalCharges: { technicalHandlingChargesPercent: 50, returnToRamp: 25 },
        chargeTiers: { technicalChangeOfLoadPercent: 100, returnToRampChangeOfLoadPercent: 60 },
      };
      expect(
        resolveLineConcessionPercent(line({ typeOfHandling: 'Technical landing' }), contract),
      ).toBe(50);
      expect(
        resolveLineConcessionPercent(
          line({ typeOfHandling: 'Technical landing with change of load' }),
          contract,
        ),
      ).toBe(100);
      expect(
        resolveLineConcessionPercent(
          line({ typeOfHandling: 'Technical landing without change of load' }),
          contract,
        ),
      ).toBe(50);
      expect(
        resolveLineConcessionPercent(line({ typeOfHandling: 'Return to ramp' }), contract),
      ).toBe(25);
      expect(
        resolveLineConcessionPercent(
          line({ typeOfHandling: 'Return to ramp', changeOfLoad: true }),
          contract,
        ),
      ).toBe(60);
      // No second percent saved: the first one stays.
      expect(
        resolveLineConcessionPercent(
          line({ typeOfHandling: 'Technical landing with change of load' }),
          { conditionalCharges: { technicalHandlingChargesPercent: 50 } },
        ),
      ).toBe(50);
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

    const flight = (serialNo: string, delayOnSta: string) =>
      ({
        customerCode: 'IX',
        customerName: 'Air India Express',
        billingPeriodStart: new Date('2026-09-01'),
        billingPeriodEnd: new Date('2026-09-30'),
        sourceType: 'scheduled_flight',
        sourceRef: { serialNo },
        operationalSnapshot: {
          categoryOfFlight: 'Dom',
          typeOfHandling: 'Scheduled',
          typeOfFlight: 'Turnaround',
          delayOnSta,
          aircraftType: 'B737-800',
        },
        rateMatch: { serviceCode: 'BHS', unitPrice: 10000 },
      }) as never;

    it('bills each delay step as its own line at the right price', async () => {
      const contract = {
        _id: new Types.ObjectId(),
        concessionRates: { dom: 15 },
        chargeTiers: {
          delaySteps: [
            { afterHours: 2, percent: 10 },
            { afterHours: 4, percent: 20 },
          ],
        },
      } as never;
      const composed = await service.composeFromPreparation(
        {} as never,
        [flight('1', '00:30'), flight('2', '03:00'), flight('3', '05:00')],
        new Date('2026-09-30'),
        'INR',
        contract,
      );
      const prices = composed.lines.map((row) => row.unitPrice).sort((a, b) => a - b);
      expect(prices).toEqual([10000, 11000, 12000]);
      expect(composed.subtotalExclTax).toBe(33000);
    });

    it('bills a cancelled flight at the window percent, on top of the percent typed in Preparation', async () => {
      const contract = {
        _id: new Types.ObjectId(),
        chargeTiers: {
          cancellationWindows: [
            { withinHours: 6, percent: 100 },
            { withinHours: 24, percent: 50 },
          ],
        },
      } as never;
      const cancelledFlight = (serialNo: string, intimation: string, typedPercent: number) =>
        ({
          customerCode: 'IX',
          customerName: 'Air India Express',
          billingPeriodStart: new Date('2026-09-01'),
          billingPeriodEnd: new Date('2026-09-30'),
          sourceType: 'scheduled_flight',
          sourceRef: { serialNo },
          operationalSnapshot: {
            categoryOfFlight: 'Dom',
            typeOfHandling: 'Scheduled',
            aircraftType: 'B737-800',
            isCancelled: true,
            staDate: '2026-09-10',
            staTime: '18:00',
            cancellationIntimationTime: intimation,
          },
          cancellationBilling: { enabled: true, bhsChargeablePercent: typedPercent },
          rateMatch: { serviceCode: 'BHS', unitPrice: 10000 },
        }) as never;
      const amount = async (intimation: string, typedPercent: number) =>
        (
          await service.composeFromPreparation(
            {} as never,
            [cancelledFlight('1', intimation, typedPercent)],
            new Date('2026-09-30'),
            'INR',
            contract,
          )
        ).subtotalExclTax;

      // Told 8 hours before schedule: the 24-hour window, 50%.
      expect(await amount('2026-09-10T10:00:00', 100)).toBe(5000);
      // Told 4 hours before: the 6-hour window, 100%.
      expect(await amount('2026-09-10T14:00:00', 100)).toBe(10000);
      // 50 typed against the 50% window bills a quarter.
      expect(await amount('2026-09-10T10:00:00', 50)).toBe(2500);
    });

    it('bills the same flights at the flat price when the contract has no steps', async () => {
      const composed = await service.composeFromPreparation(
        {} as never,
        [flight('1', '00:30'), flight('2', '03:00'), flight('3', '05:00')],
        new Date('2026-09-30'),
        'INR',
        { _id: new Types.ObjectId(), concessionRates: { dom: 15 } } as never,
      );
      expect(composed.subtotalExclTax).toBe(30000);
    });
  });
});
