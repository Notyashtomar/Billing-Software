import {
  monthDayRange,
  monthOf,
  otherChargeBilledAmount,
  otherChargeBilledRate,
  otherChargeDueInMonth,
  otherChargeError,
  otherChargeInvoiceLine,
  type OtherChargeLike,
} from './other-charge.util';
import {
  creditDaysFromTerms,
  invoiceDueDate,
  invoiceReceivable,
  paymentError,
  settleInvoice,
} from './payment-interest.util';

describe('other charges', () => {
  const rent: OtherChargeLike = {
    kind: 'recurring',
    description: 'Office space rent',
    amount: 25000,
    quantity: 2,
    unit: 'Per Month',
    validFrom: '2026-04-01',
    validTo: '2026-09-30',
    billedMonths: ['2026-04'],
  };
  const courier: OtherChargeLike = {
    kind: 'disbursement',
    description: 'Courier of flight documents',
    amount: 1000,
    markupPercent: 10,
    validFrom: '2026-08-14',
    reference: 'V-221',
    billedMonths: [],
  };

  it('reads months and month ends', () => {
    expect(monthOf('2026-08-14')).toBe('2026-08');
    expect(monthOf(new Date('2026-12-31T00:00:00.000Z'))).toBe('2026-12');
    expect(monthOf('nonsense')).toBe('');
    expect(monthDayRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthDayRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthDayRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('bills a monthly charge every month in its dates, once each', () => {
    expect(otherChargeDueInMonth(rent, '2026-03')).toBe(false);
    expect(otherChargeDueInMonth(rent, '2026-04')).toBe(false); // already billed
    expect(otherChargeDueInMonth(rent, '2026-05')).toBe(true);
    expect(otherChargeDueInMonth(rent, '2026-09')).toBe(true);
    expect(otherChargeDueInMonth(rent, '2026-10')).toBe(false);
    expect(otherChargeDueInMonth({ ...rent, validTo: null }, '2030-01')).toBe(true);
    expect(otherChargeDueInMonth({ ...rent, active: false }, '2026-05')).toBe(false);
    expect(otherChargeDueInMonth(rent, 'May 2026')).toBe(false);
  });

  it('bills a disbursement once, in its month or a later one', () => {
    expect(otherChargeDueInMonth(courier, '2026-07')).toBe(false);
    expect(otherChargeDueInMonth(courier, '2026-08')).toBe(true);
    expect(otherChargeDueInMonth(courier, '2026-10')).toBe(true);
    expect(otherChargeDueInMonth({ ...courier, billedMonths: ['2026-08'] }, '2026-10')).toBe(false);
  });

  it('prices a monthly charge at amount times quantity', () => {
    expect(otherChargeBilledRate(rent)).toBe(25000);
    expect(otherChargeBilledAmount(rent)).toBe(50000);
    expect(otherChargeInvoiceLine(rent)).toEqual({
      particular: 'Office space rent',
      used: 2,
      charged: 2,
      unit: 'Per Month',
      ratePerUnit: 25000,
    });
  });

  it('prices a disbursement at cost plus the handling percent', () => {
    expect(otherChargeBilledRate(courier)).toBe(1100);
    expect(otherChargeBilledAmount(courier)).toBe(1100);
    expect(otherChargeInvoiceLine(courier)).toEqual({
      particular: 'Disbursement - Courier of flight documents (ref V-221, cost 1000 + 10% handling)',
      used: 1,
      charged: 1,
      unit: 'Per Service',
      ratePerUnit: 1100,
    });
    expect(otherChargeBilledRate({ ...courier, markupPercent: 0 })).toBe(1000);
    expect(otherChargeInvoiceLine({ ...courier, markupPercent: 0, reference: '' }).particular).toBe(
      'Disbursement - Courier of flight documents (at cost)',
    );
    expect(otherChargeBilledRate({ ...courier, amount: 333.33, markupPercent: 12.5 })).toBe(375);
  });

  it('names what is wrong with a charge', () => {
    const ok = {
      kind: 'recurring',
      customerCode: 'EK',
      description: 'Rent',
      amount: 100,
      validFrom: '2026-04-01',
    };
    expect(otherChargeError(ok)).toBeNull();
    expect(otherChargeError({ ...ok, kind: 'x' })).toMatch(/monthly charge or disbursement/);
    expect(otherChargeError({ ...ok, customerCode: ' ' })).toMatch(/airline/);
    expect(otherChargeError({ ...ok, description: '' })).toMatch(/what the charge is for/);
    expect(otherChargeError({ ...ok, amount: 0 })).toMatch(/amount above 0/);
    expect(otherChargeError({ ...ok, validFrom: '' })).toMatch(/month the charge starts/);
    expect(otherChargeError({ ...ok, validTo: '2026-03-01' })).toMatch(/cannot be before/);
    expect(otherChargeError({ ...ok, quantity: 0 })).toMatch(/quantity above 0/);
    expect(otherChargeError({ ...ok, kind: 'disbursement', markupPercent: 150 })).toMatch(/0 to 100/);
    expect(otherChargeError({ ...ok, kind: 'disbursement', validFrom: '' })).toMatch(/date of the expense/);
  });
});

describe('payments and interest', () => {
  it('reads what is owed and in which currency', () => {
    expect(invoiceReceivable({ currencyCode: 'INR', totalInclTax: 118000 })).toEqual({
      amount: 118000,
      currency: 'INR',
    });
    // A dollar invoice with rupee tax is receivable in rupees.
    expect(invoiceReceivable({ currencyCode: 'USD', totalInclTax: 98000 }).currency).toBe('INR');
    expect(
      invoiceReceivable({ currencyCode: 'USD', totalReceivableInUsd: true, totalInclTax: 1180.5 }),
    ).toEqual({ amount: 1180.5, currency: 'USD' });
  });

  it('works out the due date', () => {
    expect(creditDaysFromTerms('30 DAYS')).toBe(30);
    expect(creditDaysFromTerms('NET15')).toBe(15);
    expect(creditDaysFromTerms('')).toBeNull();
    expect(creditDaysFromTerms('IMMEDIATE')).toBeNull();
    expect(invoiceDueDate({ documentDate: '2026-09-30' }, 30)?.toISOString().slice(0, 10)).toBe(
      '2026-10-30',
    );
    expect(
      invoiceDueDate({ documentDate: '2026-09-30', dueDate: '2026-10-07' }, 30)
        ?.toISOString()
        .slice(0, 10),
    ).toBe('2026-10-07');
    expect(invoiceDueDate({}, 30)).toBeNull();
  });

  const base = { total: 100000, dueDate: '2026-10-30', ratePercent: 18 };

  it('an invoice that is not due yet has no interest', () => {
    expect(settleInvoice({ ...base, payments: [], asOf: '2026-10-30' })).toEqual({
      received: 0,
      tds: 0,
      outstanding: 100000,
      overpaid: 0,
      daysOverdue: 0,
      interest: 0,
      status: 'unpaid',
    });
  });

  it('charges interest on the unpaid amount for each day past the due date', () => {
    const result = settleInvoice({ ...base, payments: [], asOf: '2026-11-29' });
    expect(result.daysOverdue).toBe(30);
    // 100000 x 18% x 30 / 365
    expect(result.interest).toBe(1479.45);
    expect(result.status).toBe('unpaid');
  });

  it('a part payment lowers the balance that carries interest', () => {
    const result = settleInvoice({
      ...base,
      payments: [{ paidOn: '2026-11-09', amount: 60000 }],
      asOf: '2026-11-29',
    });
    // 100000 for 10 days, then 40000 for 20 days.
    expect(result.interest).toBe(887.67);
    expect(result.outstanding).toBe(40000);
    expect(result.daysOverdue).toBe(30);
    expect(result.status).toBe('part_paid');
  });

  it('paid on time: no interest, even when checked much later', () => {
    const result = settleInvoice({
      ...base,
      payments: [{ paidOn: '2026-10-20', amount: 90000, tdsAmount: 10000 }],
      asOf: '2027-03-01',
    });
    expect(result).toMatchObject({
      received: 90000,
      tds: 10000,
      outstanding: 0,
      daysOverdue: 0,
      interest: 0,
      status: 'paid',
    });
  });

  it('paid late in full: interest stops on the payment date', () => {
    const result = settleInvoice({
      ...base,
      payments: [{ paidOn: '2026-11-09', amount: 100000 }],
      asOf: '2027-03-01',
    });
    // 100000 x 18% x 10 / 365
    expect(result.interest).toBe(493.15);
    expect(result.outstanding).toBe(0);
    expect(result.daysOverdue).toBe(0);
    expect(result.status).toBe('paid');
  });

  it('a zero rate or a missing due date gives no interest', () => {
    expect(settleInvoice({ ...base, ratePercent: 0, payments: [], asOf: '2026-12-30' }).interest).toBe(0);
    expect(
      settleInvoice({ total: 100000, dueDate: null, ratePercent: 18, payments: [], asOf: '2026-12-30' }),
    ).toMatchObject({ interest: 0, daysOverdue: 0, outstanding: 100000 });
  });

  it('reports an overpayment and never a negative balance', () => {
    const result = settleInvoice({
      ...base,
      payments: [{ paidOn: '2026-10-10', amount: 100500 }],
      asOf: '2026-12-30',
    });
    expect(result.outstanding).toBe(0);
    expect(result.overpaid).toBe(500);
  });

  it('names what is wrong with a payment', () => {
    expect(paymentError({ amount: 500, paidOn: '2026-10-10', outstanding: 1000 })).toBeNull();
    expect(paymentError({ amount: 0, tdsAmount: 100, paidOn: '2026-10-10', outstanding: 1000 })).toBeNull();
    expect(paymentError({ amount: -5, paidOn: '2026-10-10' })).toMatch(/amount received/);
    expect(paymentError({ amount: 0, paidOn: '2026-10-10' })).toMatch(/amount received or a TDS/);
    expect(paymentError({ amount: 5, paidOn: '' })).toMatch(/date the payment/);
    expect(paymentError({ amount: 5, paidOn: '2999-01-01' })).toMatch(/future/);
    expect(paymentError({ amount: 900, tdsAmount: 200, paidOn: '2026-10-10', outstanding: 1000 })).toMatch(
      /more than/,
    );
  });
});
