/** Single MongoDB collection for all native billing documents. */
export const BILLING_COLLECTION = 'billing';

/** Discriminator values stored in `docType` on each document. */
export const BillingDocType = {
  Customer: 'customer',
  ServiceCatalog: 'service_catalog',
  Contract: 'contract',
  RateCard: 'rate_card',
  PriceCardAirline: 'price_card_airline',
  RafAdhocRate: 'raf_adhoc_rate',
  TaxRule: 'tax_rule',
  ExchangeRate: 'exchange_rate',
  Sequence: 'sequence',
  Settings: 'settings',
  PreparationRecord: 'preparation_record',
  InvoiceHeader: 'invoice_header',
  InvoiceLine: 'invoice_line',
  BackingSheet: 'backing_sheet',
  CreditMemo: 'credit_memo',
  Report: 'report',
  Export: 'export',
  AuditLog: 'audit_log',
  BcBaseline: 'bc_baseline',
  ParallelRunSnapshot: 'parallel_run_snapshot',
  BcDecommissionRecord: 'bc_decommission_record',
  KycCase: 'kyc_case',
  AircraftMaster: 'aircraft_master',
  EquipmentMaster: 'equipment_master',
  UldSheet: 'uld_sheet',
  /** Station excess-baggage / ancillary collection register for one airline-month. */
  EbcCollection: 'ebc_collection',
  /** AERA ground-handling tariff order (ceiling rates) for a station. */
  AeraTariff: 'aera_tariff',
  /** Monthly fixed charge or one-off disbursement billed to an airline. */
  OtherCharge: 'other_charge',
  /** Money received against an issued invoice. */
  Payment: 'payment',
} as const;

export type BillingDocTypeValue = (typeof BillingDocType)[keyof typeof BillingDocType];
