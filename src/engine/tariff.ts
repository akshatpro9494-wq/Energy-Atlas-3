import type {
  CostBreakdown,
  ResolvedRecordBill,
  SlabChargeBreakdown,
  TariffConfig,
  TariffSlab,
  UsageRecord,
} from '../types/energy.js';

export const DEFAULT_ILLUSTRATIVE_FLAT_RATE_INR = 7;

export const ILLUSTRATIVE_PROGRESSIVE_SLABS: TariffSlab[] = [
  { slabOrder: 0, minKwh: 0, maxKwh: 100, ratePerKwh: 4.5 },
  { slabOrder: 1, minKwh: 100, maxKwh: 300, ratePerKwh: 6.5 },
  { slabOrder: 2, minKwh: 300, maxKwh: null, ratePerKwh: 8.5 },
];

export function createIllustrativeFlatTariff(
  siteId: string,
  ratePerKwh = DEFAULT_ILLUSTRATIVE_FLAT_RATE_INR,
  fixedChargeInr = 0
): TariffConfig {
  return {
    id: `illustrative-flat-${siteId}`,
    siteId,
    name: 'Illustrative flat rate',
    tariffType: 'flat',
    flatRatePerKwh: ratePerKwh,
    fixedChargeInr,
    isActive: true,
    isIllustrative: true,
    notes:
      'Illustrative default rate (₹7/kWh). Not an official state or utility tariff — enter your own bill tariff in Settings.',
    slabs: ILLUSTRATIVE_PROGRESSIVE_SLABS.map((s) => ({ ...s })),
    updatedAt: new Date(0).toISOString(),
  };
}

export interface SlabValidationResult {
  valid: boolean;
  error?: string;
}

function isFiniteNonNegative(value: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Validates progressive consumption slabs for incremental calculation.
 * Slabs must start at 0 kWh, be strictly contiguous without gaps or overlaps,
 * have finite non-negative rates, and end with an open-ended slab (maxKwh === null).
 */
export function validateTariffSlabs(slabs: TariffSlab[]): SlabValidationResult {
  if (!Array.isArray(slabs) || slabs.length === 0) {
    return { valid: false, error: 'Add at least one consumption slab.' };
  }

  const ordered = [...slabs].sort((a, b) => a.slabOrder - b.slabOrder);

  if (!isFiniteNonNegative(ordered[0].minKwh) || ordered[0].minKwh !== 0) {
    return { valid: false, error: 'The first slab must start at 0 kWh.' };
  }

  for (let i = 0; i < ordered.length; i += 1) {
    const slab = ordered[i];
    const isLast = i === ordered.length - 1;

    if (!isFiniteNonNegative(slab.minKwh)) {
      return { valid: false, error: `Slab ${i + 1}: minimum kWh must be 0 or greater.` };
    }
    if (!isFiniteNonNegative(slab.ratePerKwh)) {
      return { valid: false, error: `Slab ${i + 1}: rate must be ₹0/kWh or greater.` };
    }

    if (slab.maxKwh === null) {
      if (!isLast) {
        return {
          valid: false,
          error: `Slab ${i + 1}: only the final slab can be open-ended (no upper limit).`,
        };
      }
    } else {
      if (!Number.isFinite(slab.maxKwh) || slab.maxKwh <= slab.minKwh) {
        return {
          valid: false,
          error: `Slab ${i + 1}: upper limit must be greater than ${slab.minKwh} kWh.`,
        };
      }
    }

    if (i > 0) {
      const prev = ordered[i - 1];
      if (prev.maxKwh === null || Math.abs(slab.minKwh - prev.maxKwh) > 1e-9) {
        return {
          valid: false,
          error: `Slab ${i + 1}: start (${slab.minKwh} kWh) must match previous slab end (${prev.maxKwh ?? '∞'} kWh).`,
        };
      }
    }
  }

  const last = ordered[ordered.length - 1];
  if (last.maxKwh !== null) {
    return {
      valid: false,
      error: 'The final slab must be open-ended (leave upper limit empty) so higher usage has a rate.',
    };
  }

  return { valid: true };
}

/**
 * Deterministically computes estimated electricity cost for either flat or incremental
 * progressive consumption slabs, plus explicit fixed charges.
 * Progressive slabs are strictly incremental — higher slab rates never apply retroactively
 * to units in lower tiers.
 */
export function calculateTariffCost(
  consumptionKwh: number,
  tariff: Pick<
    TariffConfig,
    'tariffType' | 'flatRatePerKwh' | 'fixedChargeInr' | 'slabs' | 'isIllustrative'
  >
): CostBreakdown {
  if (!isFiniteNonNegative(consumptionKwh)) {
    throw new RangeError('Electricity consumption must be a finite number of 0 kWh or greater.');
  }
  if (!isFiniteNonNegative(tariff.fixedChargeInr)) {
    throw new RangeError('Fixed charge must be a finite number of ₹0 or greater.');
  }

  if (tariff.tariffType === 'flat') {
    if (!isFiniteNonNegative(tariff.flatRatePerKwh)) {
      throw new RangeError('Flat electricity rate must be a finite number of ₹0/kWh or greater.');
    }
    const energyChargeInr = consumptionKwh * tariff.flatRatePerKwh;
    const totalCostInr = energyChargeInr + tariff.fixedChargeInr;
    return {
      tariffType: 'flat',
      consumptionKwh,
      energyChargeInr,
      fixedChargeInr: tariff.fixedChargeInr,
      totalCostInr,
      effectiveRatePerKwh: consumptionKwh > 0 ? totalCostInr / consumptionKwh : 0,
      isIllustrative: tariff.isIllustrative,
      slabs: [
        {
          slabOrder: 0,
          minKwh: 0,
          maxKwh: null,
          ratePerKwh: tariff.flatRatePerKwh,
          unitsKwh: consumptionKwh,
          chargeInr: energyChargeInr,
        },
      ],
    };
  }

  const slabValidation = validateTariffSlabs(tariff.slabs);
  if (!slabValidation.valid) {
    throw new RangeError(slabValidation.error ?? 'Invalid progressive tariff slabs.');
  }

  const ordered = [...tariff.slabs].sort((a, b) => a.slabOrder - b.slabOrder);
  const slabBreakdowns: SlabChargeBreakdown[] = [];
  let energyChargeInr = 0;

  for (const slab of ordered) {
    const unitsKwh =
      slab.maxKwh === null
        ? Math.max(0, consumptionKwh - slab.minKwh)
        : Math.max(0, Math.min(consumptionKwh, slab.maxKwh) - slab.minKwh);

    const chargeInr = unitsKwh * slab.ratePerKwh;
    energyChargeInr += chargeInr;

    slabBreakdowns.push({
      slabOrder: slab.slabOrder,
      minKwh: slab.minKwh,
      maxKwh: slab.maxKwh,
      ratePerKwh: slab.ratePerKwh,
      unitsKwh,
      chargeInr,
    });
  }

  const totalCostInr = energyChargeInr + tariff.fixedChargeInr;
  return {
    tariffType: 'progressive_slab',
    consumptionKwh,
    energyChargeInr,
    fixedChargeInr: tariff.fixedChargeInr,
    totalCostInr,
    effectiveRatePerKwh: consumptionKwh > 0 ? totalCostInr / consumptionKwh : 0,
    isIllustrative: tariff.isIllustrative,
    slabs: slabBreakdowns,
  };
}

/**
 * Resolves a record's bill display amount, keeping actual user-entered bill amounts
 * explicitly distinct from WattWise tariff-estimated bills.
 */
export function resolveRecordBill(
  record: Pick<UsageRecord, 'consumptionKwh' | 'actualCostInr'>,
  tariff: Pick<
    TariffConfig,
    'tariffType' | 'flatRatePerKwh' | 'fixedChargeInr' | 'slabs' | 'isIllustrative'
  >
): ResolvedRecordBill {
  const breakdown = calculateTariffCost(record.consumptionKwh, tariff);
  const hasActual =
    typeof record.actualCostInr === 'number' &&
    Number.isFinite(record.actualCostInr) &&
    record.actualCostInr >= 0;

  if (hasActual && record.actualCostInr !== null) {
    return {
      basis: 'actual',
      amountInr: record.actualCostInr,
      actualCostInr: record.actualCostInr,
      estimatedCostInr: breakdown.totalCostInr,
      differenceInr: record.actualCostInr - breakdown.totalCostInr,
      breakdown,
    };
  }

  return {
    basis: 'estimated',
    amountInr: breakdown.totalCostInr,
    actualCostInr: null,
    estimatedCostInr: breakdown.totalCostInr,
    differenceInr: null,
    breakdown,
  };
}
