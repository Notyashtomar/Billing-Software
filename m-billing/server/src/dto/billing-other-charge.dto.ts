import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { OTHER_CHARGE_KINDS, PAYMENT_MODES } from '../schemas/billing-other-charge.schema';

export class CreateBillingOtherChargeDto {
  @IsString()
  customerCode: string;

  @IsIn([...OTHER_CHARGE_KINDS])
  kind: 'recurring' | 'disbursement';

  @IsString()
  @MaxLength(200)
  description: string;

  @IsNumber()
  @Min(0)
  amount: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  quantity?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  unit?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  markupPercent?: number;

  @IsDateString()
  validFrom: string;

  @IsOptional()
  @IsDateString()
  validTo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateBillingOtherChargeDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  amount?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  quantity?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  unit?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  markupPercent?: number;

  @IsOptional()
  @IsDateString()
  validFrom?: string;

  /** Empty string clears the last date. */
  @IsOptional()
  @IsString()
  validTo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class GenerateOtherChargesDto {
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  month: string;

  /** Leave empty to bill every airline that has a charge due. */
  @IsOptional()
  @IsString()
  customerCode?: string;
}

export class OtherChargeMonthDto {
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  month: string;
}

export class CreateBillingPaymentDto {
  @IsString()
  invoiceId: string;

  @IsDateString()
  paidOn: string;

  @IsNumber()
  @Min(0)
  amount: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  tdsAmount?: number;

  @IsOptional()
  @IsIn([...PAYMENT_MODES])
  mode?: 'bank_transfer' | 'cheque' | 'cash' | 'adjustment' | 'other';

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}
