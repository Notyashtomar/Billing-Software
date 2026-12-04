/**
 * Canonical billing app nav links — keep Navbar billing chrome tabs in sync.
 */

export type BillingAppNavLink = {
  href: string;
  label: string;
};

export const BILLING_MASTER_NAV: readonly BillingAppNavLink[] = [
  { href: '/billing/aera-tariff', label: 'AERA Tariff' },
  { href: '/billing/aircraft-master', label: 'Aircraft Master' },
  { href: '/billing/settings', label: 'Airport Setup' },
  { href: '/billing/contracts', label: 'Contracts' },
  { href: '/billing/customers', label: 'Customers' },
  { href: '/billing/equipment-master', label: 'Equipment Master' },
  { href: '/billing/rate-cards', label: 'Rate cards' },
  { href: '/billing/rate-cards/revision', label: 'Price revision' },
  { href: '/billing/conversion-rates', label: 'ROE Master' },
  { href: '/billing/royalty-setup', label: 'Royalty Setup' },
];

export const BILLING_WORKFLOW_NAV: readonly BillingAppNavLink[] = [
  { href: '/billing/preparation', label: 'Preparation' },
  { href: '/billing/invoice-drafts', label: 'Invoice drafts' },
  { href: '/billing/review', label: 'Review' },
  { href: '/billing/invoices', label: 'Invoices' },
  { href: '/billing/invoices/payments', label: 'Payments' },
];

export const BILLING_SOURCES_NAV: readonly BillingAppNavLink[] = [
  { href: '/billing/scheduled-flights', label: 'BHS' },
  { href: '/billing/ads', label: 'ADS' },
  { href: '/billing/ads/unbilled', label: 'ADS unbilled' },
  { href: '/billing/raf', label: 'RAF' },
  { href: '/billing/uld', label: 'ULD' },
  { href: '/billing/ebc', label: 'EBC' },
  { href: '/billing/oth', label: 'Other charges' },
];

/** Hidden from the billing chrome. Pages stay reachable by URL. */
export const BILLING_OTHERS_NAV: readonly BillingAppNavLink[] = [];

/** Hidden from the billing chrome. Pages stay reachable by URL. */
export const BILLING_INSIGHTS_NAV: readonly BillingAppNavLink[] = [];
