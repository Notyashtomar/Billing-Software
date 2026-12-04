import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { BillingDocType } from './billing-collection.constants';

export type BillingOtherChargeDocument = BillingOtherCharge & Document;

export const OTHER_CHARGE_KINDS = ['recurring', 'disbursement'] as const;
export type OtherChargeKind = (typeof OTHER_CHARGE_KINDS)[number];

/**
 * A charge that does not come from a flight.
 * - recurring: a fixed amount billed every month (office space, storage, counters).
 * - disbursement: a cost paid for the airline, billed once at cost plus a handling percent.
 * Amounts are in the airline's billing currency.
 */
@Schema()
export class BillingOtherCharge {
  @Prop({ required: true, trim: true, uppercase: true })
  stationCode: string;

  @Prop({ required: true, trim: true, uppercase: true })
  customerCode: string;

  @Prop({ required: true, enum: OTHER_CHARGE_KINDS })
  kind: OtherChargeKind;

  /** Printed on the invoice line. */
  @Prop({ required: true, trim: true })
  description: string;

  /** Recurring: charge for one unit per month. Disbursement: the cost paid. */
  @Prop({ required: true })
  amount: number;

  /** Recurring only. Units billed each month. */
  @Prop({ default: 1 })
  quantity: number;

  /** Recurring only. Printed as the unit, e.g. "Per Month". */
  @Prop({ default: 'Per Month', trim: true })
  unit: string;

  /** Disbursement only. Added on top of the cost. */
  @Prop({ default: 0 })
  markupPercent: number;

  /** Recurring: first month billed. Disbursement: the date of the expense. */
  @Prop({ required: true })
  validFrom: Date;

  /** Recurring only. Last month billed. Empty means until further notice. */
  @Prop()
  validTo?: Date;

  /** Receipt, voucher or agreement clause, for the user's own reference. */
  @Prop({ trim: true })
  reference?: string;

  @Prop({ default: true })
  active: boolean;

  /** Months (`YYYY-MM`) already sent to an invoice draft. A month is billed once. */
  @Prop({ type: [String], default: [] })
  billedMonths: string[];

  @Prop({ trim: true })
  createdByName?: string;
}

export const BillingOtherChargeSchema = SchemaFactory.createForClass(BillingOtherCharge);
BillingOtherChargeSchema.index(
  { stationCode: 1, customerCode: 1, kind: 1 },
  { partialFilterExpression: { docType: BillingDocType.OtherCharge } },
);

export type BillingPaymentDocument = BillingPayment & Document;

export const PAYMENT_MODES = ['bank_transfer', 'cheque', 'cash', 'adjustment', 'other'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

/** Money received against one issued invoice. The invoice itself is never changed. */
@Schema()
export class BillingPayment {
  @Prop({ required: true, trim: true, uppercase: true })
  stationCode: string;

  @Prop({ type: Types.ObjectId, required: true })
  invoiceId: Types.ObjectId;

  @Prop({ trim: true })
  invoiceNumber?: string;

  @Prop({ required: true, trim: true, uppercase: true })
  customerCode: string;

  @Prop({ required: true })
  paidOn: Date;

  /** Amount received, in the currency the invoice is receivable in. */
  @Prop({ required: true })
  amount: number;

  /** Tax deducted at source by the airline. Counts toward settling the invoice. */
  @Prop({ default: 0 })
  tdsAmount: number;

  @Prop({ required: true, enum: PAYMENT_MODES, default: 'bank_transfer' })
  mode: PaymentMode;

  /** Bank reference, UTR or cheque number. */
  @Prop({ trim: true })
  reference?: string;

  @Prop({ trim: true })
  note?: string;

  @Prop({ trim: true })
  recordedByName?: string;
}

export const BillingPaymentSchema = SchemaFactory.createForClass(BillingPayment);
BillingPaymentSchema.index(
  { stationCode: 1, invoiceId: 1 },
  { partialFilterExpression: { docType: BillingDocType.Payment } },
);
