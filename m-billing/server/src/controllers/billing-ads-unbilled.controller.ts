import { Controller, Get, Query } from '@nestjs/common';
import { BillingPageAccess } from '../common/billing-page-access.decorator';
import { CurrentBillingStation } from '../common/billing-context.decorator';
import type { StationScopeContext } from '../common/station-scope';
import { BillingAdsUnbilledService } from '../services/billing-ads-unbilled.service';
import { SkipTimeout } from 'src/protection/decorators/skip-timeout.decorator';

@BillingPageAccess()
@Controller('billing/ads-unbilled')
export class BillingAdsUnbilledController {
  constructor(private readonly service: BillingAdsUnbilledService) {}

  /** ADS usage priced at zero in a period, grouped by airline and equipment. */
  @Get()
  @SkipTimeout()
  list(
    @CurrentBillingStation() station: StationScopeContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('customerCode') customerCode?: string,
  ) {
    return this.service.list(station, { from, to, customerCode });
  }
}
