import {
  commercialCustomerCode,
  conditionalRoeForInvoiceCategory,
  shouldApplyUsdRoeToLineAmounts,
} from './billing-currency.util';

describe('commercialCustomerCode', () => {
  it('uses the primary contract customer for an additional code', () => {
    expect(
      commercialCustomerCode('MSF', {
        customerCode: 'MS',
        additionalCustomerCodes: ['MSF'],
      }),
    ).toBe('MS');
  });

  it('keeps the billed customer when they own the contract', () => {
    expect(
      commercialCustomerCode('MS', {
        customerCode: 'MS',
        additionalCustomerCodes: ['MSF'],
      }),
    ).toBe('MS');
  });
});

describe('conditionalRoeForInvoiceCategory', () => {
  it('uses the agreement rate only for the selected service', () => {
    const contract = {
      conditionalExchangeRates: [{ rate: 89, categories: ['ADS'] }],
    };
    expect(conditionalRoeForInvoiceCategory(contract, 'ADS')).toBe(89);
    expect(conditionalRoeForInvoiceCategory(contract, 'BHS')).toBeNull();
    expect(conditionalRoeForInvoiceCategory(contract, 'ads')).toBe(89);
  });

  it('reads a fixed ROE written in the contract clauses', () => {
    const contract = {
      clauses: [
        {
          body: 'It is also agreed the USD ROE be fixed at INR 89/USD.',
          appliesTo: ['all'],
        },
      ],
    };
    expect(conditionalRoeForInvoiceCategory(contract, 'ADS')).toBe(89);
    expect(conditionalRoeForInvoiceCategory(contract, 'BHS')).toBe(89);
  });
});
  it('skips ROE division for USD-native prep rows', () => {
    expect(
      shouldApplyUsdRoeToLineAmounts('USD', 'BHS', [
        { rateMatch: { currency: 'USD' } },
      ]),
    ).toBe(false);
  });

  it('divides when prep rows are priced in INR', () => {
    expect(
      shouldApplyUsdRoeToLineAmounts('USD', 'BHS', [
        { rateMatch: { currency: 'INR' } },
      ]),
    ).toBe(true);
  });

  it('never divides custom invoices', () => {
    expect(shouldApplyUsdRoeToLineAmounts('USD', 'CUSTOM', [])).toBe(false);
  });
});
