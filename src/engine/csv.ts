import Papa from 'papaparse';
import type {
  CsvParsedRow,
  CsvParseResult,
  UsageRecord,
  UsageRecordInput,
} from '../types/energy';
import {
  findDuplicateAndOverlappingRecords,
  isExactDuplicatePeriod,
  periodsOverlapInclusive,
  validateBillingPeriod,
} from './normalization';

export const CSV_MAX_ROWS = 500;
export const CSV_MAX_BYTES = 1_048_576; // 1 MB
export const MAX_CONSUMPTION_KWH = 100_000_000;
export const MAX_ACTUAL_COST_INR = 1_000_000_000;
export const MAX_NOTE_LENGTH = 500;

export const REQUIRED_CSV_HEADERS = [
  'period_start',
  'period_end',
  'consumption_kwh',
] as const;

export const OPTIONAL_CSV_HEADERS = ['actual_cost_inr', 'notes'] as const;

export const SAMPLE_CSV_TEMPLATE = [
  'period_start,period_end,consumption_kwh,actual_cost_inr,notes',
  '2026-01-01,2026-01-31,340,2480,January monthly electricity bill',
  '2026-02-01,2026-02-28,310,,Estimated bill pending utility receipt',
  '2026-03-01,2026-03-31,365,2640,Mild warming late March',
].join('\n');

const FORMULA_TRIGGER_PATTERN = /^[\s\u00A0]*[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel/Calc/Sheets) when exporting values.
 * Any string whose first non-whitespace character is '=', '+', '-', '@', tab, or CR
 * is prefixed with a literal single quote.
 */
export function sanitizeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return String(value);
  }
  const str = String(value);
  if (str.length === 0) return '';
  if (
    str.startsWith('=') ||
    str.startsWith('+') ||
    str.startsWith('-') ||
    str.startsWith('@') ||
    str.startsWith('\t') ||
    str.startsWith('\r') ||
    FORMULA_TRIGGER_PATTERN.test(str)
  ) {
    return `'${str}`;
  }
  return str;
}

export function stripLeadingBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function normalizeHeader(raw: string): string {
  return stripLeadingBom(raw).trim().toLowerCase().replace(/\s+/g, '_');
}

function parseStrictNonNegativeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  // Reject currency symbols/commas ambiguity only lightly? Allow plain decimal numbers only for determinism.
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return Number.NaN;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return Number.NaN;
  return num;
}

/**
 * Parses and validates a WattWise electricity usage CSV string.
 * Never silently discards invalid rows — every non-empty row is returned with explicit status & reasons.
 */
export function parseUsageCsv(
  csvText: string,
  existingRecords: Pick<UsageRecord, 'id' | 'periodStart' | 'periodEnd'>[] = [],
  options?: { maxRows?: number; maxBytes?: number }
): CsvParseResult {
  const maxRows = options?.maxRows ?? CSV_MAX_ROWS;
  const maxBytes = options?.maxBytes ?? CSV_MAX_BYTES;

  const emptyCounts = {
    valid: 0,
    overlapWarning: 0,
    duplicateExisting: 0,
    duplicateInFile: 0,
    invalid: 0,
  };

  if (typeof csvText !== 'string' || stripLeadingBom(csvText).trim().length === 0) {
    return {
      valid: false,
      fatalError: 'The selected CSV file is empty.',
      headers: [],
      totalDataRows: 0,
      rows: [],
      counts: emptyCounts,
    };
  }

  const byteSize = new TextEncoder().encode(csvText).byteLength;
  if (byteSize > maxBytes) {
    return {
      valid: false,
      fatalError: `CSV file exceeds the ${(maxBytes / 1_048_576).toFixed(1)} MB import limit.`,
      headers: [],
      totalDataRows: 0,
      rows: [],
      counts: emptyCounts,
    };
  }

  const cleaned = stripLeadingBom(csvText);
  const parsed = Papa.parse<string[]>(cleaned, {
    header: false,
    skipEmptyLines: 'greedy',
  });

  const quoteFatal = parsed.errors.find(
    (err) => err.type === 'Quotes' || err.code === 'UndetectableDelimiter'
  );
  if (quoteFatal && parsed.data.length <= 1) {
    return {
      valid: false,
      fatalError: `Malformed CSV: ${quoteFatal.message}`,
      headers: [],
      totalDataRows: 0,
      rows: [],
      counts: emptyCounts,
    };
  }

  if (parsed.data.length === 0) {
    return {
      valid: false,
      fatalError: 'No header row found in CSV file.',
      headers: [],
      totalDataRows: 0,
      rows: [],
      counts: emptyCounts,
    };
  }

  const rawHeaders = parsed.data[0].map((cell) => normalizeHeader(String(cell ?? '')));
  const missingHeaders = REQUIRED_CSV_HEADERS.filter((req) => !rawHeaders.includes(req));
  if (missingHeaders.length > 0) {
    return {
      valid: false,
      fatalError: `Missing required CSV header${missingHeaders.length === 1 ? '' : 's'}: ${missingHeaders.join(', ')}. Expected: period_start, period_end, consumption_kwh, actual_cost_inr, notes.`,
      headers: rawHeaders,
      totalDataRows: 0,
      rows: [],
      counts: emptyCounts,
    };
  }

  const dataRows = parsed.data.slice(1);
  if (dataRows.length === 0) {
    return {
      valid: false,
      fatalError: 'CSV contains headers but no electricity record rows.',
      headers: rawHeaders,
      totalDataRows: 0,
      rows: [],
      counts: emptyCounts,
    };
  }

  if (dataRows.length > maxRows) {
    return {
      valid: false,
      fatalError: `CSV contains ${dataRows.length} rows, exceeding the maximum limit of ${maxRows} rows per import. Split the file into smaller batches.`,
      headers: rawHeaders,
      totalDataRows: dataRows.length,
      rows: [],
      counts: emptyCounts,
    };
  }

  const parseErrorsByRow = new Map<number, string[]>();
  for (const err of parsed.errors) {
    if (typeof err.row === 'number' && err.row >= 1) {
      const list = parseErrorsByRow.get(err.row) ?? [];
      list.push(err.message);
      parseErrorsByRow.set(err.row, list);
    }
  }

  const seenValidPeriods: Array<{ rowNumber: number; periodStart: string; periodEnd: string }> = [];
  const rows: CsvParsedRow[] = [];
  const counts = { ...emptyCounts };

  for (let i = 0; i < dataRows.length; i += 1) {
    const rawCells = dataRows[i];
    const rowNumber = i + 2; // 1-based line number including header
    const rawMap: Record<string, string> = {};
    for (let c = 0; c < rawHeaders.length; c += 1) {
      const key = rawHeaders[c];
      if (key) {
        rawMap[key] = String(rawCells[c] ?? '').trim();
      }
    }

    const errors: string[] = [];
    const warnings: string[] = [];

    const rowParseErrors = parseErrorsByRow.get(i + 1);
    if (rowParseErrors && rowParseErrors.length > 0) {
      errors.push(...rowParseErrors.map((msg) => `CSV syntax error: ${msg}`));
    }

    if (rawCells.length > rawHeaders.length) {
      errors.push(
        `Row has ${rawCells.length} columns but header defines ${rawHeaders.length}. Check unquoted commas.`
      );
    }

    const periodStart = rawMap.period_start ?? '';
    const periodEnd = rawMap.period_end ?? '';
    const periodCheck = validateBillingPeriod(periodStart, periodEnd);
    if (!periodCheck.valid) {
      errors.push(periodCheck.error ?? 'Invalid billing period.');
    }

    const consumptionRaw = rawMap.consumption_kwh ?? '';
    const consumptionNum = parseStrictNonNegativeNumber(consumptionRaw);
    if (consumptionNum === null) {
      errors.push('consumption_kwh is required.');
    } else if (Number.isNaN(consumptionNum) || consumptionNum < 0) {
      errors.push('consumption_kwh must be a plain non-negative number (e.g. 340 or 340.5).');
    } else if (consumptionNum > MAX_CONSUMPTION_KWH) {
      errors.push(`consumption_kwh exceeds maximum supported value (${MAX_CONSUMPTION_KWH}).`);
    }

    const actualCostRaw = rawMap.actual_cost_inr ?? '';
    let actualCostNum: number | null = null;
    if (actualCostRaw !== '') {
      const parsedCost = parseStrictNonNegativeNumber(actualCostRaw);
      if (parsedCost === null || Number.isNaN(parsedCost) || parsedCost < 0) {
        errors.push('actual_cost_inr must be blank or a plain non-negative number.');
      } else if (parsedCost > MAX_ACTUAL_COST_INR) {
        errors.push(`actual_cost_inr exceeds maximum supported value (${MAX_ACTUAL_COST_INR}).`);
      } else {
        actualCostNum = parsedCost;
      }
    }

    const rawNote = rawMap.notes ?? '';
    if (rawNote.length > MAX_NOTE_LENGTH) {
      errors.push(`notes cannot exceed ${MAX_NOTE_LENGTH} characters.`);
    }

    if (rawNote !== '' && FORMULA_TRIGGER_PATTERN.test(rawNote)) {
      warnings.push(
        'Note starts with a spreadsheet formula character and will be escaped on CSV export.'
      );
    }

    if (errors.length > 0) {
      counts.invalid += 1;
      rows.push({
        rowNumber,
        raw: rawMap,
        status: 'invalid',
        errors,
        warnings,
        parsed: null,
      });
      continue;
    }

    const payload: UsageRecordInput = {
      periodStart,
      periodEnd,
      consumptionKwh: consumptionNum as number,
      actualCostInr: actualCostNum,
      source: 'csv_import',
      notes: rawNote.length > 0 ? rawNote : null,
    };

    // Check duplicates within the same CSV file
    const inFileDup = seenValidPeriods.find((p) =>
      isExactDuplicatePeriod(p.periodStart, p.periodEnd, periodStart, periodEnd)
    );
    if (inFileDup) {
      counts.duplicateInFile += 1;
      rows.push({
        rowNumber,
        raw: rawMap,
        status: 'duplicate_in_file',
        errors: [`Duplicate billing period already appears on row ${inFileDup.rowNumber}.`],
        warnings,
        parsed: payload,
      });
      continue;
    }

    // Check duplicates & overlaps against existing workspace records
    const existingCheck = findDuplicateAndOverlappingRecords(
      { periodStart, periodEnd },
      existingRecords
    );
    if (existingCheck.exactDuplicates.length > 0) {
      counts.duplicateExisting += 1;
      rows.push({
        rowNumber,
        raw: rawMap,
        status: 'duplicate_existing',
        errors: ['A record with this exact start and end date already exists in this workspace.'],
        warnings,
        parsed: payload,
      });
      continue;
    }

    const inFileOverlap = seenValidPeriods.filter((p) =>
      periodsOverlapInclusive(p.periodStart, p.periodEnd, periodStart, periodEnd)
    );

    seenValidPeriods.push({ rowNumber, periodStart, periodEnd });

    if (existingCheck.overlapping.length > 0 || inFileOverlap.length > 0) {
      if (existingCheck.overlapping.length > 0) {
        const ref = existingCheck.overlapping[0];
        warnings.push(
          `Overlaps existing workspace record (${ref.periodStart} to ${ref.periodEnd}).`
        );
      }
      if (inFileOverlap.length > 0) {
        warnings.push(`Overlaps CSV row ${inFileOverlap[0].rowNumber}.`);
      }
      counts.overlapWarning += 1;
      rows.push({
        rowNumber,
        raw: rawMap,
        status: 'overlap_warning',
        errors: [],
        warnings,
        parsed: payload,
      });
      continue;
    }

    counts.valid += 1;
    rows.push({
      rowNumber,
      raw: rawMap,
      status: 'valid',
      errors: [],
      warnings,
      parsed: payload,
    });
  }

  return {
    valid: true,
    fatalError: null,
    headers: rawHeaders,
    totalDataRows: dataRows.length,
    rows,
    counts,
  };
}

/**
 * Exports usage records to RFC-4180 CSV with spreadsheet formula-injection neutralization.
 */
export function exportUsageRecordsToCsv(
  records: Pick<
    UsageRecord,
    'periodStart' | 'periodEnd' | 'consumptionKwh' | 'actualCostInr' | 'notes'
  >[]
): string {
  const data = records.map((r) => [
    sanitizeCsvCell(r.periodStart),
    sanitizeCsvCell(r.periodEnd),
    sanitizeCsvCell(r.consumptionKwh),
    r.actualCostInr === null ? '' : sanitizeCsvCell(r.actualCostInr),
    sanitizeCsvCell(r.notes ?? ''),
  ]);

  return Papa.unparse({
    fields: ['period_start', 'period_end', 'consumption_kwh', 'actual_cost_inr', 'notes'],
    data,
  });
}
