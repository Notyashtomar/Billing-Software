import { shouldFollowReplacementCustomer } from './invoice-contract-lookup.util';

describe('shouldFollowReplacementCustomer', () => {
  const priced = { adsEquipmentRules: [{ unitPriceUSD: 197 }] };
  const unpriced = { adsEquipmentRules: [{ serviceCode: 'ASU', unitPriceUSD: null }] };

  it('keeps a priced ADS contract when the replacement airline has no ADS price', () => {
    expect(
      shouldFollowReplacementCustomer({
        invoiceCategory: 'ADS',
        currentContract: priced,
        replacementContract: unpriced,
      }),
    ).toBe(false);
  });

  it('follows the replacement when that contract prices ADS', () => {
    expect(
      shouldFollowReplacementCustomer({
        invoiceCategory: 'ADS',
        currentContract: priced,
        replacementContract: priced,
      }),
    ).toBe(true);
  });

  it('still follows a customer change for BHS', () => {
    expect(
      shouldFollowReplacementCustomer({
        invoiceCategory: 'BHS',
        currentContract: priced,
        replacementContract: unpriced,
      }),
    ).toBe(true);
  });
});
