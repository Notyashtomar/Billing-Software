import {
  PREPARATION_MULTI_LINE_SOURCE_TYPES,
  mergePreparationStatusCounts,
} from './preparation-status-counts';

describe('mergePreparationStatusCounts', () => {
  const statuses = ['pending', 'validation_error', 'ready_for_invoice'] as const;

  it('adds single-line rows and collapsed flight rows without dropping a status', () => {
    expect(
      mergePreparationStatusCounts(
        [
          { pending: 3, validation_error: 1 },
          { pending: 2, ready_for_invoice: 4 },
        ],
        statuses,
      ),
    ).toEqual({
      pending: 5,
      validation_error: 1,
      ready_for_invoice: 4,
    });
  });

  it('keeps the multi-line source types that must be collapsed by flight', () => {
    expect(PREPARATION_MULTI_LINE_SOURCE_TYPES).toEqual(['ads', 'equipment', 'manpower']);
  });
});
