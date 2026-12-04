import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  BillingCustomer,
  BillingCustomerDocument,
} from '../schemas/billing.schemas';
import {
  BillingOtherCharge,
  BillingOtherChargeDocument,
} from '../schemas/billing-other-charge.schema';
import { StationScope, successResponse, type StationScopeContext } from '../common/station-scope';
import { AuditEngineService } from '../engines/audit-engine.service';
import type { BillingActor } from './billing-customers.service';
import { BillingPreparationService } from './billing-preparation.service';
import {
  CreateBillingOtherChargeDto,
  GenerateOtherChargesDto,
  UpdateBillingOtherChargeDto,
} from '../dto/billing-other-charge.dto';
import {
  isBillingMonth,
  monthDayRange,
  otherChargeBilledAmount,
  otherChargeDueInMonth,
  otherChargeError,
  otherChargeInvoiceLine,
  type OtherChargeLike,
} from '../utils/other-charge.util';

type ChargeRow = OtherChargeLike & {
  _id: Types.ObjectId;
  customerCode: string;
  stationCode: string;
};

/**
 * Monthly fixed charges and one-off disbursements for an airline.
 * Billing a month sends the due charges through the existing custom-bill path,
 * so the invoice, tax and numbering are the same as any other custom bill.
 */
@Injectable()
export class BillingOtherChargesService {
  constructor(
    @InjectModel(BillingOtherCharge.name)
    private readonly chargeModel: Model<BillingOtherChargeDocument>,
    @InjectModel(BillingCustomer.name)
    private readonly customerModel: Model<BillingCustomerDocument>,
    private readonly preparationService: BillingPreparationService,
    private readonly auditEngine: AuditEngineService,
  ) {}

  /** Every charge at the station. With `month`, each row says whether it is due then. */
  async list(ctx: StationScopeContext, query: { month?: string; customerCode?: string }) {
    StationScope.require(ctx);
    const month = String(query.month ?? '').trim();
    if (month && !isBillingMonth(month)) {
      throw new BadRequestException('Choose a valid month.');
    }
    const customerCode = String(query.customerCode ?? '').trim().toUpperCase();
    const charges = (await this.chargeModel
      .find(StationScope.filter(customerCode ? { customerCode } : {}, ctx))
      .sort({ customerCode: 1, kind: 1, description: 1 })
      .lean()) as unknown as ChargeRow[];

    const codes = [...new Set(charges.map((charge) => charge.customerCode))];
    const customers = codes.length
      ? await this.customerModel
          .find(StationScope.filter({ customerCode: { $in: codes } }, ctx))
          .select('customerCode name currencyCode')
          .lean()
      : [];
    const customerByCode = new Map(
      customers.map((customer) => [String(customer.customerCode ?? '').toUpperCase(), customer]),
    );

    const items = charges.map((charge) => {
      const customer = customerByCode.get(charge.customerCode);
      return {
        ...charge,
        customerName: String(customer?.name ?? '').trim() || charge.customerCode,
        currencyCode: customer?.currencyCode === 'USD' ? 'USD' : 'INR',
        /** False when the airline is missing from Customers: it cannot be billed. */
        customerFound: Boolean(customer),
        billedAmount: otherChargeBilledAmount(charge),
        dueInMonth: month ? otherChargeDueInMonth(charge, month) : false,
      };
    });

    const due = items.filter((item) => item.dueInMonth);
    return successResponse({
      month: month || null,
      items,
      total: items.length,
      summary: {
        dueCount: due.length,
        dueAirlines: new Set(due.map((item) => item.customerCode)).size,
        dueINR: due
          .filter((item) => item.currencyCode === 'INR')
          .reduce((sum, item) => sum + item.billedAmount, 0),
        dueUSD: due
          .filter((item) => item.currencyCode === 'USD')
          .reduce((sum, item) => sum + item.billedAmount, 0),
      },
    });
  }

  async create(ctx: StationScopeContext, dto: CreateBillingOtherChargeDto, actor: BillingActor) {
    const stationCode = StationScope.require(ctx);
    const problem = otherChargeError(dto);
    if (problem) throw new BadRequestException(problem);
    const customerCode = dto.customerCode.trim().toUpperCase();
    const customer = await this.customerModel
      .findOne(StationScope.filter({ customerCode }, ctx))
      .select('_id')
      .lean();
    if (!customer) {
      throw new BadRequestException(
        `${customerCode} is not in Customers at this station. Add the airline there first.`,
      );
    }
    const recurring = dto.kind === 'recurring';
    const created = await this.chargeModel.create(
      StationScope.stampCreate(
        {
          customerCode,
          kind: dto.kind,
          description: dto.description.trim(),
          amount: dto.amount,
          quantity: recurring ? (dto.quantity && dto.quantity > 0 ? dto.quantity : 1) : 1,
          unit: recurring ? dto.unit?.trim() || 'Per Month' : 'Per Service',
          markupPercent: recurring ? 0 : (dto.markupPercent ?? 0),
          validFrom: new Date(dto.validFrom),
          validTo: recurring && dto.validTo ? new Date(dto.validTo) : undefined,
          reference: dto.reference?.trim() || undefined,
          active: dto.active !== false,
          billedMonths: [],
          createdByName: actor.userName,
        },
        ctx,
      ),
    );
    await this.audit(actor, stationCode, created._id, 'created', {
      customerCode,
      kind: dto.kind,
      description: created.description,
    });
    return successResponse(created.toObject());
  }

  async update(
    ctx: StationScopeContext,
    id: string,
    dto: UpdateBillingOtherChargeDto,
    actor: BillingActor,
  ) {
    const doc = await this.findOwned(ctx, id);
    const next = {
      kind: doc.kind,
      customerCode: doc.customerCode,
      description: dto.description ?? doc.description,
      amount: dto.amount ?? doc.amount,
      quantity: dto.quantity ?? doc.quantity,
      markupPercent: dto.markupPercent ?? doc.markupPercent,
      validFrom: dto.validFrom ?? doc.validFrom,
      validTo: dto.validTo !== undefined ? dto.validTo || undefined : doc.validTo,
    };
    const problem = otherChargeError(next);
    if (problem) throw new BadRequestException(problem);

    const billed = (doc.billedMonths ?? []).length > 0;
    if (doc.kind === 'disbursement' && billed) {
      const changesMoney =
        (dto.amount !== undefined && dto.amount !== doc.amount) ||
        (dto.markupPercent !== undefined && dto.markupPercent !== doc.markupPercent);
      if (changesMoney) {
        throw new ConflictException(
          'This disbursement is already on an invoice draft. Mark it as not billed before changing the amount.',
        );
      }
    }

    if (dto.description !== undefined) doc.description = dto.description.trim();
    if (dto.amount !== undefined) doc.amount = dto.amount;
    if (dto.reference !== undefined) doc.reference = dto.reference.trim() || undefined;
    if (dto.active !== undefined) doc.active = dto.active;
    if (dto.validFrom !== undefined) doc.validFrom = new Date(dto.validFrom);
    if (doc.kind === 'recurring') {
      if (dto.quantity !== undefined) doc.quantity = dto.quantity > 0 ? dto.quantity : 1;
      if (dto.unit !== undefined) doc.unit = dto.unit.trim() || 'Per Month';
      if (dto.validTo !== undefined) {
        if (dto.validTo) doc.validTo = new Date(dto.validTo);
        else doc.set('validTo', undefined);
      }
    } else if (dto.markupPercent !== undefined) {
      doc.markupPercent = dto.markupPercent;
    }
    await doc.save();
    await this.audit(actor, doc.stationCode, doc._id, 'updated', { fields: Object.keys(dto) });
    return successResponse(doc.toObject());
  }

  async remove(ctx: StationScopeContext, id: string, actor: BillingActor) {
    const doc = await this.findOwned(ctx, id);
    if ((doc.billedMonths ?? []).length > 0) {
      throw new ConflictException(
        'This charge is already on an invoice draft, so it is kept for the record. Turn it off instead.',
      );
    }
    await doc.deleteOne();
    await this.audit(actor, doc.stationCode, doc._id, 'deleted', {
      customerCode: doc.customerCode,
      description: doc.description,
    });
    return successResponse({ deleted: true });
  }

  /** Lets a month be billed again, after its invoice draft was deleted. */
  async markNotBilled(ctx: StationScopeContext, id: string, month: string, actor: BillingActor) {
    const doc = await this.findOwned(ctx, id);
    if (!(doc.billedMonths ?? []).includes(month)) {
      throw new BadRequestException('This charge is not marked as billed for that month.');
    }
    doc.billedMonths = doc.billedMonths.filter((value) => value !== month);
    doc.markModified('billedMonths');
    await doc.save();
    await this.audit(actor, doc.stationCode, doc._id, 'updated', { markedNotBilled: month });
    return successResponse(doc.toObject());
  }

  /**
   * Creates one custom invoice draft per airline for the charges due in `month`.
   * Each charge is claimed for the month before its draft is made, so two people
   * pressing the button together cannot bill it twice. One airline failing does
   * not stop the others.
   */
  async generate(ctx: StationScopeContext, dto: GenerateOtherChargesDto, actor: BillingActor) {
    StationScope.require(ctx);
    const month = dto.month;
    const customerCode = String(dto.customerCode ?? '').trim().toUpperCase();
    const charges = (await this.chargeModel
      .find(StationScope.filter({ active: true, ...(customerCode ? { customerCode } : {}) }, ctx))
      .sort({ customerCode: 1, kind: 1, description: 1 })
      .lean()) as unknown as ChargeRow[];
    const due = charges.filter((charge) => otherChargeDueInMonth(charge, month));
    if (due.length === 0) {
      throw new BadRequestException('No charge is due for that month.');
    }

    const byCustomer = new Map<string, ChargeRow[]>();
    for (const charge of due) {
      const list = byCustomer.get(charge.customerCode);
      if (list) list.push(charge);
      else byCustomer.set(charge.customerCode, [charge]);
    }

    const { from, to } = monthDayRange(month);
    const billed: Array<{ customerCode: string; charges: number; amount: number; draftIds: string[] }> = [];
    const failed: Array<{ customerCode: string; message: string }> = [];

    for (const [code, list] of byCustomer) {
      // Claim each charge for this month. A charge someone else just claimed is left out.
      const claimed: ChargeRow[] = [];
      for (const charge of list) {
        const claim = await this.chargeModel.updateOne(
          {
            _id: charge._id,
            billedMonths:
              charge.kind === 'disbursement' ? { $size: 0 } : { $ne: month },
          },
          { $addToSet: { billedMonths: month } },
        );
        if (claim.modifiedCount === 1) claimed.push(charge);
      }
      if (claimed.length === 0) continue;

      try {
        const result = await this.preparationService.submitCustomBilling(
          ctx,
          {
            customerCode: code,
            billingPeriodStart: from,
            billingPeriodEnd: to,
            concessionPercent: 0,
            lines: claimed.map((charge) => otherChargeInvoiceLine(charge)),
          },
          actor,
        );
        const data = (result as { data?: { created?: string[]; merged?: string[] } }).data ?? {};
        billed.push({
          customerCode: code,
          charges: claimed.length,
          amount: claimed.reduce((sum, charge) => sum + otherChargeBilledAmount(charge), 0),
          draftIds: [...(data.created ?? []), ...(data.merged ?? [])],
        });
      } catch (error) {
        // Nothing was drafted: release the claim so the month can be billed later.
        await this.chargeModel.updateMany(
          { _id: { $in: claimed.map((charge) => charge._id) } },
          { $pull: { billedMonths: month } },
        );
        failed.push({
          customerCode: code,
          message: error instanceof Error ? error.message : 'Could not create the invoice draft.',
        });
      }
    }

    if (billed.length === 0 && failed.length === 0) {
      throw new ConflictException('These charges were just billed by someone else.');
    }
    return successResponse({ month, billed, failed });
  }

  private async findOwned(ctx: StationScopeContext, id: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Charge not found');
    const doc = await this.chargeModel.findById(id);
    if (!doc) throw new NotFoundException('Charge not found');
    StationScope.assertOwnership(doc, ctx);
    return doc;
  }

  private async audit(
    actor: BillingActor,
    stationCode: string,
    entityId: unknown,
    action: 'created' | 'updated' | 'deleted',
    changes: Record<string, unknown>,
  ) {
    try {
      await this.auditEngine.log({
        entityType: 'other_charge',
        entityId: entityId as Types.ObjectId,
        action,
        userId: actor.userId,
        userName: actor.userName,
        actor,
        stationCode,
        changes,
      });
    } catch {
      // An audit failure must not undo a saved charge.
    }
  }
}
