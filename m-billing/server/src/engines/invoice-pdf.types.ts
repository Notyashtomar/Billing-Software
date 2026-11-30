export interface InvoicePdfCompanyBlock {
  name: string;
  addressLines: string[];
  gstin?: string;
  cin?: string;
  phone?: string;
  pan?: string;
  /** Our MSME / Udyam number (from Airport setup). */
  msme?: string;
}

export interface InvoicePdfBillToBlock {
  name: string;
  addressLines: string[];
  /** Printed in its own box under the first bill-to address. */
  secondaryAddressLines?: string[];
  gstin?: string;
  pan?: string;
  vat?: string;
  stateCode?: string;
  /** Customer's MSME / Udyam number. */
  msme?: string;
}

export interface InvoicePdfBankDetails {
  bankName?: string;
  branchAddress?: string;
  beneficiaryName?: string;
  accountNumber?: string;
  swiftCode?: string;
  ifscCode?: string;
  micr?: string;
  /** PAN shown in the bank block; the builder falls back to the company PAN. */
  beneficiaryPan?: string;
  /** Printed only when this airline pays through an intermediary account. */
  intermediaryBankName?: string;
  intermediaryBranchAddress?: string;
  intermediaryBeneficiaryName?: string;
  intermediaryAccountNumber?: string;
  intermediarySwiftCode?: string;
  intermediaryIfscCode?: string;
}

export interface InvoicePdfContactRow {
  location: string;
  name: string;
  position: string;
  phone: string;
  email: string;
}

export interface InvoicePdfLineInput {
  lineNo: number;
  description: string;
  used?: number;
  charged: number;
  aircraftType?: string;
  uom: string;
  unitPrice: number;
  /** Line amount excluding tax in invoice currency */
  amount: number;
  amountUsd?: number;
  amountInr?: number;
  serviceCode?: string;
  sacCode?: string;
}

export interface InvoicePdfInput {
  title: string;
  irn?: string;
  /** GST portal signed QR payload. Printed as a scannable code. */
  signedQr?: string;
  /** Customer-specific Terms & Conditions; when set, replaces the station terms template. */
  termsOverride?: string[];
  company: InvoicePdfCompanyBlock;
  invoiceNumber: string;
  invoiceDate: string;
  billTo: InvoicePdfBillToBlock;
  serviceDescription?: string;
  serviceTableTitle?: string;
  flightCategory?: string;
  billingPeriodLabel: string;
  serviceStation: string;
  placeOfSupply?: string;
  state?: string;
  sacCode?: string;
  serviceCode?: string;
  currencyCode: string;
  exchangeRate?: number;
  /** USD invoice with an INR column. Existing one-currency layouts stay unchanged. */
  dualCurrencyLayout?: boolean;
  lines: InvoicePdfLineInput[];
  subtotalExclTax: number;
  subtotalUsd?: number;
  subtotalInr?: number;
  concessionFeePercent?: number;
  concessionFeeAmount: number;
  concessionFeeUsd?: number;
  concessionFeeInr?: number;
  grossAmount: number;
  grossAmountUsd?: number;
  grossAmountInr?: number;
  cgstPercent?: number;
  cgstAmount: number;
  cgstUsd?: number;
  cgstInr?: number;
  sgstPercent?: number;
  sgstAmount: number;
  sgstUsd?: number;
  sgstInr?: number;
  igstPercent?: number;
  igstAmount: number;
  totalInclTax: number;
  totalReceivableUsd?: number;
  totalReceivableInr?: number;
  amountInWords: string;
  amountInWordsUsd?: string;
  amountInWordsInr?: string;
  bankDetails?: InvoicePdfBankDetails;
  hasAnnexures?: boolean;
}

export interface InvoicePdfSnapshot {
  format: 'pdf';
  pdfBase64: string;
  pageCount: number;
  generatedAt: string;
  plainText?: string;
}
