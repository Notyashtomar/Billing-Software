import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  BillingCustomer,
  BillingCustomerDocument,
  BillingInvoiceHeader,
  BillingInvoiceHeaderDocument,
} from '../schemas/billing.schemas';
import {
  BillingPayment,
  BillingPaymentDocument,
} from '../schemas/billing-other-charge.schema';
import { StationScope, successResponse, type StationScopeContext } from '../common/station-scope';
import type { BillingActor } from './billing-customers.service';
import { CreateBillingPaymentDto } from '../dto/billing-other-charge.dto';
import {
  creditDaysFromTerms,
  invoiceDueDate,
  invoiceReceivable,
  paymentError,
  settleInvoice,
  type InvoiceSettlement,
} from '../utils/payment-interest.util';

/** Invoices that have a number and are owed by the airline. */
const RECEIVABLE_STATUSES = ['generated', 'posted'];
const DEFAULT_CREDIT_DAYS = 30;
const DEFAULT_INTEREST_PERCENT = 18;
const MAX_INVOICES = 2000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

type InvoiceLite = {
  _id: unknown;
  invoiceNumber?: string;
  customerCode: string;
  customerName?: string;
  status: string;
  documentDate: Date;
  dueDate?: Date;
  currencyCode: string;
  totalReceivableInUsd?: boolean;
  totalInclTax: number;
  invoiceCategory?: string;
  billingPeriodStart?: Date;
  billingPeriodEnd?: Date;
  cancelled?: boolean;
};

export type ReceivableRow = {
  invoiceId: string;
  invoiceNumber: string;
  customerCode: string;
  customerName: string;
  category: string;
  invoiceDate: string;
  dueDate: string | null;
  /** True when the due date was worked out from credit days, not saved on the invoice. */
  dueDateAssumed: boolean;
  currency: 'INR' | 'USD';
  total: number;
  payments: number;
} & InvoiceSettlement;

/**
 * Payments received against issued invoices, and interest on late payment.
 * Read-only for invoices: recording a payment never edits an invoice.
 */
@Injectable()
export class BillingPaymentsService {
  constructor(
    @InjectModel(BillingPayment.name)
    private readonly paymentModel: Model<BillingPaymentDocument>,
    @InjectModel(BillingInvoiceHeader.name)
    private readonly invoiceModel: Model<BillingInvoiceHeaderDocument>,
    @InjectModel(BillingCustomer.name)
    private readonly customerModel: Model<BillingCustomerDocument>,
  ) {}

  /** Issued invoices in a date range with what was received, what is left, and interest. */
  async receivables(
    ctx: StationScopeContext,
    query: {
      from?: string;
      to?: string;
      customerCode?: string;
      asOf?: string;
      interestPercent?: string | number;
      creditDays?: string | number;
    },
  ) {
    StationScope.require(ctx);
    const from = String(query.from ?? '').slice(0, 10);
    const to = String(query.to ?? '').slice(0, 10);
    if (!YMD.test(from) || !YMD.test(to) || from > to) {
      throw new BadRequestException('Choose a valid from and to date.');
    }
    const today = new Date().toISOString().slice(0, 10);
    const asOf = YMD.test(String(query.asOf ?? '')) ? String(query.asOf) : today;
    const ratePercent = this.boundedNumber(query.interestPercent, DEFAULT_INTEREST_PERCENT, 0, 100);
    const fallbackCreditDays = Math.floor(
      this.boundedNumber(query.creditDays, DEFAULT_CREDIT_DAYS, 0, 365),
    );
    const customerCode = String(query.customerCode ?? '').trim().toUpperCase();

    const invoices = (await this.invoiceModel
      .find(
        StationScope.filter(
          {
            status: { $in: RECEIVABLE_STATUSES },
            cancelled: { $ne: true },
            documentDate: {
              $gte: new Date(`${from}T00:00:00.000Z`),
              $lte: new Date(`${to}T23:59:59.999Z`),
            },
            ...(customerCode ? { customerCode } : {}),
          },
          ctx,
        ),
      )
      .select(
        'invoiceNumber customerCode customerName status documentDate dueDate currencyCode totalReceivableInUsd totalInclTax invoiceCategory billingPeriodStart billingPeriodEnd cancelled',
      )
      .sort({ documentDate: -1 })
      .limit(MAX_INVOICES)
      .lean()) as unknown as InvoiceLite[];

    const invoiceIds = invoices.map((invoice) => invoice._id as Types.ObjectId);
    const [payments, customers] = await Promise.all([
      invoiceIds.length
        ? this.paymentModel
            .find(StationScope.filter({ invoiceId: { $in: invoiceIds } }, ctx))
            .select('invoiceId paidOn amount tdsAmount')
            .lean()
        : Promise.resolve([]),
      invoices.length
        ? this.customerModel
            .find(
              StationScope.filter(
                { customerCode: { $in: [...new Set(invoices.map((invoice) => invoice.customerCode))] } },
                ctx,
              ),
            )
            .select('customerCode paymentTermsCode')
            .lean()
        : Promise.resolve([]),
    ]);

    type PaymentLite = { invoiceId: unknown; paidOn: Date; amount: number; tdsAmount?: number };
    const paymentsByInvoice = new Map<string, PaymentLite[]>();
    for (const payment of payments as unknown as PaymentLite[]) {
      const key = String(payment.invoiceId);
      const list = paymentsByInvoice.get(key);
      if (list) list.push(payment);
      else paymentsByInvoice.set(key, [payment]);
    }
    const creditDaysByCustomer = new Map<string, number>();
    for (const customer of customers) {
      const days = creditDaysFromTerms(customer.paymentTermsCode);
      if (days != null) {
        creditDaysByCustomer.set(String(customer.customerCode ?? '').toUpperCase(), days);
      }
    }

    const rows: ReceivableRow[] = invoices.map((invoice) => {
      const receivable = invoiceReceivable(invoice);
      const mine = paymentsByInvoice.get(String(invoice._id)) ?? [];
      const creditDays = creditDaysByCustomer.get(invoice.customerCode) ?? fallbackCreditDays;
      const dueDate = invoiceDueDate(invoice, creditDays);
      const settlement = settleInvoice({
        total: receivable.amount,
        dueDate,
        payments: mine,
        asOf,
        ratePercent,
      });
      return {
        invoiceId: String(invoice._id),
        invoiceNumber: String(invoice.invoiceNumber ?? '').trim(),
        customerCode: invoice.customerCode,
        customerName: String(invoice.customerName ?? '').trim() || invoice.customerCode,
        category: String(invoice.invoiceCategory ?? '').trim(),
        invoiceDate: new Date(invoice.documentDate).toISOString().slice(0, 10),
        dueDate: dueDate ? dueDate.toISOString().slice(0, 10) : null,
        dueDateAssumed: !invoice.dueDate,
        currency: receivable.currency,
        total: receivable.amount,
        payments: mine.length,
        ...settlement,
      };
    });

    const sum = (currency: 'INR' | 'USD', pick: (row: ReceivableRow) => number) =>
      Math.round(
        rows.filter((row) => row.currency === currency).reduce((total, row) => total + pick(row), 0) *
          100,
      ) / 100;
    return successResponse({
      from,
      to,
      asOf,
      interestPercent: ratePercent,
      creditDays: fallbackCreditDays,
      rows,
      truncated: invoices.length >= MAX_INVOICES,
      summary: {
        invoices: rows.length,
        overdue: rows.filter((row) => row.daysOverdue > 0).length,
        billedINR: sum('INR', (row) => row.total),
        billedUSD: sum('USD', (row) => row.total),
        outstandingINR: sum('INR', (row) => row.outstanding),
        outstandingUSD: sum('USD', (row) => row.outstanding),
        interestINR: sum('INR', (row) => row.interest),
        interestUSD: sum('USD', (row) => row.interest),
      },
    });
  }

  /** Payments recorded against one invoice, newest first. */
  async listForInvoice(ctx: StationScopeContext, invoiceId: string) {
    const invoice = await this.findReceivableInvoice(ctx, invoiceId);
    const items = await this.paymentModel
      .find(StationScope.filter({ invoiceId: invoice._id as Types.ObjectId }, ctx))
      .sort({ paidOn: -1, createdAt: -1 })
      .lean();
    return successResponse({ items, total: items.length });
  }

  async create(ctx: StationScopeContext, dto: CreateBillingPaymentDto, actor: BillingActor) {
    const invoice = await this.findReceivableInvoice(ctx, dto.invoiceId);
    const receivable = invoiceReceivable(invoice);
    const existing = await this.paymentModel
      .find(StationScope.filter({ invoiceId: invoice._id as Types.ObjectId }, ctx))
      .select('paidOn amount tdsAmount')
      .lean();
    const before = settleInvoice({
      total: receivable.amount,
      dueDate: null,
      payments: existing,
      asOf: new Date(),
      ratePercent: 0,
    });
    const problem = paymentError({
      amount: dto.amount,
      tdsAmount: dto.tdsAmount,
      paidOn: dto.paidOn,
      outstanding: before.outstanding,
    });
    if (problem) throw new BadRequestException(problem);
    if (new Date(dto.paidOn).getTime() < new Date(invoice.documentDate).getTime() - 86_400_000) {
      throw new BadRequestException('The payment date cannot be before the invoice date.');
    }

    const created = await this.paymentModel.create(
      StationScope.stampCreate(
        {
          invoiceId: invoice._id as Types.ObjectId,
          invoiceNumber: String(invoice.invoiceNumber ?? '').trim() || undefined,
          customerCode: invoice.customerCode,
          paidOn: new Date(dto.paidOn),
          amount: dto.amount,
          tdsAmount: dto.tdsAmount ?? 0,
          mode: dto.mode ?? 'bank_transfer',
          reference: dto.reference?.trim() || undefined,
          note: dto.note?.trim() || undefined,
          recordedByName: actor.userName,
        },
        { ...ctx, stationCode: String((invoice as { stationCode?: string }).stationCode ?? ctx.stationCode) },
      ),
    );
    return successResponse(created.toObject());
  }

  async remove(ctx: StationScopeContext, id: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Payment not found');
    const doc = await this.paymentModel.findById(id);
    if (!doc) throw new NotFoundException('Payment not found');
    StationScope.assertOwnership(doc, ctx);
    await doc.deleteOne();
    return successResponse({ deleted: true });
  }

  private async findReceivableInvoice(ctx: StationScopeContext, invoiceId: string) {
    if (!Types.ObjectId.isValid(invoiceId)) throw new NotFoundException('Invoice not found');
    const invoice = (await this.invoiceModel
      .findById(invoiceId)
      .select(
        'stationCode invoiceNumber customerCode status documentDate dueDate currencyCode totalReceivableInUsd totalInclTax cancelled',
      )
      .lean()) as unknown as (InvoiceLite & { stationCode?: string }) | null;
    if (!invoice) throw new NotFoundException('Invoice not found');
    StationScope.assertOwnership(invoice, ctx);
    if (invoice.cancelled || !RECEIVABLE_STATUSES.includes(String(invoice.status))) {
      throw new BadRequestException('Payments can be recorded only against an issued invoice.');
    }
    return invoice;
  }

  private boundedNumber(raw: unknown, fallback: number, min: number, max: number): number {
    if (raw == null || String(raw).trim() === '') return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value)) return fallback;
    return Math.min(max, Math.max(min, value));
  }
}
