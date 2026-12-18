import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  BillingPreparationRecordDocument,
  BillingPriceCardAirline,
  BillingPriceCardAirlineDocument,
} from '../schemas/billing.schemas';
import {
  StationScope,
  type StationScopeContext,
} from '../common/station-scope';
import {
  FhrCollectionRead,
  type FhrCollectionReadDocument,
} from '../schemas/operational.schemas';
import { TaxEngineService } from './tax-engine.service';
import { CurrencyEngineService } from './currency-engine.service';
import {
  ferryKindFromFhrDocument,
  inferConcessionScenarioFromLine,
  actualGroundMinutes,
  resolveLineAdditionalChargePercent,
  divertedUnitPricePercent,
  resolveLineConcessionPercent,
  resolveLineFeeConcessionPercent,
  resolveLineFlightScenario,
  shouldApplyConcessionToBhsUnitPrice,
  type ContractConcessionRatesShape,
  type ContractConditionalChargesShape,
} from '../utils/invoice-concession.util';
import type { FlightScenario } from '../utils/flight-scenario.util';
import type { ContractChargeTiers } from '../utils/charge-tiers.util';
import {
  aeraCeilingCheck,
  aeraFlightClassFor,
  resolveAeraCeiling,
} from '../utils/aera-ceiling.util';
import { BillingAeraTariffService } from '../services/billing-aera-tariff.service';
import { conditionalRoeForInvoiceCategory } from '../utils/billing-currency.util';
import { EBC_COMMISSION_RULES } from '../utils/ebc-commission.util';
import { isAdsFamilySourceType } from '../shared/ads-adhoc-tariff';
import {
  aircraftKeysMatch,
  ataAtdFromFhrMain,
  calendarDayKey,
  incrementalSecondFlightIds,
} from '../utils/incremental-flight-price.util';
import { extractPreparationFlightYmd } from '../utils/contract-fortnight-billing.util';
import { enumerateYmdRange, isCancelledFlight, ymdToDdMmYyyy } from '../utils/billing-date.util';
import { resolveBillingCustomerCode } from '../utils/billing-customer-code.util';
import { resolveAircraftBodyLabel } from '../utils/scheduled-flight-display.util';
import {
  ADS_WCHR_S_PARTICULAR,
  adsWheelchairChargedParticular,
  adsWheelchairSubtype,
  contractBillsBmeEquipment,
  cumulativeMonthlyFreeUnits,
  isBmeAdsEquipmentLabel,
  isWchrSCombinedAdsService,
  isWheelchairAdsServiceCode,
  wheelchairWritingGroup,
  resolveAdsPricingFromContractRule,
  type AdsEquipmentInclusionContract,
  type AdsEquipmentInclusionRule,
  type AdsWheelchairSubtype,
  type AirlineFlightCensus,
} from '../shared/ads-equipment-inclusion.util';
import { preparationInvoiceCategory } from '../common/billing-invoice-period.util';
import {
  isAdditionalBhsFlight,
} from '../utils/bhs-package-price.util';
import { toBillingTrackableFullName } from 'src/common/billing-trackable-equipment-name';
import {
  capTurnaroundCrewCoachUsedUnits,
  computeAdsUsedUnits,
  isCrewCoachEquipmentLabel,
  isTurnaroundFlightContext,
  adsManpowerHeadcountFromRemarks,
  isAdsManpowerLabel,
  parseAdsRemarksQuantity,
  toWholeAdsUnits,
} from '../shared/fhr-equipment-to-ads-row';
import {
  adsTimeBasedUnits,
  isAdsHourlyUom,
  isAdsTimeBasedUom,
} from '../shared/rate-card-billing-scope';
import {
  adsFlightContextFromFhr,
  adsRulesNeedFlightContext,
  adsStandbyChargePercent,
  isAdsStandbyRemark,
  isPerTurnaroundEquipmentUom,
  parseAdsRuleConditions,
  pushbackNotChargeable,
  type AdsFlightContext,
} from '../shared/ads-rule-conditions';
import {
  categoriesOfFlightFromSnapshots,
  pickCategoryOfFlight,
} from '../utils/invoice-flight-category.util';
import {
  bhsVolumeFlightId,
  resolveBhsVolumePrices,
  splitComprehensiveUnitPrice,
  type BhsVolumePriceHit,
  type BhsVolumeSchedule,
  type SplitComprehensivePrice,
} from '../utils/bhs-volume-schedule.util';
import {
  resolveConditionalRateHits,
  type ConditionalRateHit,
} from '../utils/price-card-conditional-rates.util';

export interface ComposedInvoiceLine {
  lineNo: number;
  lineType: string;
  serviceCode: string;
  description: string;
  quantity: number;
  uom: string;
  unitPrice: number;
  lineDiscountPercent?: number;
  lineAmountExclTax: number;
  gstPercent: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  lineAmountInclTax: number;
  sourceType?: string;
  sourceRef?: Record<string, unknown>;
  preparationRecordIds?: Types.ObjectId[];
  /** @deprecated Prefer preparationRecordIds — kept for older callers. */
  preparationRecordId?: Types.ObjectId;
}

export interface ComposedInvoice {
  customerCode: string;
  customerName: string;
  currencyCode: 'INR' | 'USD';
  currencyFactor: number;
  billingPeriodStart: Date;
  billingPeriodEnd: Date;
  contractId?: Types.ObjectId;
  /** BHS | ADS | RAF — separate draft / PDF paths */
  invoiceCategory?: string;
  lines: ComposedInvoiceLine[];
  subtotalExclTax: number;
  taxTotal: number;
  totalInclTax: number;
  preparationRecordIds: Types.ObjectId[];
}

type AggregateBucket = {
  serviceCode: string;
  unitPrice: number;
  effectiveUnitPrice: number;
  chargePercent: number;
  additionalChargePercent: number;
  feeConcessionPercent: number;
  concessionAppliedToUnitPrice: boolean;
  cancellationChargeablePercent: number | null;
  aircraftType: string;
  uom: string;
  sourceType: string;
  records: BillingPreparationRecordDocument[];
  volumeHit?: BhsVolumePriceHit;
  /** Set when the rate card's conditional bands own both the price and the line. */
  conditionalBand?: ConditionalRateHit;
  /** Contract adds a percent past 75 minutes, so the line says within or beyond. */
  labelGroundWindow?: boolean;
  splitPrice?: SplitComprehensivePrice;
  /** +% applied because actual ground time is beyond 75 minutes. */
  groundSurchargeApplied?: boolean;
  /** Particular stem from FHR type of flight, e.g. "Charges for Originate handling". */
  handlingPhrase: string;
  /** Price-card and yearly-clause figures copied from preparation. */
  rateOrigin?: Record<string, unknown>;
  /** Second flight on the same aircraft/day billed at the card incremental price. */
  incrementalPriceApplied?: boolean;
  /** Explicit scenario (diverted / returnToRamp / technical / standby / normal). */
  flightScenario: FlightScenario;
  /** AERA ceiling for these flights (lowest across the bucket), when the station has an order. */
  aeraCeiling?: number | null;
  aeraFinancialYear?: string;
  aeraOrderNumber?: string;
  /** True when the billed per-flight price is above the AERA ceiling. */
  aeraExceeds?: boolean;
};

/** Minimal order shape the engine needs for the ceiling check. */
export type AeraOrderLike = Parameters<typeof resolveAeraCeiling>[0];

export type InvoiceChargeContractLike = {
  royaltyAtGross?: number | null;
  concessionRates?: ContractConcessionRatesShape | null;
  /** Airline's own concessionRates win over the station Royalty Master. */
  concessionRatesOverrideStation?: boolean | null;
  conditionalCharges?: ContractConditionalChargesShape | null;
  /** Stepped delay, cancellation windows and change-of-load percents. */
  chargeTiers?: ContractChargeTiers | null;
  cancellationWithinHours?: number | null;
  /** Agreement ROE used instead of the billing-month rate for the named services. */
  conditionalExchangeRates?: Array<{
    rate?: number | null;
    categories?: Array<string | null | undefined> | null;
  }> | null;
  /** ADS compose re-checks these so stale prep cannot bill non-contract equipment. */
  adsBillingEnabled?: boolean;
  /** Off unless the contract clauses toggle is on. BME equipment is then omitted. */
  billBmeEquipment?: boolean;
  /** Equipment not named in the ADS rules is charged at the station adhoc tariff. */
  chargeUnlistedAdsAtTariff?: boolean;
  stationFlightConcession?: {
    dom?: number;
    int?: number;
    ga?: number;
    gaDom?: number;
    gaInt?: number;
  } | null;
  adsEquipmentRules?: AdsEquipmentInclusionRule[];
  aircraftTypes?: string[];
  /** Comprehensive volume bands. INR invoices only; replaces the saved BHS rate. */
  bhsVolumeSchedules?: BhsVolumeSchedule[] | null;
  /** Fixed charge per scheduled flight, from the airline contract. */
  ceilingRatePerFlightINR?: number | null;
  ceilingRatePerFlightUSD?: number | null;
} | null;

export type BhsVolumeComposeOptions = {
  /** Whole-month scheduled flights used to rank volume bands. Defaults to `records`. */
  volumePopulation?: BillingPreparationRecordDocument[];
  /** Fortnight part USD→INR rate. Used for INR and USD invoices. */
  currencyFactorOverride?: number;
};

@Injectable()
export class InvoiceEngineService {
  constructor(
    private readonly taxEngine: TaxEngineService,
    private readonly currencyEngine: CurrencyEngineService,
    @InjectModel(FhrCollectionRead.name)
    private readonly fhrModel: Model<FhrCollectionReadDocument>,
    @InjectModel(BillingPriceCardAirline.name)
    private readonly priceCardAirlineModel: Model<BillingPriceCardAirlineDocument>,
    @Optional() private readonly aeraTariff?: BillingAeraTariffService,
  ) {}

  /** Active AERA order for the station on the invoice date; null when none or on lookup failure. */
  private async aeraOrderFor(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
    documentDate: Date,
  ): Promise<AeraOrderLike | null> {
    if (!this.aeraTariff) return null;
    const station = String(ctx.stationCode ?? records[0]?.stationCode ?? '').trim();
    if (!station) return null;
    try {
      return await this.aeraTariff.activeOrderFor(station, documentDate);
    } catch {
      return null;
    }
  }

  async composeFromPreparation(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
    documentDate: Date,
    currencyCode: 'INR' | 'USD' = 'INR',
    contract?: InvoiceChargeContractLike,
    options?: BhsVolumeComposeOptions,
  ): Promise<ComposedInvoice> {
    if (records.length === 0) {
      throw new Error('No preparation records to compose');
    }

    const customerCode = records[0].customerCode;
    const customerName = records[0].customerName ?? customerCode;
    const periodStart = records[0].billingPeriodStart;
    const periodEnd = records[0].billingPeriodEnd;
    const currencyFactor = await this.resolveInvoiceCurrencyFactor(
      ctx,
      records,
      currencyCode,
      documentDate,
      periodStart,
      options?.currencyFactorOverride,
      contract,
      preparationInvoiceCategory(records[0]?.sourceType),
    );

    const adsRecords = records.filter((r) => isAdsFamilySourceType(r.sourceType));
    const customRecords = records.filter(
      (r) => String(r.sourceType ?? '').trim().toLowerCase() === 'custom',
    );
    const rafRecords = records.filter(
      (r) => String(r.sourceType ?? '').trim().toLowerCase() === 'raf',
    );
    const ebcRecords = records.filter(
      (r) => String(r.sourceType ?? '').trim().toLowerCase() === 'ebc',
    );
    const otherRecords = records.filter(
      (r) =>
        !isAdsFamilySourceType(r.sourceType) &&
        String(r.sourceType ?? '').trim().toLowerCase() !== 'custom' &&
        String(r.sourceType ?? '').trim().toLowerCase() !== 'raf' &&
        String(r.sourceType ?? '').trim().toLowerCase() !== 'ebc',
    );

    // Prefer pure ADS compose when the draft group is ADS-only (group key separates categories).
    const lines: ComposedInvoiceLine[] = [];
    let lineNo = 0;

    if (
      ebcRecords.length > 0 &&
      adsRecords.length === 0 &&
      otherRecords.length === 0 &&
      customRecords.length === 0 &&
      rafRecords.length === 0
    ) {
      const ebcLines = await this.composeEbcLines(ctx, ebcRecords, documentDate);
      for (const line of ebcLines) {
        lineNo += 1;
        lines.push({ ...line, lineNo });
      }
    } else if (customRecords.length > 0 && adsRecords.length === 0 && otherRecords.length === 0 && rafRecords.length === 0 && ebcRecords.length === 0) {
      const customLines = await this.composeCustomLines(
        ctx,
        customRecords,
        documentDate,
        contract,
      );
      for (const line of customLines) {
        lineNo += 1;
        lines.push({ ...line, lineNo });
      }
    } else if (
      adsRecords.length > 0 &&
      otherRecords.length === 0 &&
      customRecords.length === 0 &&
      rafRecords.length === 0 &&
      ebcRecords.length === 0
    ) {
      const adsLines = await this.composeAdsLines(
        ctx,
        adsRecords,
        documentDate,
        contract,
        currencyCode,
      );
      for (const line of adsLines) {
        lineNo += 1;
        lines.push({ ...line, lineNo });
      }
    } else if (
      rafRecords.length > 0 &&
      adsRecords.length === 0 &&
      otherRecords.length === 0 &&
      customRecords.length === 0 &&
      ebcRecords.length === 0
    ) {
      const rafLines = await this.composeRafLines(ctx, rafRecords, documentDate, contract);
      for (const line of rafLines) {
        lineNo += 1;
        lines.push({ ...line, lineNo });
      }
    } else {
      if (rafRecords.length > 0) {
        const rafLines = await this.composeRafLines(ctx, rafRecords, documentDate, contract);
        for (const line of rafLines) {
          lineNo += 1;
          lines.push({ ...line, lineNo });
        }
      }
      if (ebcRecords.length > 0) {
        const ebcLines = await this.composeEbcLines(ctx, ebcRecords, documentDate);
        for (const line of ebcLines) {
          lineNo += 1;
          lines.push({ ...line, lineNo });
        }
      }
      const volumeSchedules =
        currencyCode === 'INR' && Array.isArray(contract?.bhsVolumeSchedules)
          ? contract.bhsVolumeSchedules.filter((row) => row?.chargeKind === 'comprehensive')
          : [];
      const volumePopulation =
        options?.volumePopulation && options.volumePopulation.length > 0
          ? options.volumePopulation
          : otherRecords;
      await this.stampFhrMovement(ctx, uniquePreparationRecords([
        ...otherRecords,
        ...volumePopulation,
      ]));
      await this.stampFerryKindFromFhr(ctx, otherRecords);
      const incrementalPriceById = await this.incrementalPricesFromFhr(
        ctx,
        otherRecords,
      );
      const aeraOrder = await this.aeraOrderFor(ctx, otherRecords, documentDate);
      const buckets = aggregateBuckets(
        otherRecords.length > 0 ? otherRecords : [],
        contract,
        volumeSchedules.length > 0
          ? {
              schedules: volumeSchedules,
              population: volumePopulation,
            }
          : undefined,
        incrementalPriceById,
        aeraOrder,
      );
      for (const bucket of buckets) {
        lineNo += 1;
        const quantity = bucket.records.length;
        const lineAmountExclTax = round2(bucket.effectiveUnitPrice * quantity);

        const tax = await this.taxEngine.calculateLine(ctx, {
          lineAmountExclTax,
          serviceCode: bucket.serviceCode,
          documentDate,
        });

        const preparationRecordIds = bucket.records.map((r) => r._id as Types.ObjectId);
        const sourceRefs = bucket.records.map((r) => r.sourceRef as Record<string, unknown>);
        // Flight category (Dom/Int) only lives on the snapshot — carry it onto the
        // aggregated line so the invoice PDF can print it without re-reading prep.
        const categoriesOfFlight = categoriesOfFlightFromSnapshots(
          bucket.records.map(
            (r) => r.operationalSnapshot as Record<string, unknown> | undefined,
          ),
        );

        lines.push({
          lineNo,
          lineType: 'service',
          serviceCode: bucket.serviceCode,
          description: buildAggregatedDescription(bucket),
          quantity,
          uom: bucket.uom,
          unitPrice: bucket.effectiveUnitPrice,
          lineDiscountPercent: 0,
          lineAmountExclTax,
          ...tax,
          sourceType: bucket.sourceType,
          sourceRef: {
            aircraftType: bucket.aircraftType || undefined,
            flightCount: quantity,
            categoryOfFlight: categoriesOfFlight[0],
            categoriesOfFlight: categoriesOfFlight.length > 0 ? categoriesOfFlight : undefined,
            usedQuantity: quantity,
            flights: bucket.records.map(flightLabel).filter(Boolean),
            preparationRecordIds,
            sourceRefs,
            bhsPackageRate: bucket.unitPrice,
            ...(bucket.volumeHit
              ? {
                  bhsVolumeOverride: true,
                  bhsVolumeScope: bucket.volumeHit.flightScope,
                  bhsVolumeFromCount: bucket.volumeHit.fromCount,
                  bhsVolumeToCount: bucket.volumeHit.toCount,
                  savedComprehensiveRate: bucket.volumeHit.savedUnitPrice || undefined,
                }
              : {}),
            ...(bucket.splitPrice
              ? {
                  splitTurnaround: bucket.splitPrice.kind,
                  splitBaseScope: bucket.splitPrice.baseScope,
                  splitBaseRate: bucket.splitPrice.baseUnitPrice,
                  splitAdditionalPercent: bucket.splitPrice.additionalPercent,
                }
              : {}),
            concessionPercent: bucket.chargePercent,
            additionalChargePercent: bucket.additionalChargePercent || undefined,
            concessionFeePercent: bucket.feeConcessionPercent || undefined,
            concessionAppliedToUnitPrice: bucket.concessionAppliedToUnitPrice || undefined,
            flightScenario: bucket.flightScenario,
            ...(bucket.aeraCeiling != null
              ? {
                  aeraCeiling: bucket.aeraCeiling,
                  aeraFinancialYear: bucket.aeraFinancialYear,
                  aeraOrderNumber: bucket.aeraOrderNumber,
                  exceedsAeraCeiling: bucket.aeraExceeds === true,
                }
              : {}),
            chargeAmountPerFlight: bucket.unitPrice,
            ...(bucket.rateOrigin ? { rateOrigin: bucket.rateOrigin } : {}),
            ...(bucket.incrementalPriceApplied ? { incrementalPriceApplied: true } : {}),
            ...(bucket.groundSurchargeApplied ? { groundSurchargeApplied: true } : {}),
            cancellationChargeablePercent:
              bucket.cancellationChargeablePercent == null
                ? undefined
                : bucket.cancellationChargeablePercent,
          },
          preparationRecordIds,
          preparationRecordId: preparationRecordIds[0],
        });
      }

      // Ceiling is not a particular. Concession totals add it from the contract rate
      // once per scheduled flight on these lines.

      // If a mixed batch somehow arrives, append ADS lines after BHS (should be rare).
      if (adsRecords.length > 0) {
        const adsLines = await this.composeAdsLines(
          ctx,
          adsRecords,
          documentDate,
          contract,
          currencyCode,
        );
        for (const line of adsLines) {
          lineNo += 1;
          lines.push({ ...line, lineNo });
        }
      }
      if (customRecords.length > 0) {
        const customLines = await this.composeCustomLines(
          ctx,
          customRecords,
          documentDate,
          contract,
        );
        for (const line of customLines) {
          lineNo += 1;
          lines.push({ ...line, lineNo });
        }
      }
    }

    if (lines.length === 0) {
      throw new BadRequestException(
        'No billable invoice lines could be built from the selected preparation records.',
      );
    }

    const subtotalExclTax = round2(lines.reduce((s, l) => s + l.lineAmountExclTax, 0));
    const taxTotal = round2(
      lines.reduce((s, l) => s + l.cgstAmount + l.sgstAmount + l.igstAmount, 0),
    );
    const totalInclTax = round2(subtotalExclTax + taxTotal);

    const contractMatch = records[0].contractMatch as { contractId?: string } | undefined;
    const resolvedContractId =
      (contract && typeof contract === 'object' && '_id' in contract
        ? (contract as { _id?: Types.ObjectId | string })._id
        : undefined) ?? contractMatch?.contractId;

    return {
      customerCode,
      customerName,
      currencyCode,
      currencyFactor,
      billingPeriodStart: periodStart,
      billingPeriodEnd: periodEnd,
      contractId: resolvedContractId ? new Types.ObjectId(String(resolvedContractId)) : undefined,
      invoiceCategory: preparationInvoiceCategory(records[0]?.sourceType),
      lines,
      subtotalExclTax,
      taxTotal,
      totalInclTax,
      preparationRecordIds: records.map((r) => r._id as Types.ObjectId),
    };
  }

  /**
   * RAF cleaning services: invoice service type = RAF; particulars = Deep / Night Halt /
   * Exterior Cleaning labels from ramp assistance forms; unit price from rate match.
   */
  private async composeRafLines(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
    documentDate: Date,
    contract?: InvoiceChargeContractLike,
  ): Promise<Omit<ComposedInvoiceLine, 'lineNo'>[]> {
    type RafBucket = {
      particular: string;
      aircraftType: string;
      unitPrice: number;
      uom: string;
      feeConcessionPercent: number;
      records: BillingPreparationRecordDocument[];
    };

    const map = new Map<string, RafBucket>();

    for (const rec of records) {
      const rateMatch = (rec.rateMatch ?? {}) as Record<string, unknown>;
      const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
      const particular = String(
        rateMatch.particular ??
          snap.particular ??
          snap.rafCleaningLabel ??
          snap.adsParticular ??
          rateMatch.serviceCode ??
          '',
      ).trim();
      if (!particular) continue;

      const unitPrice = Number(rateMatch.unitPrice ?? 0);
      // Keep unpriced particulars on the draft so the user can set custom / adhoc
      // rates before PDF. Previously these rows were dropped and never billed.

      const aircraftType = String(
        rateMatch.aircraftType ??
          snap.aircraftType ??
          snap.TypeCraft ??
          snap.ACType ??
          snap.aircraft ??
          '',
      ).trim();
      const uom =
        String(rateMatch.uom ?? snap.adsUom ?? 'Per Service').trim() || 'Per Service';
      const sourceRef = {
        operationalSnapshot: snap,
        sourceType: rec.sourceType,
        categoryOfFlight: pickCategoryOfFlight(snap) || undefined,
      } satisfies Record<string, unknown>;
      const feeConcessionPercent = resolveLineFeeConcessionPercent(
        { sourceRef },
        contractFromPreparationRecord(rec, contract),
      );

      const key = `${particular.toLowerCase()}|${aircraftType.toLowerCase()}|${unitPrice}|${uom}|${feeConcessionPercent}`;
      const bucket =
        map.get(key) ??
        ({
          particular,
          aircraftType,
          unitPrice,
          uom,
          feeConcessionPercent,
          records: [],
        } satisfies RafBucket);
      bucket.records.push(rec);
      map.set(key, bucket);
    }

    const out: Omit<ComposedInvoiceLine, 'lineNo'>[] = [];
    for (const bucket of map.values()) {
      // Hourly / personnel UOMs bill summed usedUnits; turnaround/service rows bill 1 each.
      const quantity = round2(
        bucket.records.reduce((sum, rec) => sum + rafBillableUnits(rec, bucket.uom), 0),
      );
      if (!(quantity > 0)) continue;
      const lineAmountExclTax = round2(bucket.unitPrice * quantity);
      const tax = await this.taxEngine.calculateLine(ctx, {
        lineAmountExclTax,
        serviceCode: 'RAF',
        documentDate,
      });
      const preparationRecordIds = bucket.records.map((r) => r._id as Types.ObjectId);
      const categoriesOfFlight = categoriesOfFlightFromSnapshots(
        bucket.records.map(
          (r) => r.operationalSnapshot as Record<string, unknown> | undefined,
        ),
      );

      out.push({
        lineType: 'service',
        serviceCode: 'RAF',
        description: bucket.particular,
        quantity,
        uom: bucket.uom,
        unitPrice: bucket.unitPrice,
        lineDiscountPercent: 0,
        lineAmountExclTax,
        ...tax,
        sourceType: 'raf',
        sourceRef: {
          particular: bucket.particular,
          aircraftType: bucket.aircraftType || undefined,
          usedQuantity: quantity,
          chargedQuantity: quantity,
          flights: bucket.records.map(flightLabel).filter(Boolean),
          preparationRecordIds,
          sourceRefs: bucket.records.map((r) => r.sourceRef as Record<string, unknown>),
          invoiceCategory: 'RAF',
          categoryOfFlight: categoriesOfFlight[0],
          categoriesOfFlight: categoriesOfFlight.length > 0 ? categoriesOfFlight : undefined,
          concessionFeePercent: bucket.feeConcessionPercent || undefined,
          pricingBasis: bucket.unitPrice > 0 ? 'adhoc' : 'pending',
        },
        preparationRecordIds,
        preparationRecordId: preparationRecordIds[0],
      });
    }

    return out;
  }

  /**
   * One EBC line: the airline is charged a percent of the amount collected.
   * QP and VJ are 7% of every receipt. UL is 5% of cash receipts only.
   */
  private async composeEbcLines(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
    documentDate: Date,
  ): Promise<Omit<ComposedInvoiceLine, 'lineNo'>[]> {
    const groups = new Map<
      string,
      {
        percent: number;
        cashOnly: boolean;
        mode: string;
        collected: number;
        commission: number;
        records: BillingPreparationRecordDocument[];
      }
    >();
    for (const rec of records) {
      const rateMatch = (rec.rateMatch ?? {}) as { unitPrice?: number };
      const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
      const commission = Number(rateMatch.unitPrice ?? 0);
      if (!(commission > 0)) continue;
      const customer = String(rec.customerCode ?? snap.customerCode ?? '').trim().toUpperCase();
      const rule = EBC_COMMISSION_RULES[customer];
      const storedPercent = Number(snap.commissionPercent ?? 0);
      const percent = storedPercent > 0 ? storedPercent : (rule?.percent ?? 0);
      const cashOnly =
        snap.cashOnlyCommission === true || (rule?.cashOnly === true && snap.cashOnlyCommission !== false);
      const storedMode = String(snap.commissionMode ?? '');
      const mode =
        storedMode === 'cash' || storedMode === 'card' || storedMode === 'upi' || storedMode === 'all'
          ? storedMode
          : cashOnly
            ? 'cash'
            : 'all';
      const key = `${percent}|${mode}`;
      const bucket = groups.get(key) ?? {
        percent,
        cashOnly: mode === 'cash',
        mode,
        collected: 0,
        commission: 0,
        records: [],
      };
      bucket.collected += Number(snap.collectedAmount ?? 0);
      bucket.commission += commission;
      bucket.records.push(rec);
      groups.set(key, bucket);
    }

    const out: Omit<ComposedInvoiceLine, 'lineNo'>[] = [];
    for (const bucket of groups.values()) {
      const lineAmountExclTax = round2(bucket.commission);
      if (!(lineAmountExclTax > 0)) continue;
      const collected = round2(bucket.collected);
      const scope =
        bucket.mode === 'cash' ? ' on cash' : bucket.mode === 'card' ? ' on card' : bucket.mode === 'upi' ? ' on UPI' : '';
      const tax = await this.taxEngine.calculateLine(ctx, {
        lineAmountExclTax,
        serviceCode: 'EBC',
        documentDate,
      });
      const preparationRecordIds = bucket.records.map((r) => r._id as Types.ObjectId);
      out.push({
        lineType: 'service',
        serviceCode: 'EBC',
        description: `Excess baggage collection commission @ ${bucket.percent}%${scope}`,
        quantity: 1,
        uom: 'Lump sum',
        unitPrice: lineAmountExclTax,
        lineDiscountPercent: 0,
        lineAmountExclTax,
        ...tax,
        sourceType: 'ebc',
        sourceRef: {
          particular: `EBC collection commission ${bucket.percent}%`,
          collectedAmount: collected,
          commissionPercent: bucket.percent,
          cashOnly: bucket.cashOnly,
          commissionMode: bucket.mode,
          usedQuantity: bucket.records.length,
          chargedQuantity: 1,
          flights: bucket.records.map(flightLabel).filter(Boolean),
          preparationRecordIds,
          sourceRefs: bucket.records.map((r) => r.sourceRef as Record<string, unknown>),
          invoiceCategory: 'EBC',
          pricingBasis: 'row',
        },
        preparationRecordIds,
        preparationRecordId: preparationRecordIds[0],
      });
    }
    return out;
  }

  /**
   * Custom billing: user-entered particulars / used / charged / rate per unit.
   * Rates are billed exactly as entered — no contract fee concession on unit price.
   */
  private async composeCustomLines(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
    documentDate: Date,
    _contract?: InvoiceChargeContractLike,
  ): Promise<Omit<ComposedInvoiceLine, 'lineNo'>[]> {
    const out: Omit<ComposedInvoiceLine, 'lineNo'>[] = [];

    for (const rec of records) {
      const rateMatch = (rec.rateMatch ?? {}) as Record<string, unknown>;
      const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
      const rawLines = Array.isArray(rateMatch.customLines)
        ? (rateMatch.customLines as Array<Record<string, unknown>>)
        : [];
      const lineDefs =
        rawLines.length > 0
          ? rawLines
          : [
              {
                particular: rateMatch.particular,
                used: rateMatch.usedUnits,
                charged: rateMatch.chargedUnits ?? rateMatch.usedUnits,
                aircraftType: rateMatch.aircraftType,
                unit: rateMatch.uom,
                ratePerUnit: rateMatch.unitPrice,
              },
            ];

      const feeConcessionPercent = (() => {
        const fromMatch = Number(rateMatch.customConcessionPercent ?? 0);
        if (Number.isFinite(fromMatch) && fromMatch > 0) {
          return Math.min(100, Math.max(0, fromMatch));
        }
        return 0;
      })();

      for (const raw of lineDefs) {
        const particular = String(raw.particular ?? '').trim();
        if (!particular) continue;
        const used = Number(raw.used ?? 0);
        const chargedRaw = Number(raw.charged ?? used);
        const charged = chargedRaw > 0 ? chargedRaw : used > 0 ? used : 0;
        const unitPrice = Number(raw.ratePerUnit ?? raw.unitPrice ?? 0);
        if (!(unitPrice > 0) || !(charged > 0)) continue;

        const aircraftType = String(
          raw.aircraftType ??
            rateMatch.aircraftType ??
            snap.aircraftType ??
            snap.ACType ??
            '',
        ).trim();
        const uom = String(raw.unit ?? raw.uom ?? 'Per Service').trim() || 'Per Service';
        // Rate/Unit stays exact; optional form concession % applies at invoice totals.
        const lineAmountExclTax = round2(unitPrice * charged);
        const tax = await this.taxEngine.calculateLine(ctx, {
          lineAmountExclTax,
          serviceCode: 'ADS',
          documentDate,
        });
        const preparationRecordIds = [rec._id as Types.ObjectId];

        out.push({
          lineType: 'service',
          serviceCode: 'ADS',
          description: particular,
          quantity: charged,
          uom,
          unitPrice,
          lineDiscountPercent: 0,
          lineAmountExclTax,
          ...tax,
          sourceType: 'custom',
          sourceRef: {
            particular,
            aircraftType: aircraftType || undefined,
            usedQuantity: used,
            chargedQuantity: charged,
            ratePerUnit: unitPrice,
            concessionFeePercent: feeConcessionPercent,
            flight: flightLabel(rec),
            preparationRecordIds,
            sourceRefs: [rec.sourceRef as Record<string, unknown>],
            pricingBasis: 'custom',
          },
          preparationRecordIds,
          preparationRecordId: preparationRecordIds[0],
        });
      }
    }

    return out;
  }

  private resolveCustomConversionRate(
    records: BillingPreparationRecordDocument[],
  ): number | undefined {
    for (const rec of records) {
      if (String(rec.sourceType ?? '').trim().toLowerCase() !== 'custom') continue;
      const rateMatch = (rec.rateMatch ?? {}) as Record<string, unknown>;
      const n = Number(rateMatch.customConversionRate ?? 0);
      if (Number.isFinite(n) && n > 0) return n;
    }
    return undefined;
  }

  private async resolveInvoiceCurrencyFactor(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
    currencyCode: 'INR' | 'USD',
    documentDate: Date,
    billingPeriodStart?: Date | null,
    currencyFactorOverride?: number,
    contract?: InvoiceChargeContractLike,
    invoiceCategory?: string | null,
  ): Promise<number> {
    const customRate = this.resolveCustomConversionRate(records);
    if (invoiceCategory === 'CUSTOM' && customRate != null && customRate > 0) return customRate;
    // The agreement rate replaces the billing-month rate for the selected service.
    const agreed = conditionalRoeForInvoiceCategory(contract, invoiceCategory);
    if (agreed != null) return agreed;
    const partRate = Number(currencyFactorOverride);
    if (Number.isFinite(partRate) && partRate > 0) return partRate;
    if (customRate != null && customRate > 0) return customRate;
    if (currencyCode === 'INR') return 1;
    return this.currencyEngine.resolveFactor(
      ctx,
      'USD',
      documentDate,
      billingPeriodStart,
    );
  }

  /**
   * ADS / equipment / manpower: per-flight free allowance, then sum for the period.
   * Per flight: Charged = max(0, Used − freeAllowance); invoice line sums charged.
   * Equipment marked cumulative monthly basis uses FOC × the airline’s flights
   * in the billing month, then charges only the excess of the month’s usage.
   */
  private async composeAdsLines(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
    documentDate: Date,
    contract?: InvoiceChargeContractLike,
    billingCurrency: 'INR' | 'USD' = 'INR',
  ): Promise<Omit<ComposedInvoiceLine, 'lineNo'>[]> {
    type AdsBucket = {
      particular: string;
      serviceCode: string;
      equipmentServiceCode: string;
      aircraftType: string;
      unitPrice: number;
      effectiveUnitPrice: number;
      uom: string;
      used: number;
      charged: number;
      freeAllowance: number;
      chargedWchr: boolean;
      chargedWchs: boolean;
      pricingBasis?: string;
      chargePercent: number;
      feeConcessionPercent: number;
      concessionAppliedToUnitPrice: boolean;
      cumulativeMonthly: boolean;
      cumulativeRule: CumulativeMonthlyRule | null;
      /** Contract standby percent when these units were on standby. */
      standbyPercent: number | null;
      /** Flight serial → charged units, for the annexure. */
      chargedByFlight: Record<string, number>;
      records: BillingPreparationRecordDocument[];
    };

    const standbyPercent = adsStandbyChargePercent(contract);
    const flightContexts = await this.adsFlightContexts(ctx, records, contract);
    const poolOnlyUses: MonthlyPoolUse[] = [];
    const map = new Map<string, AdsBucket>();
    const pricingCache = new Map<string, ReturnType<typeof resolveAdsPricingFromContractRule>>();
    type PendingAdsUse = {
      rec: BillingPreparationRecordDocument;
      particular: string;
      aircraftType: string;
      uom: string;
      used: number;
      effectiveFree: number;
      /** Units of this line covered by a shared WCHR/WCHS/WCHC free count. */
      sharedFree?: number;
      billedUnitPrice: number;
      equipmentServiceCode: string;
      pricingBasis: string;
      flightKey: string;
      equipmentKey: string;
      turnaroundCrew: boolean;
      feeConcessionPercent: number;
      wheelchairKind: AdsWheelchairSubtype | null;
      cumulativeMonthly: boolean;
      cumulativeRule: CumulativeMonthlyRule | null;
      standbyPercent: number | null;
      /** Contract says this equipment is free only at one kind of bay. */
      bayLimited: boolean;
      /** That bay condition matches the bay the flight used. */
      bayFree: boolean;
      /** Scheduled ground time that is free for this time-based equipment. */
      sgtFreeMinutes: number | null;
      usageMinutes: number;
      /** Equipment on a per-turnaround rate: one charge per flight. */
      oncePerFlight: boolean;
      /** Monthly free pool this use draws from. Empty when the rule has none. */
      poolKey: string;
      poolSize: number;
      poolFree: number;
      dateKey: string;
    };
    const pending: PendingAdsUse[] = [];
    // Same flight, same equipment, same clock times and remarks: one use.
    // A second preparation row with those fields copied is not a second engagement.
    const seenEngagements = new Set<string>();

    for (const rec of records) {
      const rateMatch = (rec.rateMatch ?? {}) as {
        serviceCode?: string;
        unitPrice?: number;
        usedUnits?: number;
        freeAllowance?: number;
        particular?: string;
        aircraftType?: string;
        uom?: string;
        pricingBasis?: string;
      };
      const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
      const particular = String(
        rateMatch.particular ??
          snap.adsParticular ??
          snap.equipment ??
          rateMatch.serviceCode ??
          'ADS Service',
      ).trim();
      const aircraftType = String(
        rateMatch.aircraftType ??
          snap.aircraftType ??
          snap.ACType ??
          snap.aircraft ??
          '',
      ).trim();
      const unitPrice = Number(rateMatch.unitPrice ?? 0);
      let uom = String(rateMatch.uom ?? snap.adsUom ?? 'Per Service').trim() || 'Per Service';
      const usedRaw = Number(
        rateMatch.usedUnits ?? snap.adsUsedUnits ?? snap.chargeableUnits ?? snap.qty ?? 1,
      );
      const freeRaw = Number(
        rateMatch.freeAllowance ?? snap.adsFreeAllowance ?? 0,
      );
      const pricingBasis = String(
        rateMatch.pricingBasis ?? snap.adsPricingBasis ?? '',
      ).trim();

      const freeAllowance = toWholeAdsUnits(
        Number.isFinite(freeRaw) && freeRaw > 0 ? freeRaw : 0,
      );

      // Re-check live contract first. Stale prep often has package_inclusive /
      // unitPrice 0 when aircraftTypes were polluted with services (HYD toilet
      // cart etc.) even though a priced ADS rule exists for the real airframe.
      const equipmentName = String(
        snap.equipment_name ??
          snap.equipmentName ??
          snap.equipmentCode ??
          snap.abbr ??
          '',
      );
      // BME equipment is billed only when the contract ADS clause is ticked.
      // A flight whose only GPU is "Ground Power Unit (BME)" is still BME.
      if (
        !contractBillsBmeEquipment(contract) &&
        isBmeAdsEquipmentLabel(particular, equipmentName, rateMatch.serviceCode, snap.equipment)
      ) {
        continue;
      }
      const aircraftBody = String(snap.aircraftBody ?? snap.AircraftBody ?? '');
      const flightCategory = String(
        snap.categoryOfFlight ?? snap.Cate_of_Flight ?? snap.flightCategory ?? '',
      );
      const serviceCode = String(rateMatch.serviceCode ?? '').trim();
      const pricingKey = [
        serviceCode,
        particular,
        equipmentName,
        aircraftType,
        aircraftBody,
        flightCategory,
        billingCurrency,
      ].join('\u001f');
      let liveAds = pricingCache.get(pricingKey);
      if (!liveAds) {
        liveAds = resolveAdsPricingFromContractRule(
          contract as AdsEquipmentInclusionContract,
          {
            serviceCode,
            particular,
            equipmentName,
            aircraftType,
            aircraftBody,
            flightCategory,
            billingCurrency,
          },
        );
        pricingCache.set(pricingKey, liveAds);
      }
      const contractRules = contract?.adsEquipmentRules ?? [];
      const contractDrivesAds = contractRules.length > 0;
      const conditions = parseAdsRuleConditions(liveAds.matched ? liveAds.remarks : '');
      // Rate kept for one-off requests. Routine use on the flight is not billed.
      if (conditions.onRequestOnly) continue;
      const flightKey = adsInvoiceFlightKey(rec, snap);
      const engagementKey = adsSameEngagementKey(flightKey, snap, equipmentName || particular);
      if (engagementKey) {
        if (seenEngagements.has(engagementKey)) continue;
        seenEngagements.add(engagementKey);
      }
      const dateKey = adsUseDateKey(rec, snap);
      // A name that lists R, S and C together shares one monthly pool.
      // A separate WCHC row does not draw from the WCHR/S pool.
      const chairWriting = wheelchairWritingGroup(liveAds.serviceCode);
      const poolKey =
        conditions.monthlyFreePool == null
          ? ''
          : chairWriting === 'combined'
            ? 'wheelchair'
            : chairWriting
              ? chairWriting
              : String(liveAds.serviceCode ?? particular).trim().toLowerCase();
      // A rule with no price still uses up the monthly free pool.
      let poolOnly = false;
      // Not on the contract, but the contract charges unlisted equipment at the
      // station tariff and preparation found a rate with exactly this name.
      const tariffPriced =
        !liveAds.matched &&
        contract?.chargeUnlistedAdsAtTariff === true &&
        pricingBasis === 'adhoc' &&
        unitPrice > 0;
      if (contractDrivesAds && tariffPriced) {
        // Billed below at the tariff price carried on the preparation row.
      } else if (contractDrivesAds) {
        if (!liveAds.matched || liveAds.excluded) continue;
        if (!(liveAds.unitPrice != null && liveAds.unitPrice > 0)) {
          if (!poolKey) continue;
          poolOnly = true;
        }
      } else if (contract && liveAds.matched && liveAds.excluded) {
        continue;
      }

      const pricedFromRateCard =
        pricingBasis === 'rate_card' && !(liveAds.unitPrice != null && liveAds.unitPrice > 0);
      if (liveAds.matched && liveAds.uom && !pricedFromRateCard) {
        uom = String(liveAds.uom).trim() || uom;
      }
      const remarksText = String(snap.remarks ?? snap.Remarks ?? '').trim();
      const hoursRaw = Number(snap.usageHours);
      // 00:00–00:00 used to be stored as 24 hours. That is one engagement, not 24.
      const emptyClock =
        remarksText === '00:00' || remarksText === '0:00' || remarksText === '00:00:00';
      const usageHours =
        emptyClock && hoursRaw === 24
          ? null
          : Number.isFinite(hoursRaw) && hoursRaw > 0
            ? hoursRaw
            : null;
      const qtyRaw = Number(
        snap.qty ?? (emptyClock ? usedRaw : snap.chargeableUnits ?? usedRaw),
      );
      const remarksQty =
        Number(snap.remarksQuantity) > 0
          ? Number(snap.remarksQuantity)
          : parseAdsRemarksQuantity(snap.remarks ?? snap.Remarks);
      const manpowerHeadcount = adsManpowerHeadcountFromRemarks(
        snap.remarks ?? snap.Remarks,
        particular,
        equipmentName,
        rateMatch.serviceCode,
      );
      const manpowerLine = isAdsManpowerLabel(
        particular,
        equipmentName,
        rateMatch.serviceCode,
      );
      const people =
        manpowerHeadcount ??
        (Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1);
      const hourlyPeople =
        manpowerLine && isAdsHourlyUom(uom)
          ? (() => {
              const minutes =
                usageHours != null && usageHours > 0 ? usageHours * 60 : null;
              const hours = adsTimeBasedUnits(uom, minutes);
              return hours != null && hours > 0 ? hours * people : people;
            })()
          : people;
      const usedFromContractUom = manpowerLine
        ? toWholeAdsUnits(hourlyPeople)
        : computeAdsUsedUnits({
            qty: Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : Number.isFinite(usedRaw) && usedRaw > 0 ? usedRaw : 1,
            usageHours,
            uom,
            remarksQuantity: remarksQty && Number.isFinite(remarksQty) ? remarksQty : null,
          });
      const used = manpowerLine
        ? usedFromContractUom
        : capTurnaroundCrewCoachUsedUnits(usedFromContractUom, snap, particular);

      // A pushback that was connected and then held did not move the aircraft.
      if (
        pushbackNotChargeable({
          labels: [particular, equipmentName, rateMatch.serviceCode, snap.equipment],
          equipmentRemarks: remarksText,
          flightRemarks: snap.flightRemarks,
        })
      ) {
        continue;
      }

      if (poolOnly) {
        if (used > 0) {
          poolOnlyUses.push({
            poolKey,
            poolSize: conditions.monthlyFreePool ?? 0,
            dateKey,
            flightKey,
            used,
            poolFree: 0,
          });
        }
        continue;
      }

      const livePriced =
        liveAds.matched &&
        !liveAds.excluded &&
        liveAds.unitPrice != null &&
        liveAds.unitPrice > 0;

      if (
        !livePriced &&
        (pricingBasis === 'ads_excluded' ||
          pricingBasis === 'not_on_contract' ||
          pricingBasis === 'package_inclusive' ||
          !(unitPrice > 0))
      ) {
        continue;
      }

      const cumulativeMonthly = Boolean(liveAds.cumulativeMonthlyBasis);
      const cumulativeRule: CumulativeMonthlyRule | null = cumulativeMonthly
        ? {
            serviceCode: String(liveAds.serviceCode ?? '').trim(),
            freePerFlight: liveAds.ruleFreePerFlight,
            freePerFlightNb: liveAds.ruleFreePerFlightNb,
            freePerFlightWb: liveAds.ruleFreePerFlightWb,
          }
        : null;
      // Standby equipment is billed at the contract standby percent of its rate.
      const rowStandbyPercent =
        standbyPercent != null &&
        !manpowerLine &&
        isAdsStandbyRemark(snap.remarks ?? snap.Remarks)
          ? standbyPercent
          : null;
      const effectiveFree = manpowerLine
        ? 0
        : cumulativeMonthly || rowStandbyPercent != null
          ? 0
          : liveAds.matched
            ? toWholeAdsUnits(
                Number.isFinite(liveAds.freePerFlight) && liveAds.freePerFlight > 0
                  ? liveAds.freePerFlight
                  : 0,
              )
            : freeAllowance;
      const listedUnitPrice =
        liveAds.matched && liveAds.unitPrice != null && liveAds.unitPrice > 0
          ? liveAds.unitPrice
          : unitPrice;
      // Rate/Unit stays the contract rate. The standby percent is applied to the amount only.
      const billedUnitPrice = listedUnitPrice;
      if (!(billedUnitPrice > 0) || !(used > 0)) continue;

      const combinedWheelchair = isWchrSCombinedAdsService(
        particular,
        equipmentName,
        liveAds.serviceCode,
        rateMatch.serviceCode,
      );
      const wheelchairKind = combinedWheelchair
        ? (adsWheelchairSubtype(equipmentName, particular, rateMatch.serviceCode) ?? 'BOTH')
        : null;
      const liveRuleName = String(liveAds.serviceCode ?? '').trim();
      const baseParticular = combinedWheelchair
        ? ADS_WCHR_S_PARTICULAR
        : liveAds.matched && liveRuleName
          ? liveRuleName
          : particular;
      const billedParticular =
        rowStandbyPercent != null
          ? `${baseParticular} [${rowStandbyPercent}% stand by charged]`
          : baseParticular;
      const equipmentServiceCode = combinedWheelchair
        ? ADS_WCHR_S_PARTICULAR
        : String(liveAds.serviceCode || rateMatch.serviceCode || particular).trim() || particular;
      const sourceRef = {
        ...(rec.sourceRef as Record<string, unknown>),
        operationalSnapshot: snap,
        sourceType: rec.sourceType,
        categoryOfFlight: pickCategoryOfFlight(snap) || undefined,
        diverted: snap.diverted ?? snap.isDiverted,
        returnToRamp: snap.returnToRamp ?? snap.isReturnToRamp,
        aircraftType: aircraftType || undefined,
      } satisfies Record<string, unknown>;
      const recordLevelContract = contractFromPreparationRecord(rec, contract);
      const feeConcessionPercent = resolveLineFeeConcessionPercent(
        { sourceRef },
        recordLevelContract,
      );
      const flightContext = flightContexts.get(flightKey);
      const sgtFreeMinutes =
        conditions.sgtFree && !manpowerLine && isAdsTimeBasedUom(uom)
          ? (flightContext?.sgtMinutes ?? null)
          : null;
      pending.push({
        rec,
        particular: billedParticular,
        aircraftType,
        uom,
        used,
        effectiveFree,
        billedUnitPrice,
        equipmentServiceCode,
        pricingBasis,
        flightKey: combinedWheelchair
          ? (adsWheelchairTurnaroundKey(rec, snap) ?? flightKey)
          : flightKey,
        equipmentKey: combinedWheelchair
          ? `wchr/s|${uom.toLowerCase()}`
          : `${equipmentServiceCode.toLowerCase()}|${uom.toLowerCase()}|${billedUnitPrice}|${
              isBmeAdsEquipmentLabel(particular, equipmentName) ? 'bme' : ''
            }${rowStandbyPercent != null ? '|standby' : ''}`,
        turnaroundCrew:
          isCrewCoachEquipmentLabel(particular) &&
          isTurnaroundFlightContext(snap, snap.flightNo ?? snap.flightNoEquipmentNo),
        feeConcessionPercent,
        wheelchairKind,
        cumulativeMonthly,
        cumulativeRule,
        standbyPercent: rowStandbyPercent,
        bayLimited: conditions.focBay != null,
        bayFree:
          conditions.focBay != null && flightContext?.bayType === conditions.focBay,
        sgtFreeMinutes,
        usageMinutes: usageHours != null ? usageHours * 60 : 0,
        oncePerFlight: !manpowerLine && isPerTurnaroundEquipmentUom(uom),
        poolKey,
        poolSize: conditions.monthlyFreePool ?? 0,
        poolFree: 0,
        dateKey,
      });
    }

    // Earliest flights of the month take the monthly free pool first.
    applyMonthlyFreePools([...pending, ...poolOnlyUses]);
    applySharedWheelchairAllowance(pending);

    // One free-of-charge allowance per flight per equipment. Extra units on that
    // flight (after the contract UOM) are chargeable at the rule's unit price.
    const flightUses = new Map<string, PendingAdsUse[]>();
    for (const row of pending) {
      const groupKey = `${row.flightKey}\u001f${row.equipmentKey}`;
      const list = flightUses.get(groupKey);
      if (list) list.push(row);
      else flightUses.set(groupKey, [row]);
    }

    for (const rows of flightUses.values()) {
      const head = rows[0];
      if (!head) continue;
      const usedSum = rows.reduce((sum, row) => sum + row.used, 0);
      if (usedSum <= 0) continue;
      const sharedWheelchair = rows.every((row) => row.sharedFree != null);
      let groupFree = sharedWheelchair
        ? rows.reduce((sum, row) => sum + (row.sharedFree ?? 0), 0)
        : head.poolKey
          ? rows.reduce((sum, row) => sum + row.poolFree, 0)
          : rows.reduce((max, row) => Math.max(max, row.effectiveFree), 0);
      let charged = toWholeAdsUnits(Math.max(0, usedSum - groupFree));
      const bayLimited = rows.every((row) => row.bayLimited);
      const bayMatched = rows.every((row) => row.bayFree);
      if (bayLimited && head.sgtFreeMinutes != null) {
        // Both conditions: the scheduled ground time is free only at that bay.
        // At the other bay the full use is charged, after the FOC count.
        if (bayMatched) {
          const minutes = rows.reduce((sum, row) => sum + row.usageMinutes, 0);
          const beyond = minutes - head.sgtFreeMinutes;
          charged = beyond > 0 ? toWholeAdsUnits(adsTimeBasedUnits(head.uom, beyond) ?? 0) : 0;
          groupFree = Math.max(0, usedSum - charged);
        }
      } else if (bayMatched) {
        // Contract makes this equipment free at the bay the flight used.
        charged = 0;
        groupFree = usedSum;
      } else if (head.sgtFreeMinutes != null) {
        // Free for the scheduled ground time; only the time beyond it is billed.
        const minutes = rows.reduce((sum, row) => sum + row.usageMinutes, 0);
        const beyond = minutes - head.sgtFreeMinutes;
        charged = beyond > 0 ? toWholeAdsUnits(adsTimeBasedUnits(head.uom, beyond) ?? 0) : 0;
        groupFree = Math.max(0, usedSum - charged);
      }
      if (rows.some((row) => row.turnaroundCrew || row.oncePerFlight)) {
        charged = Math.min(charged, 1);
      }
      let chargedWchr = false;
      let chargedWchs = false;
      if (charged > 0 && rows.some((row) => row.wheelchairKind)) {
        const sawWchr = rows.some(
          (row) => row.used > 0 && (row.wheelchairKind === 'WCHR' || row.wheelchairKind === 'BOTH'),
        );
        const sawWchs = rows.some(
          (row) => row.used > 0 && (row.wheelchairKind === 'WCHS' || row.wheelchairKind === 'BOTH'),
        );
        chargedWchr = sawWchr;
        chargedWchs = sawWchs;
      }
      // A flight inside the free allowance still counts as used services.
      // Only the chargeable excess is billed. The line is omitted later when
      // every flight for this equipment stays inside the allowance.

      const chargePercent = 0;
      const concessionAppliedToUnitPrice = false;
      const effectiveUnitPrice = round2(head.billedUnitPrice);
      const gseNames = [
        ...new Set(rows.map((row) => gseEquipmentName(row)).filter(Boolean)),
      ];
      const standbySuffix = head.particular.match(/ \[\d+% stand by charged\]$/)?.[0] ?? '';
      // Wheelchairs keep their combined line. Every other particular is the
      // flight equipment name, expanded from a short code (GPU(BME), GPU-140KV)
      // to the full billing name. This applies to every airline.
      const lineParticular =
        !rows.some((row) => row.wheelchairKind) && gseNames.length === 1
          ? `${gseNames[0]}${standbySuffix}`
          : invoiceEquipmentDisplayName(head.particular);
      const wheelCooling = /wheel\s*br(?:ake|eak)\s*cooling/i.test(lineParticular);
      const key = `${lineParticular.toLowerCase()}|${wheelCooling ? '' : head.aircraftType.toLowerCase()}|${head.billedUnitPrice}|${head.uom}|${chargePercent}|${head.feeConcessionPercent}|${concessionAppliedToUnitPrice ? 'unit' : 'header'}`;
      const bucket =
        map.get(key) ??
        ({
          particular: lineParticular,
          serviceCode: 'ADS',
          equipmentServiceCode: head.equipmentServiceCode,
          aircraftType: head.aircraftType,
          unitPrice: head.billedUnitPrice,
          effectiveUnitPrice,
          uom: head.uom,
          used: 0,
          charged: 0,
          freeAllowance: 0,
          chargedWchr: false,
          chargedWchs: false,
          pricingBasis: head.pricingBasis,
          chargePercent,
          feeConcessionPercent: head.feeConcessionPercent,
          concessionAppliedToUnitPrice,
          cumulativeMonthly: Boolean(head.cumulativeMonthly),
          cumulativeRule: head.cumulativeRule,
          standbyPercent: head.standbyPercent,
          chargedByFlight: {},
          records: [],
        } satisfies AdsBucket);

      bucket.used += usedSum;
      bucket.charged += charged;
      // A monthly pool reports the units it covered; a per-flight count reports the count.
      bucket.freeAllowance = head.poolKey
        ? bucket.freeAllowance + groupFree
        : Math.max(bucket.freeAllowance, head.bayFree || head.sgtFreeMinutes != null ? 0 : groupFree);
      const flightSerial = head.flightKey.startsWith('s:') ? head.flightKey.slice(2) : '';
      if (charged > 0) {
        bucket.chargedByFlight[flightSerial] =
          (bucket.chargedByFlight[flightSerial] ?? 0) + charged;
      }
      if (wheelCooling && head.aircraftType) {
        const types = new Set(
          [bucket.aircraftType, head.aircraftType]
            .flatMap((value) => String(value ?? '').split(','))
            .map((value) => value.trim())
            .filter(Boolean),
        );
        bucket.aircraftType = [...types].join(', ');
      }
      bucket.chargedWchr = bucket.chargedWchr || chargedWchr;
      bucket.chargedWchs = bucket.chargedWchs || chargedWchs;
      if (head.cumulativeMonthly) {
        bucket.cumulativeMonthly = true;
        bucket.cumulativeRule = head.cumulativeRule ?? bucket.cumulativeRule;
      }
      for (const row of rows) bucket.records.push(row.rec);
      if (!bucket.pricingBasis && head.pricingBasis) bucket.pricingBasis = head.pricingBasis;
      map.set(key, bucket);
    }

    if (pending.some((row) => row.cumulativeMonthly)) {
      const head = records[0];
      let census = await this.airlineFlightCensusForAds(
        ctx,
        String(head?.customerCode ?? ''),
        head?.billingPeriodStart,
        head?.billingPeriodEnd,
      );
      if (census.total <= 0) census = censusFromAdsFlights(pending);
      applyCumulativeMonthlyPools([...map.values()], census);
    }

    const lines: Omit<ComposedInvoiceLine, 'lineNo'>[] = [];
    for (const bucket of map.values()) {
      const used = toWholeAdsUnits(bucket.used);
      const freeAllowance = toWholeAdsUnits(bucket.freeAllowance);
      const charged = toWholeAdsUnits(bucket.charged);
      if (charged <= 0 || !(bucket.effectiveUnitPrice > 0)) continue;
      const chairParticular = adsWheelchairChargedParticular({
        wchr: bucket.chargedWchr,
        wchs: bucket.chargedWchs,
      });
      if (chairParticular) {
        bucket.particular = chairParticular;
        bucket.equipmentServiceCode = chairParticular;
      }

      const standbyFactor =
        bucket.standbyPercent != null && bucket.standbyPercent > 0 && bucket.standbyPercent < 100
          ? bucket.standbyPercent / 100
          : 1;
      const lineAmountExclTax = round2(bucket.effectiveUnitPrice * charged * standbyFactor);
      const tax = await this.taxEngine.calculateLine(ctx, {
        lineAmountExclTax,
        serviceCode: bucket.serviceCode,
        documentDate,
      });
      const preparationRecordIds = bucket.records.map((r) => r._id as Types.ObjectId);
      const categoriesOfFlight = categoriesOfFlightFromSnapshots(
        bucket.records.map((r) => r.operationalSnapshot as Record<string, unknown> | undefined),
      );

      lines.push({
        lineType: 'service',
        serviceCode: 'ADS',
        description: bucket.particular,
        quantity: charged,
        uom: bucket.uom,
        unitPrice: bucket.effectiveUnitPrice,
        lineDiscountPercent: 0,
        lineAmountExclTax,
        ...tax,
        sourceType: 'ads',
        sourceRef: {
          particular: bucket.particular,
          equipmentServiceCode: bucket.equipmentServiceCode,
          aircraftType: bucket.aircraftType || undefined,
          usedQuantity: used,
          chargedQuantity: charged,
          freeAllowance,
          pricingBasis: bucket.pricingBasis || undefined,
          preparationRecordIds,
          invoiceCategory: 'ADS',
          categoryOfFlight: categoriesOfFlight[0],
          categoriesOfFlight: categoriesOfFlight.length > 0 ? categoriesOfFlight : undefined,
          concessionPercent: bucket.chargePercent,
          concessionFeePercent: bucket.feeConcessionPercent || undefined,
          concessionAppliedToUnitPrice: bucket.concessionAppliedToUnitPrice || undefined,
          standbyChargePercent: bucket.standbyPercent ?? undefined,
          standbyListedRate: bucket.standbyPercent != null ? true : undefined,
          // The annexure prints these per-flight counts. Left out when a pooled
          // monthly count or a flight with no serial makes them unknown.
          chargedByFlight:
            bucket.cumulativeMonthly || '' in bucket.chargedByFlight
              ? undefined
              : bucket.chargedByFlight,
          ...rateOriginFromRecord(bucket.records[0]),
        },
        preparationRecordIds,
        preparationRecordId: preparationRecordIds[0],
      });
    }

    return lines;
  }

  /**
   * Bay and scheduled ground time of each flight, read from the flight report.
   * Only fetched when a contract rule depends on them.
   */
  private async adsFlightContexts(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
    contract: InvoiceChargeContractLike | undefined,
  ): Promise<Map<string, AdsFlightContext>> {
    const out = new Map<string, AdsFlightContext>();
    const stationCode = String(ctx?.stationCode ?? '').trim();
    if (!stationCode || !adsRulesNeedFlightContext(contract?.adsEquipmentRules)) return out;
    const serials = new Set<number>();
    for (const rec of records) {
      const key = adsInvoiceFlightKey(rec, (rec.operationalSnapshot ?? {}) as Record<string, unknown>);
      const serial = key.startsWith('s:') ? Number(key.slice(2)) : NaN;
      if (Number.isFinite(serial) && serial > 0) serials.add(serial);
    }
    if (serials.size === 0) return out;
    // A failed read is not swallowed: billing these flights without their bay
    // and ground time would charge equipment the contract makes free.
    const docs = await this.fhrModel
      .find(StationScope.filter({ SerialNo: { $in: [...serials] } }, ctx))
      .select('SerialNo stationCode mainDetails rampDetails1.BayFinal rampDetails1.BayPlanned')
      .lean();
    for (const doc of docs) {
      const fhr = doc as {
        SerialNo?: unknown;
        stationCode?: unknown;
        mainDetails?: Record<string, unknown> | null;
        rampDetails1?: Record<string, unknown> | null;
      };
      const serial = String(fhr.SerialNo ?? '').trim();
      if (serial) out.set(`s:${serial}`, adsFlightContextFromFhr(fhr, stationCode));
    }
    return out;
  }

  /**
   * Flights of this airline in the ADS billing month. Each flight contributes
   * one FOC multiple for equipment marked cumulative monthly basis.
   */
  private async airlineFlightCensusForAds(
    ctx: StationScopeContext,
    customerCode: string,
    periodStart: Date | undefined,
    periodEnd: Date | undefined,
  ): Promise<AirlineFlightCensus> {
    const empty: AirlineFlightCensus = { total: 0, nb: 0, wb: 0 };
    const code = String(customerCode ?? '').trim().toUpperCase();
    const fromYmd = utcYmd(periodStart);
    const toYmd = utcYmd(periodEnd);
    if (!code || !fromYmd || !toYmd || !String(ctx?.stationCode ?? '').trim()) return empty;
    const dates = staDateCandidates(fromYmd, toYmd);
    if (dates.length === 0) return empty;
    const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const prefix = new RegExp(`^${escaped}(\\d|$)`, 'i');
    try {
      const docs = await this.fhrModel
        .find(
          StationScope.filter(
            {
              $and: [
                {
                  $or: [
                    { staDates: { $in: dates } },
                    { 'mainDetails.STADate': { $in: dates } },
                    { 'mainDetails.staDate': { $in: dates } },
                    { 'terminalDetails.STADate': { $in: dates } },
                  ],
                },
                {
                  $or: [
                    { 'mainDetails.Arline_Code': code },
                    { 'mainDetails.airlineCode': code },
                    { 'mainDetails.AirlineCode': code },
                    { 'mainDetails.customerCode': code },
                    { 'mainDetails.Arline_Code': prefix },
                    { 'mainDetails.airlineCode': prefix },
                  ],
                },
              ],
            },
            ctx,
          ),
        )
        .select('SerialNo mainDetails terminalDetails')
        .lean();
      const seen = new Set<string>();
      const census: AirlineFlightCensus = { total: 0, nb: 0, wb: 0 };
      for (const doc of docs) {
        const main = ((doc as { mainDetails?: Record<string, unknown> }).mainDetails ??
          {}) as Record<string, unknown>;
        const terminal = ((doc as { terminalDetails?: Record<string, unknown> }).terminalDetails ??
          {}) as Record<string, unknown>;
        if (isCancelledFlight({ ...terminal, ...main })) continue;
        const airline = resolveBillingCustomerCode(main, {}, '').toUpperCase();
        if (airline !== code) continue;
        const serial = String((doc as { SerialNo?: unknown }).SerialNo ?? '').trim();
        const key = serial ? `s:${serial}` : `row:${seen.size}`;
        if (seen.has(key)) continue;
        seen.add(key);
        census.total += 1;
        const aircraftType = String(
          main.TypeCraft ?? main.typeCraft ?? main.AircraftType ?? main.aircraftType ?? '',
        ).trim();
        const body = aircraftType
          ? resolveAircraftBodyLabel(main, aircraftType, null)
          : '';
        if (body === 'WB') census.wb += 1;
        else if (body === 'NB') census.nb += 1;
      }
      return census;
    } catch {
      return empty;
    }
  }

  /**
   * Fortnight parts use actual arrival. ADS preparation stores the billing date
   * and often omits ATA, so copy ATA from the flight report before the split.
   */
  async ensureFortnightArrivalDates(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
  ): Promise<void> {
    if (!String(ctx?.stationCode ?? '').trim()) return;
    const missing = records.filter(
      (rec) =>
        !extractPreparationFlightYmd({
          sourceRef: (rec.sourceRef ?? null) as Record<string, unknown> | null,
          operationalSnapshot: (rec.operationalSnapshot ?? null) as Record<string, unknown> | null,
        }),
    );
    if (missing.length === 0) return;
    const serials = [
      ...new Set(
        missing
          .map((rec) => preparationSerial(rec))
          .filter((n): n is number => n != null),
      ),
    ];
    if (serials.length === 0) return;
    const docs = await this.fhrModel
      .find(StationScope.filter({ SerialNo: { $in: serials } }, ctx))
      .select('SerialNo mainDetails')
      .lean();
    const ataBySerial = new Map<number, string>();
    for (const doc of docs) {
      const serial = Number((doc as { SerialNo?: unknown }).SerialNo);
      const main = ((doc as { mainDetails?: Record<string, unknown> }).mainDetails ??
        {}) as Record<string, unknown>;
      const ata = calendarDayKey(main.ATADate ?? main.ataDate ?? main['ATA Date']);
      if (Number.isFinite(serial) && ata) ataBySerial.set(serial, ata);
    }
    for (const rec of missing) {
      const serial = preparationSerial(rec);
      const ata = serial == null ? '' : ataBySerial.get(serial) ?? '';
      if (!ata) continue;
      const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
      rec.operationalSnapshot = { ...snap, ataDate: ata, ATADate: ata };
    }
  }

  /**
   * Copies departure, arrival, terminal, and handling type from fhr_collection
   * onto the snapshot so band order (ATD), ground time (ATD − ATA), and SGHA
   * percents use the flight report rather than a stale preparation copy.
   */
  private async stampFhrMovement(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
  ): Promise<void> {
    if (!String(ctx?.stationCode ?? '').trim()) return;
    const serials = [
      ...new Set(
        records
          .filter((rec) => rec.sourceType === 'scheduled_flight')
          .map((rec) => preparationSerial(rec))
          .filter((n): n is number => n != null),
      ),
    ];
    if (serials.length === 0) return;
    const docs = await this.fhrModel
      .find(StationScope.filter({ SerialNo: { $in: serials } }, ctx))
      .select('SerialNo mainDetails terminalDetails')
      .lean();
    const bySerial = new Map<number, Record<string, unknown>>();
    for (const doc of docs) {
      const serial = Number((doc as { SerialNo?: unknown }).SerialNo);
      if (!Number.isFinite(serial)) continue;
      const main = ((doc as { mainDetails?: Record<string, unknown> }).mainDetails ??
        {}) as Record<string, unknown>;
      const terminal = ((doc as { terminalDetails?: Record<string, unknown> }).terminalDetails ??
        {}) as Record<string, unknown>;
      bySerial.set(serial, { ...terminal, ...main });
    }
    if (bySerial.size === 0) return;
    for (const rec of records) {
      const serial = preparationSerial(rec);
      const row = serial == null ? undefined : bySerial.get(serial);
      if (!row) continue;
      const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
      const atdDate = calendarDayKey(row.ATDDate ?? row.atdDate);
      const atdTime = clockHm(row.ATDTime ?? row.atdTime);
      const ataDate = calendarDayKey(row.ATADate ?? row.ataDate);
      const ataTime = clockHm(row.ATATime ?? row.ataTime);
      const stdDate = calendarDayKey(row.STDDate ?? row.stdDate);
      const stdTime = clockHm(row.STDTime ?? row.stdTime);
      const terminal = String(row.Terminal ?? row.terminal ?? row.terminalCode ?? '').trim();
      const handling = String(
        row.TypeofHandling ?? row.typeOfHandling ?? row.ops ?? row.Typeofflight ?? row.typeOfFlight ?? '',
      ).trim();
      rec.operationalSnapshot = {
        ...snap,
        ...(atdDate ? { atdDate, ATDDate: atdDate } : {}),
        ...(atdTime ? { atdTime, ATDTime: atdTime } : {}),
        ...(ataDate ? { ataDate, ATADate: ataDate } : {}),
        ...(ataTime ? { ataTime, ATATime: ataTime } : {}),
        ...(stdDate ? { stdDate, STDDate: stdDate } : {}),
        ...(stdTime ? { stdTime, STDTime: stdTime } : {}),
        ...(terminal ? { terminal } : {}),
        ...(handling && !String(snap.typeOfHandling ?? snap.TypeofHandling ?? '').trim()
          ? { typeOfHandling: handling }
          : {}),
      };
    }
  }

  /** Marks FILO / LIFO from fhr_collection so SGHA ferry percents apply on regenerate. */
  private async stampFerryKindFromFhr(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
  ): Promise<void> {
    if (!String(ctx?.stationCode ?? '').trim()) return;
    const serials = [
      ...new Set(
        records
          .filter((rec) => rec.sourceType === 'scheduled_flight')
          .map((rec) => {
            const ref = (rec.sourceRef ?? {}) as Record<string, unknown>;
            const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
            const n = Number(ref.serialNo ?? snap.serialNumber ?? snap.serialNo ?? snap.SerialNo);
            return Number.isFinite(n) ? n : null;
          })
          .filter((n): n is number => n != null),
      ),
    ];
    if (serials.length === 0) return;
    const docs = await this.fhrModel
      .find(StationScope.filter({ SerialNo: { $in: serials } }, ctx))
      .select('SerialNo mainDetails terminalDetails rampDetails1 rampDetails3 loadControlDetails loadDetails')
      .lean();
    const bySerial = new Map<number, 'filo' | 'lifo'>();
    for (const doc of docs) {
      const serial = Number((doc as { SerialNo?: unknown }).SerialNo);
      const kind = ferryKindFromFhrDocument(doc as unknown as Record<string, unknown>);
      if (Number.isFinite(serial) && kind) bySerial.set(serial, kind);
    }
    if (bySerial.size === 0) return;
    for (const rec of records) {
      const ref = (rec.sourceRef ?? {}) as Record<string, unknown>;
      const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
      const serial = Number(ref.serialNo ?? snap.serialNumber ?? snap.serialNo ?? snap.SerialNo);
      const kind = bySerial.get(serial);
      if (!kind) continue;
      rec.operationalSnapshot = { ...snap, ferryKind: kind };
    }
  }

  /**
   * Second flight of the same airline and aircraft on the same ATA date
   * uses the rate-card incremental price. ATA date and ATD time come from
   * fhr_collection, then the preparation snapshot.
   */
  private async incrementalPricesFromFhr(
    ctx: StationScopeContext,
    records: BillingPreparationRecordDocument[],
  ): Promise<Map<string, number>> {
    if (!String(ctx?.stationCode ?? '').trim()) return new Map();
    const scheduled = records.filter((rec) => rec.sourceType === 'scheduled_flight');
    if (scheduled.length === 0) return new Map();

    const serials = [
      ...new Set(
        scheduled
          .map((rec) => {
            const ref = (rec.sourceRef ?? {}) as Record<string, unknown>;
            const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
            const raw = ref.serialNo ?? snap.serialNumber ?? snap.serialNo ?? snap.SerialNo;
            const n = Number(raw);
            return Number.isFinite(n) ? n : null;
          })
          .filter((n): n is number => n != null),
      ),
    ];
    const fhrBySerial = new Map<number, { ataDate: string; atdTime: string }>();
    if (serials.length > 0) {
      const docs = await this.fhrModel
        .find(StationScope.filter({ SerialNo: { $in: serials } }, ctx))
        .select('SerialNo mainDetails')
        .lean();
      for (const doc of docs) {
        const serial = Number((doc as { SerialNo?: unknown }).SerialNo);
        if (!Number.isFinite(serial)) continue;
        fhrBySerial.set(
          serial,
          ataAtdFromFhrMain(
            (doc as { mainDetails?: Record<string, unknown> }).mainDetails ?? null,
          ),
        );
      }
    }

    const customerCodes = [
      ...new Set(
        scheduled
          .map((rec) => String(rec.customerCode ?? '').trim().toUpperCase())
          .filter(Boolean),
      ),
    ];
    const cards =
      customerCodes.length === 0
        ? []
        : await this.priceCardAirlineModel
            .find(
              StationScope.filter(
                {
                  handlingType: 'BHS',
                  active: true,
                  incrementalFlightsActive: true,
                  customerCode: { $in: customerCodes },
                },
                ctx,
              ),
            )
            .select('customerCode aircraftType incrementalPrice validFrom validTo')
            .lean();

    const candidates = records.flatMap((rec, index) => {
      if (rec.sourceType !== 'scheduled_flight') return [];
      const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
      const ref = (rec.sourceRef ?? {}) as Record<string, unknown>;
      const rateMatch = rec.rateMatch as {
        incrementalFlightsActive?: boolean;
        incrementalPrice?: number;
      } | null;
      const serial = Number(ref.serialNo ?? snap.serialNumber ?? snap.serialNo ?? snap.SerialNo);
      const fhr = Number.isFinite(serial) ? fhrBySerial.get(serial) : undefined;
      const ataDate =
        fhr?.ataDate ||
        calendarDayKey(snap.ataDate ?? snap.ATADate ?? snap['ATA Date']);
      const atdTime =
        fhr?.atdTime ||
        String(snap.atdTime ?? snap.ATDTime ?? snap['ATD Time'] ?? '').trim();
      const aircraft = String(snap.aircraftType ?? snap.TypeCraft ?? snap.aircraft ?? '');
      const airline = String(rec.customerCode ?? '').trim().toUpperCase();
      const card = cards.find((row) => {
        if (String(row.customerCode ?? '').trim().toUpperCase() !== airline) return false;
        if (!aircraftKeysMatch(String(row.aircraftType ?? ''), aircraft)) return false;
        const price = Number(row.incrementalPrice);
        return price > 0;
      });
      const incrementalPrice = card
        ? Number(card.incrementalPrice)
        : Number(rateMatch?.incrementalPrice ?? 0);
      return [
        {
          id: String(rec._id ?? index),
          sourceType: rec.sourceType,
          customerCode: airline,
          aircraftType: aircraft,
          flightDate: ataDate,
          flightTime: atdTime,
          incrementalFlightsActive: Boolean(card) || rateMatch?.incrementalFlightsActive === true,
          incrementalPrice,
        },
      ];
    });

    const secondIds = incrementalSecondFlightIds(candidates);
    const prices = new Map<string, number>();
    for (const flight of candidates) {
      if (!secondIds.has(flight.id)) continue;
      const price = Number(flight.incrementalPrice);
      if (price > 0) prices.set(flight.id, price);
    }
    return prices;
  }

  sumLines(lines: Array<{ lineAmountExclTax: number; lineAmountInclTax: number; cgstAmount: number; sgstAmount: number; igstAmount: number }>) {
    const subtotalExclTax = round2(lines.reduce((s, l) => s + l.lineAmountExclTax, 0));
    const taxTotal = round2(
      lines.reduce((s, l) => s + l.cgstAmount + l.sgstAmount + l.igstAmount, 0),
    );
    return {
      subtotalExclTax,
      taxTotal,
      totalInclTax: round2(subtotalExclTax + taxTotal),
    };
  }
}

function aggregateBuckets(
  records: BillingPreparationRecordDocument[],
  contract?: InvoiceChargeContractLike,
  volume?: {
    schedules: BhsVolumeSchedule[];
    population: BillingPreparationRecordDocument[];
  },
  incrementalPriceById?: Map<string, number>,
  aeraOrder?: AeraOrderLike | null,
): AggregateBucket[] {
  const map = new Map<string, AggregateBucket>();
  const volumeHits =
    volume && volume.schedules.length > 0
      ? resolveBhsVolumePrices(
          volume.population.map((rec, index) => ({
            id: bhsVolumeFlightId(rec, index),
            sourceType: rec.sourceType,
            billingPeriodStart: rec.billingPeriodStart,
            operationalSnapshot: (rec.operationalSnapshot ?? null) as Record<string, unknown> | null,
            sourceRef: (rec.sourceRef ?? null) as Record<string, unknown> | null,
            rateMatch: (rec.rateMatch ?? null) as { serviceCode?: string; unitPrice?: number } | null,
            validationResults: (rec.validationResults ?? null) as Array<{
              rule?: string;
              passed?: boolean;
            }> | null,
          })),
          volume.schedules,
        )
      : null;
  const conditionalPopulation = volume?.population?.length ? volume.population : records;
  const conditionalHits = resolveConditionalRateHits(
    conditionalPopulation.map((rec, index) => ({
      id: bhsVolumeFlightId(rec, index),
      sourceType: rec.sourceType,
      billingPeriodStart: rec.billingPeriodStart,
      operationalSnapshot: (rec.operationalSnapshot ?? null) as Record<string, unknown> | null,
      sourceRef: (rec.sourceRef ?? null) as Record<string, unknown> | null,
      validationResults: (rec.validationResults ?? null) as Array<{
        rule?: string;
        passed?: boolean;
      }> | null,
      rateMatch: (rec.rateMatch ?? null) as {
        serviceCode?: string;
        conditionalRates?: Array<{
          terminal: '' | 'T1' | 'T2';
          category: 'Dom' | 'Int';
          fromCount: number;
          toCount: number | null;
          price: number;
        }>;
      } | null,
    })),
  );
  const scopeCounts = new Map<string, number>();
  if (volumeHits) {
    for (const hit of volumeHits.values()) {
      scopeCounts.set(hit.flightScope, (scopeCounts.get(hit.flightScope) ?? 0) + 1);
    }
  }
  const splitOrdinal = new Map<string, number>();
  const incrementalIds = incrementalSecondFlightIds(
    records.map((rec, index) => {
      const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
      const rateMatch = rec.rateMatch as {
        incrementalFlightsActive?: boolean;
        incrementalPrice?: number;
      } | null;
      const flightDate = calendarDayKey(
        snap.ataDate ?? snap.ATADate ?? snap['ATA Date'] ?? snap.billingDateYmd ?? '',
      );
      const flightTime = String(
        snap.atdTime ?? snap.ATDTime ?? snap['ATD Time'] ?? snap.ataTime ?? '',
      );
      return {
        id: String(rec._id ?? index),
        sourceType: rec.sourceType,
        customerCode: rec.customerCode,
        aircraftType: String(snap.aircraftType ?? snap.TypeCraft ?? snap.aircraft ?? ''),
        flightDate,
        flightTime,
        incrementalFlightsActive: rateMatch?.incrementalFlightsActive === true,
        incrementalPrice: rateMatch?.incrementalPrice,
      };
    }),
  );

  for (const [index, rec] of records.entries()) {
    const rateMatch = rec.rateMatch as {
      serviceCode?: string;
      unitPrice?: number;
      incrementalFlightsActive?: boolean;
      incrementalPrice?: number;
    } | undefined;
    const serviceCode = rateMatch?.serviceCode ?? 'SVC-UNK';
    const savedUnitPrice = Number(rateMatch?.unitPrice ?? 0);
    const recordId = String(rec._id ?? index);
    const fhrIncrementalPrice = incrementalPriceById?.get(recordId);
    const incrementalPrice =
      fhrIncrementalPrice != null && fhrIncrementalPrice > 0
        ? fhrIncrementalPrice
        : Number(rateMatch?.incrementalPrice ?? 0);
    const useIncremental =
      (fhrIncrementalPrice != null && fhrIncrementalPrice > 0) ||
      (incrementalIds.has(recordId) &&
        rateMatch?.incrementalFlightsActive === true &&
        incrementalPrice > 0);
    const flightId = bhsVolumeFlightId(rec, index);
    const volumeHit = volumeHits?.get(flightId);
    const conditionalHit = conditionalHits.get(flightId);
    const hasConditional =
      Array.isArray((rateMatch as { conditionalRates?: unknown[] } | null)?.conditionalRates) &&
      (((rateMatch as { conditionalRates?: unknown[] } | null)?.conditionalRates?.length ?? 0) > 0);
    const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
    const additionalPackage =
      !hasConditional &&
      rec.sourceType === 'scheduled_flight' &&
      isAdditionalBhsFlight(snap) &&
      savedUnitPrice > 0;
    const splitPrice = additionalPackage
      ? null
      : splitComprehensiveUnitPrice({
      category: String(
        snap.categoryOfFlight ?? snap.Cate_of_Flight ?? snap.flightCategory ?? '',
      ),
      stationCode: String(
        (rec as { stationCode?: string }).stationCode ??
          snap.stationCode ??
          snap.station ??
          '',
      ),
      snapshot: snap,
      schedules: volume?.schedules ?? [],
      scopeCounts,
      splitOrdinal,
      savedUnitPrice,
      intArrivalDomDeparturePercent:
        contract?.conditionalCharges?.splitIntArrivalDomDeparturePercent,
      domArrivalIntDeparturePercent:
        contract?.conditionalCharges?.splitDomArrivalIntDeparturePercent,
    });
    const unitPrice = useIncremental
      ? incrementalPrice
      : additionalPackage
        ? savedUnitPrice
        : splitPrice?.unitPrice ??
          (hasConditional ? (conditionalHit?.price ?? 0) : (volumeHit?.unitPrice ?? savedUnitPrice));
    const aircraftType = aircraftTypeFromRecord(rec);
    const sourceRef = {
      ...(rec.sourceRef as Record<string, unknown>),
      operationalSnapshot: rec.operationalSnapshot as Record<string, unknown> | undefined,
      sourceType: rec.sourceType,
    } satisfies Record<string, unknown>;
    const recordLevelContract = contractFromPreparationRecord(rec, contract);
    const divertedUnit = divertedUnitPricePercent({ sourceRef }, recordLevelContract);
    const chargePercent = divertedUnit.diverted
      ? divertedUnit.percent ?? 0
      : resolveLineConcessionPercent({ sourceRef }, recordLevelContract);
    const additionalChargePercent = resolveLineAdditionalChargePercent(
      { sourceRef },
      recordLevelContract,
    );
    const groundMinutes = actualGroundMinutes({ sourceRef });
    const groundPercent = Number(
      recordLevelContract?.conditionalCharges?.extraGroundTimeAdditionalPercent ?? 0,
    );
    const groundSurchargeApplied =
      groundMinutes != null &&
      groundMinutes > 75 &&
      groundPercent > 0 &&
      additionalChargePercent >= groundPercent;
    const feeConcessionPercent = resolveLineFeeConcessionPercent(
      { sourceRef },
      recordLevelContract,
    );
    const concessionScenario = inferConcessionScenarioFromLine(
      { sourceRef },
      recordLevelContract,
    );
    const concessionAppliedToUnitPrice = divertedUnit.diverted
      ? divertedUnit.percent != null
      : shouldApplyConcessionToBhsUnitPrice(concessionScenario, recordLevelContract) &&
        Number.isFinite(chargePercent) &&
        chargePercent >= 0;
    const concessionAdjustedUnitPrice = concessionAppliedToUnitPrice
      ? round2((unitPrice * chargePercent) / 100)
      : round2(unitPrice);
    const withAdditional =
      additionalChargePercent > 0
        ? round2(concessionAdjustedUnitPrice * (1 + additionalChargePercent / 100))
        : concessionAdjustedUnitPrice;
    const cancellationChargeablePercent = cancellationChargeablePercentForRecord(rec);
    const effectiveUnitPrice =
      cancellationChargeablePercent == null
        ? withAdditional
        : round2((withAdditional * cancellationChargeablePercent) / 100);
    const lineVolumeHit = conditionalHit
      ? {
          unitPrice: conditionalHit.price,
          flightScope: conditionalHit.scope,
          monthIndex: conditionalHit.fromCount,
          fromCount: conditionalHit.fromCount,
          toCount: conditionalHit.toCount,
          savedUnitPrice: Number.isFinite(savedUnitPrice) ? savedUnitPrice : 0,
        }
      : volumeHit;
    const volumeKey = conditionalHit
      ? `cond|${conditionalHit.scope}|${conditionalHit.fromCount}|${conditionalHit.toCount ?? 'open'}`
      : splitPrice
        ? `split:${splitPrice.kind}|${splitPrice.baseScope}|${splitPrice.monthIndex}`
        : volumeHit
          ? `${volumeHit.flightScope}|${volumeHit.fromCount}|${volumeHit.toCount ?? 'open'}`
          : 'card';
    const handlingPhrase = handlingChargePhrase(rec);
    const flightScenario = resolveLineFlightScenario({ sourceRef });
    const rateOrigin = rateOriginFromRecord(rec).rateOrigin;
    const aera = aeraCeilingForRecord(aeraOrder, rec, effectiveUnitPrice);
    const key = `${serviceCode}|${unitPrice}|${aircraftType}|${chargePercent}|${additionalChargePercent}|${feeConcessionPercent}|${concessionAppliedToUnitPrice ? 'unit' : 'header'}|${cancellationChargeablePercent ?? 'na'}|${volumeKey}|${handlingPhrase}|${flightScenario}`;

    const bucket =
      map.get(key) ??
      ({
        serviceCode,
        unitPrice,
        effectiveUnitPrice,
        chargePercent,
        additionalChargePercent,
        feeConcessionPercent,
        concessionAppliedToUnitPrice,
        cancellationChargeablePercent,
        aircraftType,
        uom: 'Per Flight',
        sourceType: rec.sourceType,
        records: [],
        volumeHit: lineVolumeHit,
        conditionalBand: conditionalHit,
        labelGroundWindow: Boolean(conditionalHit) && groundPercent > 0,
        splitPrice: splitPrice ?? undefined,
        groundSurchargeApplied,
        handlingPhrase,
        flightScenario,
        rateOrigin,
        incrementalPriceApplied: useIncremental,
      } satisfies AggregateBucket);

    if (aera) {
      // Keep the lowest ceiling seen in the bucket and flag if any flight is above it.
      bucket.aeraCeiling =
        bucket.aeraCeiling == null ? aera.ceiling : Math.min(bucket.aeraCeiling, aera.ceiling);
      bucket.aeraFinancialYear = bucket.aeraFinancialYear ?? aera.financialYear;
      bucket.aeraOrderNumber = bucket.aeraOrderNumber ?? aera.orderNumber;
      bucket.aeraExceeds = Boolean(bucket.aeraExceeds) || aera.exceeds;
    }

    bucket.records.push(rec);
    map.set(key, bucket);
  }

  const buckets = [...map.values()];
  const conditional = buckets.filter((bucket) => bucket.conditionalBand);
  if (conditional.length === 0) return buckets;
  const rest = buckets.filter((bucket) => !bucket.conditionalBand);
  conditional.sort((a, b) => {
    const phrase = a.handlingPhrase.localeCompare(b.handlingPhrase);
    if (phrase !== 0) return phrase;
    const aircraft = a.aircraftType.localeCompare(b.aircraftType);
    if (aircraft !== 0) return aircraft;
    const from = (a.conditionalBand?.fromCount ?? 0) - (b.conditionalBand?.fromCount ?? 0);
    if (from !== 0) return from;
    return Number(a.groundSurchargeApplied === true) - Number(b.groundSurchargeApplied === true);
  });
  return [...conditional, ...rest];
}

/**
 * AERA ceiling for one prepared flight, compared with what will be billed per
 * flight. Returns null when the station has no order or the flight cannot be
 * mapped (no aircraft code letter, date outside the order, N/A row).
 */
function aeraCeilingForRecord(
  order: AeraOrderLike | null | undefined,
  rec: BillingPreparationRecordDocument,
  billedUnitPrice: number,
): { ceiling: number; financialYear: string; orderNumber: string; exceeds: boolean } | null {
  if (!order) return null;
  const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
  const flightYmd = extractPreparationFlightYmd(rec);
  const flightDate = flightYmd ? new Date(`${flightYmd}T00:00:00.000Z`) : rec.billingPeriodStart;
  if (!flightDate) return null;
  const aircraftType = String(snap.aircraftType ?? snap.TypeCraft ?? snap.aircraft ?? '');
  const flightClass = aeraFlightClassFor({
    categoryOfFlight: String(snap.categoryOfFlight ?? snap.Cate_of_Flight ?? snap.flightCategory ?? ''),
    typeOfFlight: String(snap.typeOfFlight ?? snap.Typeofflight ?? ''),
    cargo: snap.freighter === true || snap.cargo === 'Y',
    aircraftType,
  });
  const hit = resolveAeraCeiling(order, {
    aircraftCode: String(snap.aircraftTariffCode ?? ''),
    flightClass,
    flightDate,
    scope: 'full',
  });
  if (!hit.found) return null;
  const check = aeraCeilingCheck(billedUnitPrice, hit);
  return {
    ceiling: hit.amount,
    financialYear: hit.financialYear,
    orderNumber: hit.orderNumber,
    exceeds: check.exceeds,
  };
}

/**
 * BHS is one invoice per airline and billing period.
 * Different rates (volume bands, ground-time uplift) are particulars on that invoice,
 * not extra drafts. ADS, RAF, and other categories stay one group as well.
 */
export function splitBhsPreparationByUnitRate(
  records: BillingPreparationRecordDocument[],
  _contract?: InvoiceChargeContractLike,
  _options?: {
    currencyCode?: 'INR' | 'USD';
    volumePopulation?: BillingPreparationRecordDocument[];
  },
): BillingPreparationRecordDocument[][] {
  if (records.length === 0) return [];
  return [records];
}

function rateOriginFromRecord(
  rec: { rateMatch?: unknown } | null | undefined,
): { rateOrigin?: Record<string, unknown> } {
  const origin = (rec?.rateMatch as { rateOrigin?: unknown } | null | undefined)?.rateOrigin;
  if (!origin || typeof origin !== 'object') return {};
  return { rateOrigin: origin as Record<string, unknown> };
}

function aircraftTypeFromRecord(rec: BillingPreparationRecordDocument): string {
  const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
  return String(snap.aircraftType ?? snap.ACType ?? snap.aircraft ?? '').trim();
}

function cancellationChargeablePercentForRecord(
  rec: BillingPreparationRecordDocument,
): number | null {
  if (rec.sourceType !== 'scheduled_flight') return null;
  const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
  const validationResults = (rec.validationResults ?? []) as Array<{
    rule?: string;
    passed?: boolean;
  }>;
  const cancelledByValidation = validationResults.some(
    (result) => result.rule === 'not_cancelled' && result.passed === false,
  );
  const cancelled =
    snap.isCancelled === true || snap.cancelled === true || snap.flightCancelled === true;
  if (!cancelled && !cancelledByValidation) return null;
  const cancellationBilling = (rec as BillingPreparationRecordDocument & {
    cancellationBilling?: { enabled?: boolean; bhsChargeablePercent?: number };
  }).cancellationBilling;
  if (!cancellationBilling?.enabled) return null;
  const pct = Number(cancellationBilling.bhsChargeablePercent ?? 0);
  if (!Number.isFinite(pct)) return null;
  return Math.max(0, Math.min(100, pct));
}

function flightLabel(rec: BillingPreparationRecordDocument): string {
  const sourceRef = rec.sourceRef as {
    serialNo?: string;
    flightNo?: string;
    usageRowId?: string;
  };
  const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
  const flightNo = String(sourceRef.flightNo ?? snap.flightNoEquipmentNo ?? '').trim();
  if (flightNo) return flightNo;
  if (sourceRef.serialNo) return `#${sourceRef.serialNo}`;
  if (sourceRef.usageRowId) return sourceRef.usageRowId;
  return '';
}

function volumeBandPhrase(hit: BhsVolumePriceHit | undefined): string {
  if (!hit || !Number.isFinite(hit.fromCount) || hit.fromCount < 1) return '';
  if (hit.toCount == null) return ` [${hit.fromCount} flights and above]`;
  return ` [${hit.fromCount} to ${hit.toCount} flights]`;
}

const SCHEDULED_HANDLING_WORDS = /^(scheduled|additional|sch|add)$/i;

function flightTypeText(rec: BillingPreparationRecordDocument): string {
  const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
  const ref = (rec.sourceRef ?? {}) as Record<string, unknown>;
  const nested = (ref.operationalSnapshot ?? {}) as Record<string, unknown>;
  for (const source of [snap, nested, ref]) {
    for (const key of ['typeOfFlight', 'Typeofflight', 'TypeOfFlight']) {
      const value = String(source[key] ?? '').trim();
      if (value) return value;
    }
  }
  for (const source of [snap, nested, ref]) {
    for (const key of ['typeOfHandling', 'TypeofHandling']) {
      const value = String(source[key] ?? '').trim();
      if (value && !SCHEDULED_HANDLING_WORDS.test(value)) return value;
    }
  }
  return 'Turnaround';
}

/** Invoice particular from FHR type of flight. SGHA % is applied separately on the rate. */
function handlingChargePhrase(rec: BillingPreparationRecordDocument): string {
  const label = flightTypeText(rec).replace(/\s+/g, ' ').trim();
  return `Charges for ${label} handling`;
}

function groundTimePhrase(bucket: AggregateBucket): string {
  if (bucket.conditionalBand) {
    if (!bucket.labelGroundWindow) return '';
    return bucket.groundSurchargeApplied
      ? ' [beyond 75 minutes ground time]'
      : ' [within 75 minutes ground time]';
  }
  const minutes = bucket.records
    .map((rec) => {
      const sourceRef = {
        ...(rec.sourceRef as Record<string, unknown>),
        operationalSnapshot: rec.operationalSnapshot as Record<string, unknown> | undefined,
      };
      return actualGroundMinutes({ sourceRef });
    })
    .filter((value): value is number => value != null && Number.isFinite(value));
  const rounded = [...new Set(minutes.map((value) => Math.round(value)))];
  const exact = rounded.length === 1 ? ` [ground time ${rounded[0]} min]` : '';
  const beyond = bucket.groundSurchargeApplied ? ' [beyond 75 minutes ground time]' : '';
  return `${exact}${beyond}`;
}

function buildAggregatedDescription(bucket: AggregateBucket): string {
  const code = String(bucket.serviceCode ?? '').trim();
  const band = volumeBandPhrase(bucket.volumeHit);
  const ground = /divert/i.test(bucket.handlingPhrase) ? '' : groundTimePhrase(bucket);
  // BHS package rate stays in the amount columns; the particular does not repeat "@ price".
  if (
    bucket.volumeHit ||
    /^scheduled\s*flight$/i.test(code) ||
    /^trnd$/i.test(code) ||
    /^bhs$/i.test(code)
  ) {
    return `${bucket.handlingPhrase}${band}${ground}`;
  }
  const count = bucket.records.length;
  const flights = bucket.records.map(flightLabel).filter(Boolean);
  const flightPart =
    flights.length > 0
      ? flights.length <= 5
        ? flights.join(', ')
        : `${flights.slice(0, 4).join(', ')} +${flights.length - 4} more`
      : `${count} flight${count === 1 ? '' : 's'}`;
  const aircraftPart = bucket.aircraftType ? ` · ${bucket.aircraftType}` : '';
  return `${bucket.serviceCode}${aircraftPart} — ${flightPart}`;
}

function uniquePreparationRecords(
  records: BillingPreparationRecordDocument[],
): BillingPreparationRecordDocument[] {
  const seen = new Set<BillingPreparationRecordDocument>();
  const out: BillingPreparationRecordDocument[] = [];
  for (const rec of records) {
    if (seen.has(rec)) continue;
    seen.add(rec);
    out.push(rec);
  }
  return out;
}

type CumulativeMonthlyRule = {
  serviceCode: string;
  freePerFlight: number;
  freePerFlightNb: number | null;
  freePerFlightWb: number | null;
};

type CumulativePoolBucket = {
  equipmentServiceCode: string;
  used: number;
  charged: number;
  freeAllowance: number;
  cumulativeMonthly?: boolean;
  cumulativeRule?: CumulativeMonthlyRule | null;
};

/** FOC × flights, then charge only the month’s excess for that equipment. */
function applyCumulativeMonthlyPools(
  buckets: CumulativePoolBucket[],
  census: AirlineFlightCensus,
): void {
  const groups = new Map<string, CumulativePoolBucket[]>();
  for (const bucket of buckets) {
    if (!bucket.cumulativeMonthly || !bucket.cumulativeRule) continue;
    const writing = wheelchairWritingGroup(bucket.equipmentServiceCode);
    const key =
      writing === 'combined'
        ? 'wheelchair'
        : writing
          ? writing
          : bucket.equipmentServiceCode.trim().toLowerCase();
    const list = groups.get(key);
    if (list) list.push(bucket);
    else groups.set(key, [bucket]);
  }
  for (const group of groups.values()) {
    const rule = group[0]?.cumulativeRule;
    if (!rule) continue;
    const free = cumulativeMonthlyFreeUnits(rule, census);
    const used = group.reduce((sum, bucket) => sum + bucket.used, 0);
    const charged = toWholeAdsUnits(Math.max(0, used - free));
    const ordered = [...group].sort((a, b) => b.used - a.used);
    let remaining = charged;
    ordered.forEach((bucket, index) => {
      const share =
        index === ordered.length - 1
          ? remaining
          : toWholeAdsUnits(used > 0 ? (charged * bucket.used) / used : 0);
      const take = Math.min(Math.max(0, remaining), Math.max(0, share));
      bucket.charged = take;
      remaining -= take;
    });
    const carrier = ordered.find((bucket) => bucket.charged > 0) ?? ordered[0];
    for (const bucket of ordered) {
      bucket.freeAllowance = bucket === carrier ? free : 0;
    }
  }
}

/**
 * WCHR and WCHS draw from one WCHR/S free count on the turnaround.
 * A separately written WCHC keeps its own allowance.
 * 5 WCHR and 9 WCHS with 6 free charges 8.
 */
function applySharedWheelchairAllowance(
  rows: Array<{
    particular: string;
    equipmentServiceCode: string;
    flightKey: string;
    used: number;
    effectiveFree: number;
    poolKey: string;
    sharedFree?: number;
  }>,
): void {
  const byFlight = new Map<string, typeof rows>();
  for (const row of rows) {
    if (row.poolKey) continue;
    if (!isWheelchairAdsServiceCode(row.particular, row.equipmentServiceCode)) continue;
    const list = byFlight.get(row.flightKey);
    if (list) list.push(row);
    else byFlight.set(row.flightKey, [row]);
  }
  for (const list of byFlight.values()) {
    const wchrS = list.filter((row) =>
      isWchrSCombinedAdsService(row.particular, row.equipmentServiceCode) &&
      wheelchairWritingGroup(row.equipmentServiceCode, row.particular) !== 'combined',
    );
    const wchrSFoc = wchrS.reduce((max, row) => Math.max(max, row.effectiveFree), 0);
    if (wchrS.length === 0) continue;
    let remaining = wchrSFoc;
    for (const row of wchrS) {
      const free = Math.min(row.used, remaining);
      remaining -= free;
      row.sharedFree = free;
    }
  }
}

type MonthlyPoolUse = {
  poolKey: string;
  poolSize: number;
  dateKey: string;
  flightKey: string;
  used: number;
  poolFree: number;
};

/**
 * A fixed number of free units per billing month, taken in flight-date order.
 * Sets `poolFree` on each use; whatever is left over on a use is chargeable.
 */
function applyMonthlyFreePools(uses: MonthlyPoolUse[]): void {
  const pools = new Map<string, MonthlyPoolUse[]>();
  for (const use of uses) {
    if (!use.poolKey) continue;
    const list = pools.get(use.poolKey);
    if (list) list.push(use);
    else pools.set(use.poolKey, [use]);
  }
  for (const pool of pools.values()) {
    let remaining = pool.reduce((max, use) => Math.max(max, use.poolSize), 0);
    const ordered = [...pool].sort(
      (a, b) =>
        a.dateKey.localeCompare(b.dateKey) ||
        a.flightKey.localeCompare(b.flightKey, undefined, { numeric: true }),
    );
    for (const use of ordered) {
      use.poolFree = Math.min(remaining, use.used);
      remaining -= use.poolFree;
    }
  }
}

/** Flight date of an ADS use as YYYY-MM-DD, for ordering within the month. */
function adsUseDateKey(
  rec: BillingPreparationRecordDocument,
  snap: Record<string, unknown>,
): string {
  for (const raw of [snap.billingDateYmd, snap.atdDate, snap.ATDDate, snap.staDate, snap.STADate]) {
    const text = String(raw ?? '').trim();
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const dmy = text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const billed = (rec as { billingDate?: unknown }).billingDate;
  const date = billed instanceof Date ? billed : billed ? new Date(String(billed)) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : '';
}

function censusFromAdsFlights(
  rows: Array<{ flightKey: string; aircraftType: string }>,
): AirlineFlightCensus {
  const seen = new Map<string, string>();
  for (const row of rows) {
    if (!row.flightKey || seen.has(row.flightKey)) continue;
    const aircraftType = String(row.aircraftType ?? '').trim();
    const body = aircraftType ? resolveAircraftBodyLabel({}, aircraftType, null) : '';
    seen.set(row.flightKey, body);
  }
  const census: AirlineFlightCensus = { total: 0, nb: 0, wb: 0 };
  for (const body of seen.values()) {
    census.total += 1;
    if (body === 'WB') census.wb += 1;
    else if (body === 'NB') census.nb += 1;
  }
  return census;
}

function utcYmd(value: Date | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

function staDateCandidates(fromYmd: string, toYmd: string): string[] {
  const out = new Set<string>();
  for (const ymd of enumerateYmdRange(fromYmd, toYmd)) {
    out.add(ymd);
    const dmy = ymdToDdMmYyyy(ymd);
    if (dmy) out.add(dmy);
  }
  return [...out];
}

/**
 * Identical clock times and remarks on the same flight are one engagement.
 * Returns null when the times are missing, so two undated lines stay separate.
 */
function adsSameEngagementKey(
  flightKey: string,
  snap: Record<string, unknown>,
  equipmentName: string,
): string | null {
  const from = String(snap.fromTime ?? snap.from_time ?? '').trim();
  const to = String(snap.toTime ?? snap.to_time ?? '').trim();
  if (!from || !to) return null;
  const remarks = String(snap.remarks ?? snap.Remarks ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
  const name = equipmentName.trim().replace(/\s+/g, ' ').toUpperCase();
  if (!name) return null;
  return `${flightKey}\u001f${name}\u001f${from}\u001f${to}\u001f${remarks}`;
}

/**
 * Arrival and departure rows of one turnaround share the WCHR/S free count.
 * Falls back to the serial when the flight number or date is missing.
 */
function adsWheelchairTurnaroundKey(
  rec: BillingPreparationRecordDocument,
  snap: Record<string, unknown>,
): string | null {
  const ref = (rec.sourceRef ?? {}) as Record<string, unknown>;
  const flight = String(
    ref.flightNo ?? snap.flightNo ?? snap.flightNoEquipmentNo ?? '',
  ).trim();
  // A turnaround is stored as "AY121/AY122". A single flight number stays on its serial.
  if (!flight.includes('/')) return null;
  const date = String(
    snap.billingDateYmd ?? snap.atdDate ?? snap.staDate ?? snap.ATADate ?? '',
  ).trim();
  const day = date.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
  if (!day) return null;
  return `t:${flight.toUpperCase()}|${day}`;
}

/** Short equipment codes print as their full billing name. A full name stays as it is. */
function invoiceEquipmentDisplayName(raw: string): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const standby = text.match(/ \[\d+% stand by charged\]$/)?.[0] ?? '';
  const base = standby ? text.slice(0, -standby.length).trim() : text;
  if (!base) return text;
  const kind = isAdsManpowerLabel(base) ? 'manpower' : 'equipment';
  const full = toBillingTrackableFullName(base, kind).trim();
  return `${full || base}${standby}`;
}

/** Flight equipment name shown on the invoice, in full form. */
function gseEquipmentName(row: {
  rec: { operationalSnapshot?: unknown };
  particular: string;
}): string {
  const snap = (row.rec.operationalSnapshot ?? {}) as Record<string, unknown>;
  const name = String(snap.equipment_name ?? snap.equipment ?? '').trim();
  return invoiceEquipmentDisplayName(name || row.particular);
}

/** One FHR flight. Several equipment lines on that flight share one free allowance. */
function adsInvoiceFlightKey(
  rec: BillingPreparationRecordDocument,
  snap: Record<string, unknown>,
): string {
  const ref = (rec.sourceRef ?? {}) as Record<string, unknown>;
  const serial = String(
    ref.serialNo ?? snap.serialNumber ?? snap.serialNo ?? snap.SerialNo ?? '',
  ).trim();
  if (serial) return `s:${serial}`;
  const flight = String(
    ref.flightNo ?? snap.flightNo ?? snap.flightNoEquipmentNo ?? '',
  ).trim();
  const date = String(
    snap.flightDate ?? snap.atdDate ?? snap.staDate ?? snap.date ?? snap.STA ?? '',
  ).trim();
  if (flight) return `f:${flight}|${date}`;
  return `id:${String(rec._id ?? '')}`;
}

function preparationSerial(rec: BillingPreparationRecordDocument): number | null {
  const ref = (rec.sourceRef ?? {}) as Record<string, unknown>;
  const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
  const n = Number(ref.serialNo ?? snap.serialNumber ?? snap.serialNo ?? snap.SerialNo);
  return Number.isFinite(n) ? n : null;
}

function clockHm(raw: unknown): string {
  const match = String(raw ?? '').trim().match(/(\d{1,2}):(\d{2})/);
  if (!match) return '';
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

/** RAF prep rows: meter by used hours when UOM is hourly; otherwise 1 event per row. */
function rafBillableUnits(
  rec: BillingPreparationRecordDocument,
  bucketUom: string,
): number {
  const rateMatch = (rec.rateMatch ?? {}) as Record<string, unknown>;
  const snap = (rec.operationalSnapshot ?? {}) as Record<string, unknown>;
  const uom = String(rateMatch.uom ?? snap.uom ?? bucketUom ?? '')
    .trim()
    .toLowerCase();
  const metered = /\/\s*hr|per\s*hr|hour|personnel|man\s*-?\s*hour/.test(uom);
  const raw = Number(
    rateMatch.usedUnits ??
      rateMatch.chargedUnits ??
      snap.usageHours ??
      snap.quantity ??
      NaN,
  );
  if (metered && Number.isFinite(raw) && raw > 0) return raw;
  return 1;
}

function contractFromPreparationRecord(
  rec: BillingPreparationRecordDocument,
  fallback?: InvoiceChargeContractLike,
): InvoiceChargeContractLike {
  const contractMatch = (rec.contractMatch ?? {}) as Record<string, unknown>;
  const concessionRatesRaw = contractMatch.concessionRates;
  const concessionRates =
    concessionRatesRaw && typeof concessionRatesRaw === 'object'
      ? (concessionRatesRaw as ContractConcessionRatesShape)
      : undefined;
  const conditionalChargesRaw = contractMatch.conditionalCharges;
  const conditionalCharges =
    conditionalChargesRaw && typeof conditionalChargesRaw === 'object'
      ? (conditionalChargesRaw as ContractConditionalChargesShape)
      : undefined;
  const cancellationWithinHours = Number(contractMatch.cancellationWithinHours);
  const royaltyAtGross = Number(contractMatch.royaltyAtGross);

  const hasConcessions = Boolean(concessionRates && Object.keys(concessionRates).length > 0);
  const hasConditional = Boolean(
    conditionalCharges && Object.keys(conditionalCharges).length > 0,
  );
  const liveConcessions = Boolean(
    fallback?.concessionRates && Object.keys(fallback.concessionRates).length > 0,
  );
  const liveConditional = Boolean(
    fallback?.conditionalCharges && Object.keys(fallback.conditionalCharges).length > 0,
  );
  const hasCancellation = Number.isFinite(cancellationWithinHours);
  const hasRoyalty = Number.isFinite(royaltyAtGross);
  if (
    !hasConcessions &&
    !hasConditional &&
    !hasCancellation &&
    !hasRoyalty &&
    !liveConcessions &&
    !liveConditional
  ) {
    return fallback ?? null;
  }
  // Live contract wins. Prep contractMatch is a snapshot from the last enrich
  // and must not keep an edited concession % off a regenerated invoice.
  return {
    royaltyAtGross:
      fallback?.royaltyAtGross != null && Number.isFinite(Number(fallback.royaltyAtGross))
        ? fallback.royaltyAtGross
        : hasRoyalty
          ? royaltyAtGross
          : null,
    cancellationWithinHours:
      fallback?.cancellationWithinHours != null &&
      Number.isFinite(Number(fallback.cancellationWithinHours))
        ? fallback.cancellationWithinHours
        : hasCancellation
          ? cancellationWithinHours
          : null,
    concessionRates: liveConcessions
      ? fallback?.concessionRates ?? null
      : hasConcessions
        ? concessionRates ?? null
        : null,
    conditionalCharges: {
      ...(hasConditional ? conditionalCharges : {}),
      ...(liveConditional ? fallback?.conditionalCharges ?? {} : {}),
    },
    chargeTiers: fallback?.chargeTiers ?? null,
    adsBillingEnabled: fallback?.adsBillingEnabled,
    billBmeEquipment: fallback?.billBmeEquipment === true,
    stationFlightConcession: fallback?.stationFlightConcession ?? null,
    concessionRatesOverrideStation: fallback?.concessionRatesOverrideStation === true,
    adsEquipmentRules: fallback?.adsEquipmentRules,
    aircraftTypes: fallback?.aircraftTypes,
  };
}

