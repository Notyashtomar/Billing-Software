import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { BillingPageAccess } from '../common/billing-page-access.decorator';
import {
  CurrentBillingActor,
  CurrentBillingStation,
} from '../common/billing-context.decorator';
import type { StationScopeContext } from '../common/station-scope';
import {
  CreateBillingOtherChargeDto,
  CreateBillingPaymentDto,
  GenerateOtherChargesDto,
  OtherChargeMonthDto,
  UpdateBillingOtherChargeDto,
} from '../dto/billing-other-charge.dto';
import { BillingOtherChargesService } from '../services/billing-other-charges.service';
import { BillingPaymentsService } from '../services/billing-payments.service';
import { SkipTimeout } from 'src/protection/decorators/skip-timeout.decorator';

type Actor = { userId: string; userName: string };

@BillingPageAccess()
@Controller('billing/other-charges')
export class BillingOtherChargesController {
  constructor(private readonly service: BillingOtherChargesService) {}

  @Get()
  list(
    @CurrentBillingStation() station: StationScopeContext,
    @Query('month') month?: string,
    @Query('customerCode') customerCode?: string,
  ) {
    return this.service.list(station, { month, customerCode });
  }

  /** Creates invoice drafts for the charges due in a month. */
  @Post('generate')
  @SkipTimeout()
  generate(
    @CurrentBillingStation() station: StationScopeContext,
    @Body() dto: GenerateOtherChargesDto,
    @CurrentBillingActor() actor: Actor,
  ) {
    return this.service.generate(station, dto, actor);
  }

  @Post()
  create(
    @CurrentBillingStation() station: StationScopeContext,
    @Body() dto: CreateBillingOtherChargeDto,
    @CurrentBillingActor() actor: Actor,
  ) {
    return this.service.create(station, dto, actor);
  }

  @Post(':id/mark-not-billed')
  markNotBilled(
    @CurrentBillingStation() station: StationScopeContext,
    @Param('id') id: string,
    @Body() dto: OtherChargeMonthDto,
    @CurrentBillingActor() actor: Actor,
  ) {
    return this.service.markNotBilled(station, id, dto.month, actor);
  }

  @Patch(':id')
  update(
    @CurrentBillingStation() station: StationScopeContext,
    @Param('id') id: string,
    @Body() dto: UpdateBillingOtherChargeDto,
    @CurrentBillingActor() actor: Actor,
  ) {
    return this.service.update(station, id, dto, actor);
  }

  @Delete(':id')
  remove(
    @CurrentBillingStation() station: StationScopeContext,
    @Param('id') id: string,
    @CurrentBillingActor() actor: Actor,
  ) {
    return this.service.remove(station, id, actor);
  }
}

@BillingPageAccess()
@Controller('billing/payments')
export class BillingPaymentsController {
  constructor(private readonly service: BillingPaymentsService) {}

  /** Issued invoices with what was received, what is left, and interest on late payment. */
  @Get('receivables')
  @SkipTimeout()
  receivables(
    @CurrentBillingStation() station: StationScopeContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('customerCode') customerCode?: string,
    @Query('asOf') asOf?: string,
    @Query('interestPercent') interestPercent?: string,
    @Query('creditDays') creditDays?: string,
  ) {
    return this.service.receivables(station, {
      from,
      to,
      customerCode,
      asOf,
      interestPercent,
      creditDays,
    });
  }

  @Get('invoice/:invoiceId')
  listForInvoice(
    @CurrentBillingStation() station: StationScopeContext,
    @Param('invoiceId') invoiceId: string,
  ) {
    return this.service.listForInvoice(station, invoiceId);
  }

  @Post()
  create(
    @CurrentBillingStation() station: StationScopeContext,
    @Body() dto: CreateBillingPaymentDto,
    @CurrentBillingActor() actor: Actor,
  ) {
    return this.service.create(station, dto, actor);
  }

  @Delete(':id')
  remove(@CurrentBillingStation() station: StationScopeContext, @Param('id') id: string) {
    return this.service.remove(station, id);
  }
}
