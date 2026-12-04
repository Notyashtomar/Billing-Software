import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  BillingContract,
  BillingContractDocument,
  BillingPreparationRecord,
  BillingPreparationRecordDocument,
  BillingRafAdhocRate,
  BillingRafAdhocRateDocument,
} from '../schemas/billing.schemas';
import { StationScope, successResponse, type StationScopeContext } from '../common/station-scope';
import {
  preparationPeriodBoundEnd,
  preparationPeriodBoundStart,
} from '../common/billing-invoice-period.util';
import { adsEquipmentLabelsMatch } from '../shared/ads-equipment-inclusion.util';
import { lookupExactAdhocRate, type RafAdhocLookupEntry } from '../shared/raf-adhoc-lookup';
import { compareContractsLatestFirst } from '../utils/billing-contract-pick.util';

export type UnbilledAdsStatus = 'not_on_contract' | 'on_contract_free';

export type UnbilledAdsRow = {
  customerCode: string;
  /** Equipment or service name as it came from the flight. */
  particular: string;
  serviceCode: string;
  uom: string;
  /** Usage lines billed at zero. */
  lines: number;
  /** Units used across those lines. */
  units: number;
  flights: number;
  status: UnbilledAdsStatus;
  /** Contract that covers the airline in this period, when there is one. */
  contractId: string | null;
  contractNumber: string | null;
  /** Rule on that contract that names this equipment. Null when it is not listed. */
  matchedRule: string | null;
  /** Station tariff rate with exactly this name. Null when there is none. */
  tariffPriceINR: number | null;
  tariffPriceUSD: number | null;
  tariffUom: string | null;
  /** The contract charges unlisted equipment at the station tariff. */
  contractChargesUnlisted: boolean;
};

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ROWS = 1000;

type ContractLite = {
  _id: unknown;
  contractNumber?: string;
  customerCode?: string;
  priceValidFrom: Date;
  priceValidTo: Date;
  updatedAt?: Date;
  createdAt?: Date;
  adsEquipmentRules?: Array<{ serviceCode?: string }>;
  chargeUnlistedAdsAtTariff?: boolean;
};

/**
 * ADS usage that reached Preparation and was priced at zero as "package
 * inclusive". Each line is either on the contract (inside its free allowance or
 * without a price) or not on the contract at all. Read-only.
 */
@Injectable()
export class BillingAdsUnbilledService {
  constructor(
    @InjectModel(BillingPreparationRecord.name)
    private readonly preparationModel: Model<BillingPreparationRecordDocument>,
    @InjectModel(BillingContract.name)
    private readonly contractModel: Model<BillingContractDocument>,
    @InjectModel(BillingRafAdhocRate.name)
    private readonly tariffModel: Model<BillingRafAdhocRateDocument>,
  ) {}

  async list(
    ctx: StationScopeContext,
    query: { from?: string; to?: string; customerCode?: string },
  ) {
    const from = String(query.from ?? '').slice(0, 10);
    const to = String(query.to ?? '').slice(0, 10);
    if (!YMD.test(from) || !YMD.test(to) || from > to) {
      throw new BadRequestException('Choose a valid from and to date.');
    }
    const customerCode = String(query.customerCode ?? '').trim().toUpperCase();

    // Station-wide on purpose: this is a revenue review, so rows another user
    // sent to Preparation count too.
    const match = StationScope.filter(
      {
        sourceType: { $in: ['ads', 'equipment', 'manpower', 'cleaning'] },
        status: { $ne: 'rejected' },
        billingPeriodStart: {
          $gte: preparationPeriodBoundStart(from),
          $lte: preparationPeriodBoundEnd(to),
        },
        'rateMatch.pricingBasis': 'package_inclusive',
        ...(customerCode ? { customerCode } : {}),
      },
      ctx,
    );

    const grouped = await this.preparationModel.aggregate<{
      _id: { customerCode: string; particular: string; serviceCode: string; uom: string };
      lines: number;
      units: number;
      flights: string[];
    }>([
      { $match: match },
      {
        $group: {
          _id: {
            customerCode: '$customerCode',
            particular: { $ifNull: ['$rateMatch.particular', ''] },
            serviceCode: { $ifNull: ['$rateMatch.serviceCode', ''] },
            uom: { $ifNull: ['$rateMatch.uom', ''] },
          },
          lines: { $sum: 1 },
          units: { $sum: { $ifNull: ['$rateMatch.usedUnits', 0] } },
          flights: { $addToSet: '$sourceRef.serialNo' },
        },
      },
      { $sort: { lines: -1 } },
      { $limit: MAX_ROWS },
    ]);

    const customers = [...new Set(grouped.map((row) => String(row._id.customerCode ?? '').toUpperCase()))];
    const periodStart = preparationPeriodBoundStart(from);
    const periodEnd = preparationPeriodBoundEnd(to);
    const contracts = customers.length
      ? ((await this.contractModel
          .find(
            StationScope.filter(
              {
                customerCode: { $in: customers },
                priceValidFrom: { $lte: periodEnd },
                priceValidTo: { $gte: periodStart },
              },
              ctx,
            ),
          )
          .select('contractNumber customerCode priceValidFrom priceValidTo updatedAt createdAt adsEquipmentRules.serviceCode chargeUnlistedAdsAtTariff')
          .lean()) as unknown as ContractLite[])
      : [];

    // Same choice the billing engine makes: a passenger contract first, newest validity first.
    const contractByCustomer = new Map<string, ContractLite>();
    for (const code of customers) {
      const mine = contracts.filter((contract) => String(contract.customerCode ?? '').toUpperCase() === code);
      const passenger = mine.filter((contract) => !/CARGO$/i.test(String(contract.contractNumber ?? '')));
      const pick = [...(passenger.length ? passenger : mine)].sort(compareContractsLatestFirst)[0];
      if (pick) contractByCustomer.set(code, pick);
    }

    // Station tariff in force at the end of the period, for the "what it would cost" column.
    const stationCode = String(ctx.stationCode ?? '').trim().toUpperCase();
    const tariffRows = grouped.length
      ? await this.tariffModel
          .find({
            validFrom: { $lte: periodEnd },
            validTo: { $gte: periodStart },
            stationCode: { $in: stationCode ? [stationCode, '*', 'ALL'] : ['*', 'ALL'] },
          })
          .lean()
      : [];
    const tariff: RafAdhocLookupEntry[] = tariffRows.map((row) => ({
      label: String(row.label ?? ''),
      stationCode: String(row.stationCode ?? '*').toUpperCase(),
      validFrom: row.validFrom instanceof Date ? row.validFrom : new Date(row.validFrom),
      validTo: row.validTo instanceof Date ? row.validTo : new Date(row.validTo),
      unitPriceINR: row.unitPriceINR,
      unitPriceUSD: row.unitPriceUSD,
      uom: String(row.uom ?? 'Per service'),
      percentValue: row.percentValue,
    }));
    const tariffDate = new Date(`${to}T00:00:00.000Z`);

    const rows: UnbilledAdsRow[] = grouped.map((group) => {
      const code = String(group._id.customerCode ?? '').toUpperCase();
      const contract = contractByCustomer.get(code) ?? null;
      const particular = String(group._id.particular ?? '').trim();
      const serviceCode = String(group._id.serviceCode ?? '').trim();
      const names = [particular, serviceCode].filter(Boolean);
      const rule =
        contract?.adsEquipmentRules?.find((candidate) => {
          const ruleName = String(candidate.serviceCode ?? '').trim();
          return ruleName ? names.some((name) => adsEquipmentLabelsMatch(ruleName, name)) : false;
        }) ?? null;
      const tariffInr = rule
        ? null
        : lookupExactAdhocRate([particular], tariff, { stationCode, billingDate: tariffDate, domestic: true });
      const tariffUsd = rule
        ? null
        : lookupExactAdhocRate([particular], tariff, { stationCode, billingDate: tariffDate, domestic: false });
      return {
        customerCode: code,
        particular: particular || serviceCode || '(no name)',
        serviceCode,
        uom: String(group._id.uom ?? '').trim(),
        lines: group.lines,
        units: Math.round(Number(group.units ?? 0) * 100) / 100,
        flights: (group.flights ?? []).filter((serial) => serial != null && String(serial).trim() !== '').length,
        status: rule ? 'on_contract_free' : 'not_on_contract',
        contractId: contract ? String(contract._id) : null,
        contractNumber: contract?.contractNumber ?? null,
        matchedRule: rule ? String(rule.serviceCode ?? '') : null,
        tariffPriceINR: tariffInr?.unitPrice ?? null,
        tariffPriceUSD: tariffUsd?.unitPrice ?? null,
        tariffUom: tariffInr?.uom ?? tariffUsd?.uom ?? null,
        contractChargesUnlisted: contract?.chargeUnlistedAdsAtTariff === true,
      };
    });

    const notOnContract = rows.filter((row) => row.status === 'not_on_contract');
    return successResponse({
      from,
      to,
      rows,
      truncated: grouped.length >= MAX_ROWS,
      summary: {
        lines: rows.reduce((sum, row) => sum + row.lines, 0),
        notOnContractLines: notOnContract.reduce((sum, row) => sum + row.lines, 0),
        notOnContractItems: notOnContract.length,
        withTariffRate: notOnContract.filter(
          (row) => row.tariffPriceINR != null || row.tariffPriceUSD != null,
        ).length,
        airlines: new Set(rows.map((row) => row.customerCode)).size,
      },
    });
  }
}
