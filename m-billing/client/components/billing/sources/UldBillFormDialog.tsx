'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useBillingWorkspaceIdentity } from '@/lib/billing-workspace';
import { billingUi } from '../billingUi';
import type { UldAirlineRecord } from '../uld-master/uldServiceCatalog';
import { MonthFilter } from './UldMonthFilter';
import {
  airlinesForMonth,
  downloadUldBillTemplate,
  parseUldBillWorkbook,
  templateAirlinesFromMaster,
  type UldImportedAirline,
} from './uldBillWorkbook';

const WORKBOOK_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
]);

function isWorkbook(file: File): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.xlsx') || name.endsWith('.xls') || WORKBOOK_TYPES.has(file.type);
}

export function UldBillFormDialog({
  open,
  month,
  onMonthChange,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  month: string;
  onMonthChange: (next: string) => void;
  onOpenChange: (open: boolean) => void;
  onCreated: (result: { summary: string; airlines: UldImportedAirline[] }) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const fileFieldId = useId();
  const stationCode = useBillingWorkspaceIdentity()?.stationCode?.trim().toUpperCase() ?? '';
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setError('');
    if (fileRef.current) fileRef.current.value = '';
  }, [open]);

  const chooseFile = (next: File | null) => {
    if (!next) {
      setFile(null);
      return;
    }
    if (!isWorkbook(next)) {
      setFile(null);
      setError('Import an Excel workbook (.xlsx or .xls).');
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    setError('');
    setFile(next);
  };

  const downloadTemplate = async () => {
    if (!/^\d{4}-\d{2}$/.test(month)) {
      setError('Choose the month this bill is for.');
      return;
    }
    if (!stationCode) {
      setError('Open this page from a station before downloading the template.');
      return;
    }
    setDownloading(true);
    setError('');
    try {
      const res = await fetch(`/api/uld-master/airlines?stationCode=${encodeURIComponent(stationCode)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) {
        setError('Could not load the airlines saved for this station.');
        return;
      }
      const body = (await res.json()) as { data?: UldAirlineRecord[] };
      const airlines = templateAirlinesFromMaster(body.data ?? []);
      if (airlines.length === 0) {
        setError('Save the station’s airlines in ULD Master before downloading the template.');
        return;
      }
      await downloadUldBillTemplate(month, airlines);
    } catch {
      setError('Could not download the template.');
    } finally {
      setDownloading(false);
    }
  };

  const createBill = async () => {
    if (!/^\d{4}-\d{2}$/.test(month)) {
      setError('Choose the month this bill is for.');
      return;
    }
    if (!file) {
      setError('Import the workbook for that month.');
      return;
    }
    if (!stationCode) {
      setError('Open this page from a station before importing the workbook.');
      return;
    }
    setReading(true);
    setError('');
    try {
      const imported = await parseUldBillWorkbook(file);
      const airlines = airlinesForMonth(imported.airlines, month);
      if (airlines.length === 0) {
        setError(imported.warnings[0] ?? 'This workbook has no dated rows for the selected month.');
        return;
      }
      const res = await fetch('/api/uld-master/bills', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          stationCode,
          month,
          airlines: airlines.map((airline) => ({
            code: airline.code,
            name: airline.name,
            days: airline.days.map((day) => ({
              date: day.date,
              flights: day.flights,
              groups: day.groups,
            })),
          })),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message || 'Could not save the imported workbook.');
        return;
      }
      const [year, monthNumber] = month.split('-').map(Number);
      const monthLabel = new Date(Date.UTC(year, monthNumber - 1, 1)).toLocaleDateString('en-GB', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      });
      const airlineCount = airlines.length;
      const warning = imported.warnings.length ? ` ${imported.warnings[0]}` : '';
      onCreated({
        summary: `Imported ${airlineCount} airline${airlineCount === 1 ? '' : 's'} from ${file.name} for ${monthLabel}.${warning}`,
        airlines,
      });
      onOpenChange(false);
    } catch {
      setError('Could not read this workbook. Download the template and keep one sheet per airline.');
    } finally {
      setReading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="billing-app !flex max-h-[90vh] !w-full !max-w-[25rem] flex-col !gap-0 overflow-hidden !border-[color:var(--billing-border-strong)] !bg-[color:var(--billing-surface)] !p-0 !text-[color:var(--billing-text)] sm:!rounded-xl">
        <DialogHeader className="space-y-1 border-b border-[color:var(--billing-border)] px-4 py-3 pr-10">
          <DialogTitle className="text-base text-[color:var(--billing-heading)]">Create ULD Bill</DialogTitle>
          <DialogDescription className="text-xs leading-4 text-[color:var(--billing-text-muted)]">
            Choose the billing month and import that month’s workbook.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 py-3">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-xs font-medium text-[color:var(--billing-text-secondary)]">Select month</span>
            <MonthFilter value={month} onChange={onMonthChange} fullWidth compact />
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span id={fileFieldId} className="text-xs font-medium text-[color:var(--billing-text-secondary)]">
              Import workbook
            </span>
            <input
              ref={fileRef}
              id={fileFieldId}
              type="file"
              accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              className="sr-only"
              onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              className={`${billingUi.btnSecondary} h-9 w-full justify-start px-3`}
              onClick={() => fileRef.current?.click()}
            >
              <Upload className="h-4 w-4 shrink-0" aria-hidden />
              <span className="truncate">{file ? 'Replace workbook' : 'Choose Excel file'}</span>
            </button>
            {file ? (
              <p className="flex min-w-0 items-center gap-1.5 text-xs text-[color:var(--billing-text-secondary)]">
                <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="truncate">{file.name}</span>
              </p>
            ) : (
              <span className={billingUi.hint}>
                One sheet for every airline currently saved on ULD Master for this station. Adding or removing an airline there updates the next download.
              </span>
            )}
            <button
              type="button"
              className={`${billingUi.btnOutline} h-9 w-full justify-start px-3`}
              onClick={() => void downloadTemplate()}
              disabled={downloading || reading}
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden />
              {downloading ? 'Preparing template…' : 'Download template'}
            </button>
          </div>

          {error ? <p className={billingUi.alertDanger}>{error}</p> : null}
        </div>

        <DialogFooter className="border-t border-[color:var(--billing-border)] px-4 py-3 sm:justify-end">
          <button type="button" className={billingUi.btnSecondary} onClick={() => onOpenChange(false)} disabled={reading}>
            Cancel
          </button>
          <button type="button" className={billingUi.btnPrimary} onClick={() => void createBill()} disabled={reading || downloading}>
            {reading ? 'Reading…' : 'Create ULD BILL'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
