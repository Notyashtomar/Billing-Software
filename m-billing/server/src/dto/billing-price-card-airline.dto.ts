import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ArrayMinSize,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

const PRICE_CARD_HANDLING_TYPES = ['BHS', 'ADS', 'RAF'] as const;
type PriceCardHandlingType = (typeof PRICE_CARD_HANDLING_TYPES)[number];

export class CreateBillingPriceCardAirlineRowDto {
  @IsString()
  customerCode: string;

  @IsString()
  airlineName: string;

  @IsDateString()
  validFrom: string;

  @IsDateString()
  validTo: string;

  @IsOptional()
  @IsString()
  remarks?: string;

  @IsString()
  aircraftType: string;

  @IsEnum(['Dom', 'Int', 'Ta', 'DomCargo', 'IntCargo'])
  category: 'Dom' | 'Int' | 'Ta' | 'DomCargo' | 'IntCargo';

  @IsOptional()
  @IsNumber()
  price?: number;

  /** BHS only. Defaults to scheduled when omitted. */
  @IsOptional()
  @IsEnum(['scheduled', 'additional'])
  flightOperation?: 'scheduled' | 'additional';
}

export class BulkCreateBillingPriceCardAirlinesDto {
  @IsEnum(PRICE_CARD_HANDLING_TYPES)
  handlingType: PriceCardHandlingType;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateBillingPriceCardAirlineRowDto)
  rows: CreateBillingPriceCardAirlineRowDto[];
}

export class PriceCardRevisionOverrideDto {
  @IsString()
  id: string;

  @IsNumber()
  price: number;
}

/** Dated price revision for one airline's BHS price cards. */
export class RevisePriceCardsDto {
  @IsString()
  customerCode: string;

  /** YYYY-MM-DD. First day the new prices apply. */
  @IsDateString()
  effectiveDate: string;

  /** Percent change for every included row. Negative lowers the price. */
  @IsOptional()
  @IsNumber()
  percent?: number;

  /** New price typed for single rows. Wins over the percent. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PriceCardRevisionOverrideDto)
  overrides?: PriceCardRevisionOverrideDto[];

  /** Rows left out of the revision. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  excludeIds?: string[];
}

export class ListBillingPriceCardAirlinesQueryDto {
  @IsOptional()
  @IsEnum(PRICE_CARD_HANDLING_TYPES)
  handlingType?: PriceCardHandlingType;

  @IsOptional()
  @IsString()
  customerCode?: string;
}

export class PriceCardConditionalRateDto {
  @IsIn(['', 'T1', 'T2'])
  terminal: '' | 'T1' | 'T2';

  @IsIn(['Dom', 'Int'])
  category: 'Dom' | 'Int';

  @IsInt()
  @Min(1)
  fromCount: number;

  /** Empty means this flight count and above. */
  @IsOptional()
  @IsInt()
  @Min(1)
  toCount?: number | null;

  @IsNumber()
  @Min(0)
  price: number;
}

export class UpdateBillingPriceCardAirlineDto {
  @IsString()
  airlineName: string;

  @IsDateString()
  validFrom: string;

  @IsDateString()
  validTo: string;

  @IsOptional()
  @IsString()
  remarks?: string;

  @IsString()
  aircraftType: string;

  @IsEnum(['Dom', 'Int', 'Ta', 'DomCargo', 'IntCargo'])
  category: 'Dom' | 'Int' | 'Ta' | 'DomCargo' | 'IntCargo';

  @IsOptional()
  @IsNumber()
  price?: number;

  @IsOptional()
  @IsEnum(['scheduled', 'additional'])
  flightOperation?: 'scheduled' | 'additional';

  @IsOptional()
  @IsBoolean()
  incrementalFlightsActive?: boolean;

  @IsOptional()
  @IsNumber()
  incrementalPrice?: number;

  /**
   * Present only when the editor saved conditional bands.
   * Omitted leaves whatever is already stored on the card.
   */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PriceCardConditionalRateDto)
  conditionalRates?: PriceCardConditionalRateDto[];

  /** Omitted keeps the card on its one aircraft type. */
  @IsOptional()
  @IsIn(['single', 'multiple', 'contract'])
  aircraftScope?: 'single' | 'multiple' | 'contract';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  aircraftTypes?: string[];
}
