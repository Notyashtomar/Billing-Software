import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  BillingExchangeRate,
  BillingExchangeRateDocument,
} from '../schemas/billing.schemas';
import type { StationScopeContext } from '../common/station-scope';

/**
 * Extract calendar year-month (YYYY-MM) without local-TZ shift.
 * `2026-04-01` / ISO UTC midnight must stay April, not March in IST.
 */
export function toBillingYearMonth(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const ymd = /^(\d{4})-(\d{2})/.exec(trimmed);
    if (ymd) return `${ymd[1]}-${ymd[2]}`;
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    return `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  if (Number.isNaN(value.getTime())) return null;
  // Prefer UTC parts for Date objects that came from YYYY-MM-DD midnight UTC.
  const utcYmd = value.toISOString().slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(utcYmd)) return utcYmd;
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
}

function newestRate<T extends { startingDate?: Date | string | null; updatedAt?: Date | string | null }>(
  rates: T[],
): T | undefined {
  return [...rates].sort((a, b) => {
    const updated = new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime();
    if (updated !== 0) return updated;
    return String(b.startingDate ?? '').localeCompare(String(a.startingDate ?? ''));
  })[0];
}

@Injectable()
export class CurrencyEngineService {
  private readonly factorCache = new Map<string, { at: number; value: number }>();

  constructor(
    @InjectModel(BillingExchangeRate.name)
    private readonly rateModel: Model<BillingExchangeRateDocument>,
  ) {}

  /**
   * Resolve USD→INR factor for the flight / preparation billing month.
   * Uses the master Conversion Rates month entry when present.
   */
  clearCache(): void {
    this.factorCache.clear();
  }

  async resolveFactor(
    _ctx: StationScopeContext,
    currencyCode: string,
    documentDate: Date,
    billingPeriodStart?: Date | null,
  ): Promise<number> {
    if (currencyCode === 'INR') return 1;

    const yearMonth =
      toBillingYearMonth(billingPeriodStart) ??
      toBillingYearMonth(documentDate);
    if (!yearMonth) {
      throw new NotFoundException(`No exchange rate for ${currencyCode}: invalid billing month`);
    }
    const currency = currencyCode.toUpperCase();
    // One ROE master for every station. Delhi's October rate is Chennai's October rate.
    const cacheKey = `${currency}|${yearMonth}`;
    const cached = this.factorCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 60_000) return cached.value;

    const rates = await this.rateModel.find({ currencyCode: currency }).lean();
    const monthRate = newestRate(
      rates.filter((rate) => toBillingYearMonth(rate.startingDate) === yearMonth),
    );
    let resolved = monthRate?.rateToINR;

    if (resolved == null) {
      const earlier = newestRate(
        rates.filter((rate) => {
          const month = toBillingYearMonth(rate.startingDate);
          return month != null && month <= yearMonth;
        }),
      );
      resolved = earlier?.rateToINR;
    }
    if (resolved == null) {
      throw new NotFoundException(
        `No exchange rate for ${currency} for ${yearMonth}`,
      );
    }
    this.factorCache.set(cacheKey, { at: Date.now(), value: resolved });
    return resolved;
  }
}
