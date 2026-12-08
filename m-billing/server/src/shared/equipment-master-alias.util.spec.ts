import { pickAdsContractRateCard } from './equipment-master-alias.util';

const catalog = [
  { itemNo: 'GPU', description: 'Ground Power Unit' },
  { itemNo: 'GPU-140KV', description: 'Ground Power Unit-140 KV' },
  { itemNo: 'GPU-NB', description: 'Ground Power Unit (NB)' },
  { itemNo: 'GPU-180KV', description: 'Ground Power Unit-180KV' },
  { itemNo: 'LDL', description: 'Lower Deck Loader' },
];

const onDate = {
  validFrom: new Date('2026-03-01'),
  validTo: new Date('2027-02-28'),
  contractId: 'lh',
  billingScope: 'exclusive',
  currency: 'INR',
  uom: 'Per Hour',
};

describe('pickAdsContractRateCard', () => {
  it('prices Ground Power Unit - 140KV from the contract GPU rate card', () => {
    const card = pickAdsContractRateCard({
      labels: ['Ground Power Unit - 140kv'],
      aircraftType: 'A380-800',
      billingDate: new Date('2026-09-15'),
      contractId: 'lh',
      billingCurrency: 'INR',
      catalog,
      cards: [
        {
          ...onDate,
          serviceCode: 'Scheduled - Equipment - GPU-NB',
          aircraftType: 'A380',
          unitPriceINR: 7428.6,
        },
        {
          ...onDate,
          serviceCode: 'Scheduled - Equipment - GPU-180KV',
          aircraftType: 'A380',
          unitPriceINR: 9000,
          validFrom: new Date('2026-06-01'),
        },
      ],
    });
    expect(card?.unitPriceINR).toBe(7428.6);
    expect(card?.serviceCode).toContain('GPU-NB');
  });

  it('does not use another aircraft type price', () => {
    const card = pickAdsContractRateCard({
      labels: ['GPU'],
      aircraftType: 'B787-900',
      billingDate: new Date('2026-09-15'),
      contractId: 'lh',
      billingCurrency: 'INR',
      catalog,
      cards: [
        {
          ...onDate,
          serviceCode: 'Scheduled - Equipment - GPU-NB',
          aircraftType: 'A380',
          unitPriceINR: 7428.6,
        },
      ],
    });
    expect(card).toBeNull();
  });

  it('connects a short master code to its description', () => {
    const card = pickAdsContractRateCard({
      labels: ['LDL'],
      aircraftType: 'A330',
      billingDate: new Date('2026-09-15'),
      contractId: 'lh',
      billingCurrency: 'INR',
      catalog,
      cards: [
        {
          ...onDate,
          serviceCode: 'Lower Deck Loader',
          aircraftType: 'A330',
          unitPriceINR: 1200,
        },
      ],
    });
    expect(card?.unitPriceINR).toBe(1200);
  });
});
