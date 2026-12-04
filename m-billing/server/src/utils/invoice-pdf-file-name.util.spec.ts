import { invoicePdfFileName, toCamelCaseFileStem } from './invoice-pdf-file-name.util';

describe('invoicePdfFileName', () => {
  it('names the file station, airline, service, month and year in camelCase', () => {
    expect(
      invoicePdfFileName({
        stationCode: 'DEL',
        customerName: 'Air Arabia',
        customerCode: 'G9',
        invoiceCategory: 'ADS',
        billingPeriodStart: new Date('2026-09-01T00:00:00.000Z'),
      }),
    ).toBe('delhiAirArabiaAdsSeptember2026.pdf');
  });

  it('uses the airline code when the airline name is missing', () => {
    expect(
      invoicePdfFileName({
        stationCode: 'MAA',
        customerCode: 'G9',
        invoiceCategory: 'BHS',
        billingPeriodStart: '2026-11-01',
      }),
    ).toBe('chennaiG9BhsNovember2026.pdf');
  });

  it('drops punctuation from the airline name', () => {
    expect(toCamelCaseFileStem(['Air India (Express)', 'RAF', 'May', '2026'])).toBe(
      'airIndiaExpressRafMay2026',
    );
  });
});
