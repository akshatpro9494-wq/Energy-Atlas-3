import type { CarbonEstimate, EmissionFactor } from '../types/energy.js';

/**
 * Explicitly illustrative emission factor retained from WattWise documentation.
 * Do NOT present this value as a current official grid factor unless the user
 * enters a verified source and changes provenanceStatus to 'sourced'.
 */
export const ILLUSTRATIVE_EMISSION_FACTOR_VALUE = 0.727;

export function createIllustrativeEmissionFactor(siteId: string): EmissionFactor {
  return {
    id: `illustrative-ef-${siteId}`,
    siteId,
    valueKgCo2ePerKwh: ILLUSTRATIVE_EMISSION_FACTOR_VALUE,
    unit: 'kg CO₂e/kWh',
    region: 'India grid (illustrative example)',
    referenceYear: 2024,
    sourceName: 'Illustrative example factor — verify provenance before official reporting',
    sourceUrl: null,
    provenanceStatus: 'illustrative',
    isActive: true,
    updatedAt: new Date(0).toISOString(),
  };
}

export function calculateCarbonEmissions(
  consumptionKwh: number,
  factor: EmissionFactor
): CarbonEstimate {
  if (typeof consumptionKwh !== 'number' || !Number.isFinite(consumptionKwh) || consumptionKwh < 0) {
    throw new RangeError('Electricity consumption must be a finite number of 0 kWh or greater.');
  }
  if (
    typeof factor.valueKgCo2ePerKwh !== 'number' ||
    !Number.isFinite(factor.valueKgCo2ePerKwh) ||
    factor.valueKgCo2ePerKwh < 0
  ) {
    throw new RangeError('Emission factor must be a finite number of 0 or greater.');
  }

  const emissionsKgCo2e = consumptionKwh * factor.valueKgCo2ePerKwh;
  return {
    consumptionKwh,
    emissionsKgCo2e,
    emissionsTonnesCo2e: emissionsKgCo2e / 1000,
    factor,
  };
}

export function formatCo2e(kgCo2e: number, decimals = 1): string {
  if (!Number.isFinite(kgCo2e)) return '0 kg CO₂e';
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: Number.isInteger(kgCo2e) ? 0 : decimals,
    maximumFractionDigits: decimals,
  }).format(kgCo2e);
  return `${formatted} kg CO₂e`;
}

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url || url.trim() === '') return true;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
