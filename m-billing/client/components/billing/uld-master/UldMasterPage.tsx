'use client';

import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { BillingPageHeader } from '../BillingLayout';
import { billingUi } from '../billingUi';
import { useBillingWorkspaceIdentity } from '@/lib/billing-workspace/store';
import { UldAirlineServiceDialog } from './UldAirlineServiceDialog';
import { groupTypes, ULD_SERVICE_GROUPS, type UldAirlineRecord } from './uldServiceCatalog';

const COLUMN_COUNT = 8;
const head = `${billingUi.tableHeadCell} !px-2.5 !py-2.5 whitespace-normal normal-case tracking-normal`;
const cell = `${billingUi.tableCell} !px-2.5 !py-2.5`;

function ServiceCell({ row, groupId }: { row: UldAirlineRecord; groupId: string }) {
  const group = ULD_SERVICE_GROUPS.find((item) => item.id === groupId);
  const types = group ? groupTypes(group) : null;
  if (types) {
    const blocks = types
      .map((type) => ({
        type,
        codes: type.options.filter((code) => row.services.some((service) => service.groupId === type.id && service.code === code)),
        saved: (row.groups ?? []).find((item) => item.groupId === type.id),
      }))
      .filter((block) => block.codes.length > 0);
    return (
      <td className={`${cell} align-top`}>
        {blocks.length === 0 ? (
          <span className="text-[color:var(--billing-text-muted)]">—</span>
        ) : (
          <div className="space-y-2">
            {blocks.map((block) => {
              const currency = block.saved?.currency === 'USD' ? 'USD' : 'INR';
              return (
                <div key={block.type.id}>
                  <p className="text-[11px] font-semibold text-[color:var(--billing-heading)]">{block.type.label}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {block.codes.map((code) => (
                      <span
                        key={code}
                        className="inline-flex rounded-md bg-[color:var(--billing-primary-soft)] px-1.5 py-0.5 text-[11px] font-semibold leading-4 text-[color:var(--billing-primary)]"
                      >
                        {code}
                      </span>
                    ))}
                  </div>
                  <p className="mt-1 text-[11px] leading-4 text-[color:var(--billing-text-muted)]">
                    Rate{' '}
                    <span className="font-semibold text-[color:var(--billing-heading)]">
                      {block.saved?.rate == null ? '—' : `${currency} ${block.saved.rate}`}
                    </span>
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </td>
    );
  }
  const codes = codesFor(row, groupId);
  const saved = (row.groups ?? []).find((group) => group.groupId === groupId);
  const rate = saved?.rate;
  const currency = saved?.currency === 'USD' ? 'USD' : 'INR';
  return (
    <td className={`${cell} align-top`}>
      {codes.length === 0 ? (
        <span className="text-[color:var(--billing-text-muted)]">—</span>
      ) : (
        <>
          <div className="flex flex-wrap gap-1">
            {codes.map((code) => (
              <span
                key={code}
                className="inline-flex rounded-md bg-[color:var(--billing-primary-soft)] px-1.5 py-0.5 text-[11px] font-semibold leading-4 text-[color:var(--billing-primary)]"
              >
                {code}
              </span>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] leading-4 text-[color:var(--billing-text-muted)]">
            Rate{' '}
            <span className="font-semibold text-[color:var(--billing-heading)]">
              {rate == null ? '—' : `${currency} ${rate}`}
            </span>
          </p>
        </>
      )}
    </td>
  );
}

function codesFor(row: UldAirlineRecord, groupId: string): string[] {
  const group = ULD_SERVICE_GROUPS.find((item) => item.id === groupId);
  const selected = new Set(row.services.filter((service) => service.groupId === groupId).map((service) => service.code));
  return (group?.options ?? []).filter((code) => selected.has(code));
}

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { message?: string } | null;
  return body?.message || 'Could not save the airline services.';
}

export function UldMasterPage() {
  const stationCode = useBillingWorkspaceIdentity()?.stationCode?.trim().toUpperCase() ?? '';
  const [rows, setRows] = useState<UldAirlineRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<UldAirlineRecord | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!stationCode) {
      setRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/uld-master/airlines?stationCode=${encodeURIComponent(stationCode)}`, {
        credentials: 'same-origin',
      });
      if (!res.ok) throw new Error(await readError(res));
      const body = (await res.json()) as { data?: UldAirlineRecord[] };
      setRows(body.data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load airline ULD services.');
    } finally {
      setLoading(false);
    }
  }, [stationCode]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (record: UldAirlineRecord) => {
    if (!stationCode) throw new Error('Choose a station first.');
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/uld-master/airlines', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationCode, ...record }),
      });
      if (!res.ok) throw new Error(await readError(res));
      setFormOpen(false);
      setEditing(null);
      setNotice(`Saved ULD services for ${record.airlineCode}.`);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const remove = async (record: UldAirlineRecord) => {
    if (!stationCode) return;
    if (!window.confirm(`Remove ULD services for ${record.airlineCode}?`)) return;
    setError('');
    try {
      const res = await fetch(
        `/api/uld-master/airlines/${encodeURIComponent(record.airlineCode)}?stationCode=${encodeURIComponent(stationCode)}`,
        { method: 'DELETE', credentials: 'same-origin' },
      );
      if (!res.ok) throw new Error(await readError(res));
      setNotice(`Removed ULD services for ${record.airlineCode}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove the airline services.');
    }
  };

  return (
    <div className="min-w-0">
      <BillingPageHeader
        title="ULD Master"
        description="ULD types each airline takes. Complimentary parking is for Containers only."
        actions={
          <button
            type="button"
            className={billingUi.btnPrimary}
            onClick={() => {
              setEditing(null);
              setNotice('');
              setFormOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden />
            Airline services
          </button>
        }
      />

      {notice ? <p className={`${billingUi.alertSuccess} mb-3`}>{notice}</p> : null}
      {error ? <p className={`${billingUi.alertDanger} mb-3`}>{error}</p> : null}

      <div className={billingUi.tableWrap}>
          <table
            className={billingUi.table}
            style={{ width: '100%', minWidth: 0, tableLayout: 'fixed' }}
          >
            <colgroup>
              <col style={{ width: '12%' }} />
              <col style={{ width: '13%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '10%' }} />
              <col style={{ width: '17%' }} />
              <col style={{ width: '10%' }} />
              <col style={{ width: '15%' }} />
              <col style={{ width: '11%' }} />
            </colgroup>
            <thead>
              <tr className="border-b border-[color:var(--billing-border)] bg-[color:var(--billing-surface-muted)]">
                <th className={head}>Airline</th>
                <th className={head}>Containers</th>
                <th className={head}>Complimentary parking</th>
                <th className={head}>Parking per flight</th>
                <th className={head}>Pallets</th>
                <th className={head}>PLA</th>
                <th className={head}>COLSE</th>
                <th className={head}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td className={billingUi.tableEmpty} colSpan={COLUMN_COUNT}>
                    Loading airline services…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td className={billingUi.tableEmpty} colSpan={COLUMN_COUNT}>
                    {stationCode
                      ? 'No airline ULD services yet. Use Airline services to add the types an airline takes.'
                      : 'Open this page from a station so airline services can be saved.'}
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const containers = codesFor(row, 'containers');
                  const parking = (row.groups ?? []).find((group) => group.groupId === 'containers');
                  const complimentary = containers.length > 0 && parking?.complimentaryParking === true;
                  return (
                    <tr key={row.airlineCode} className="border-b border-[color:var(--billing-border)] last:border-0">
                      <td className={`${cell} align-top`}>
                        <div className="font-semibold text-[color:var(--billing-heading)]">{row.airlineCode}</div>
                        {row.airlineName ? (
                          <div className="mt-0.5 text-xs text-[color:var(--billing-text-muted)]">{row.airlineName}</div>
                        ) : null}
                      </td>
                      <ServiceCell row={row} groupId="containers" />
                      <td className={`${cell} align-top`}>
                        {containers.length === 0 ? '—' : complimentary ? 'Yes' : 'No'}
                      </td>
                      <td className={`${cell} align-top`}>
                        {complimentary ? parking?.complimentaryPerFlight ?? 0 : '—'}
                      </td>
                      <ServiceCell row={row} groupId="pallets" />
                      <ServiceCell row={row} groupId="ld11" />
                      <ServiceCell row={row} groupId="colse" />
                      <td className={`${cell} align-top`}>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            className={billingUi.iconAction}
                            aria-label={`Edit ${row.airlineCode}`}
                            onClick={() => {
                              setEditing(row);
                              setNotice('');
                              setFormOpen(true);
                            }}
                          >
                            <Pencil className="h-4 w-4" aria-hidden />
                          </button>
                          <button
                            type="button"
                            className={billingUi.iconDanger}
                            aria-label={`Remove ${row.airlineCode}`}
                            onClick={() => void remove(row)}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
      </div>

      <UldAirlineServiceDialog
        open={formOpen}
        record={editing}
        saving={saving}
        onOpenChange={setFormOpen}
        onSave={save}
      />
    </div>
  );
}
