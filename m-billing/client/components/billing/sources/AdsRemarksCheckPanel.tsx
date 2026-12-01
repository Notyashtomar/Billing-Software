'use client';

import type { BillingSourceRow } from '@/lib/billing-shared/billing-sources';

type Props = {
  flights: BillingSourceRow[];
  linesByFlightKey: ReadonlyMap<string, BillingSourceRow[]>;
  flightKey: (row: BillingSourceRow) => string;
  onClose: () => void;
};

function textOf(row: BillingSourceRow, ...keys: string[]): string {
  for (const key of keys) {
    const value = String(row.operationalData[key] ?? '').trim();
    if (value) return value;
  }
  return '';
}

/** Same hold wording the invoice uses for a pushback that did not move the aircraft. */
function pushbackHeld(row: BillingSourceRow): boolean {
  const names = [
    row.operationalData.equipment,
    row.operationalData.particular,
    row.operationalData.equipment_name,
    row.serviceCode,
  ]
    .map((value) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ''))
    .join(' ');
  if (!names.includes('PUSHBACK') && !names.includes('PBACK')) return false;
  const remark = textOf(row, 'remarks', 'Remarks').toLowerCase();
  return /kept\s+(?:in|on)\s+hold|\b(?:in|on)\s+hold\b|\bheld\b|occup\w*\s+and\s+hold/.test(remark);
}

/** Remarks of the selected ADS flights, including the flight remarks tab. */
export function AdsRemarksCheckPanel({ flights, linesByFlightKey, flightKey, onClose }: Props) {
  return (
    <section
      className="mb-4 rounded-xl border border-gray-200 bg-white shadow-sm"
      aria-label="Equipment remarks for the selected flights"
    >
      <div className="flex items-center justify-between gap-3 border-b border-gray-200 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-gray-900">Check remarks</h2>
          <p className="text-xs text-gray-500">
            {flights.length} selected flight{flights.length === 1 ? '' : 's'}. A pushback kept in
            hold is not charged.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
        >
          Close
        </button>
      </div>
      {flights.length === 0 ? (
        <p className="px-4 py-6 text-sm text-gray-500">Select one or more flights first.</p>
      ) : (
        <div className="max-h-[28rem] divide-y divide-gray-100 overflow-auto">
          {flights.map((flight) => {
            const lines = linesByFlightKey.get(flightKey(flight)) ?? [flight];
            const flightNote = textOf(flight, 'flightRemarks') || textOf(lines[0] ?? flight, 'flightRemarks');
            const flightNo = textOf(flight, 'flightNoEquipmentNo', 'flightNo') || '—';
            const serial = String(flight.sourceRef.serialNo ?? '').trim();
            return (
              <article key={flightKey(flight)} className="px-4 py-3">
                <h3 className="text-sm font-semibold text-gray-900">
                  {flightNo}
                  {serial ? <span className="ml-2 font-mono text-xs font-medium text-gray-500">{serial}</span> : null}
                  <span className="ml-2 text-xs font-normal text-gray-500">{flight.customerCode}</span>
                </h3>
                {flightNote ? (
                  <p className="mt-1 whitespace-pre-wrap text-xs text-gray-600">
                    <span className="font-medium text-gray-700">Remarks tab: </span>
                    {flightNote}
                  </p>
                ) : null}
                <table className="mt-2 w-full text-left text-xs">
                  <thead className="text-[11px] uppercase tracking-wide text-gray-400">
                    <tr>
                      <th className="py-1 pr-3 font-medium">Equipment</th>
                      <th className="py-1 pr-3 font-medium">Time</th>
                      <th className="py-1 font-medium">Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => {
                      const held = pushbackHeld(line);
                      const from = `${textOf(line, 'from_date')} ${textOf(line, 'from_time')}`.trim();
                      const to = `${textOf(line, 'to_date')} ${textOf(line, 'to_time')}`.trim();
                      return (
                        <tr key={String(line.sourceRef.usageRowId ?? line.serviceCode)} className="align-top">
                          <td className="py-1 pr-3 text-gray-800">
                            {textOf(line, 'equipment', 'particular', 'equipment_name') || line.serviceCode}
                          </td>
                          <td className="whitespace-nowrap py-1 pr-3 text-gray-500">
                            {from && to ? `${from} – ${to}` : textOf(line, 'usage_time') || '—'}
                          </td>
                          <td className={`py-1 ${held ? 'font-medium text-amber-800' : 'text-gray-700'}`}>
                            {textOf(line, 'remarks', 'Remarks') || '—'}
                            {held ? ' · not charged, kept in hold' : ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
