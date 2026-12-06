import type {
  ApplianceInput,
  ApplianceValidationErrors,
  ConsumptionResult,
  SimulationEvaluation,
  ValidationResult,
} from '../types/energy';

const ZERO_RESULT: ConsumptionResult = {
  baselineKwh: 0,
  baselineCost: 0,
  optimizedKwh: 0,
  optimizedCost: 0,
  savedKwh: 0,
  savedCost: 0,
  reductionPercent: 0,
};

function isFiniteNonNegative(value: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function validateApplianceInput(input: ApplianceInput): ValidationResult {
  const errors: ApplianceValidationErrors = {};

  if (!input.name || input.name.trim().length === 0) {
    errors.name = 'Enter an appliance name.';
  }

  if (!isFiniteNonNegative(input.quantity) || !Number.isInteger(input.quantity)) {
    errors.quantity = 'Quantity must be a whole number (0 or more).';
  }

  if (!isFiniteNonNegative(input.powerWatts)) {
    errors.powerWatts = 'Power must be 0 W or greater.';
  }

  if (!isFiniteNonNegative(input.hoursPerDay) || input.hoursPerDay > 24) {
    errors.hoursPerDay = 'Daily runtime must be between 0 and 24 hours.';
  }

  if (
    !isFiniteNonNegative(input.daysPerMonth) ||
    !Number.isInteger(input.daysPerMonth) ||
    input.daysPerMonth > 31
  ) {
    errors.daysPerMonth = 'Operating days must be a whole number between 0 and 31.';
  }

  if (!isFiniteNonNegative(input.ratePerKwh)) {
    errors.ratePerKwh = 'Electricity rate must be ₹0 or greater.';
  }

  const reduction = input.reductionHoursPerDay ?? 0;
  if (!isFiniteNonNegative(reduction)) {
    errors.reductionHoursPerDay = 'Runtime reduction must be 0 hours or greater.';
  } else if (isFiniteNonNegative(input.hoursPerDay) && reduction > input.hoursPerDay) {
    errors.reductionHoursPerDay = 'Runtime reduction cannot exceed daily operating hours.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function calculateEnergyKwh(
  quantity: number,
  powerWatts: number,
  hoursPerDay: number,
  daysPerMonth: number
): number {
  if (
    !isFiniteNonNegative(quantity) ||
    !Number.isInteger(quantity) ||
    !isFiniteNonNegative(powerWatts) ||
    !isFiniteNonNegative(hoursPerDay) ||
    hoursPerDay > 24 ||
    !isFiniteNonNegative(daysPerMonth) ||
    !Number.isInteger(daysPerMonth) ||
    daysPerMonth > 31
  ) {
    throw new RangeError('Invalid appliance parameters for energy calculation.');
  }

  return (quantity * powerWatts * hoursPerDay * daysPerMonth) / 1000;
}

export function calculateCostInr(energyKwh: number, ratePerKwh: number): number {
  if (!isFiniteNonNegative(energyKwh) || !isFiniteNonNegative(ratePerKwh)) {
    throw new RangeError('Invalid energy or rate for cost calculation.');
  }
  return energyKwh * ratePerKwh;
}

export function calculateApplianceConsumption(input: ApplianceInput): ConsumptionResult {
  const validation = validateApplianceInput(input);
  if (!validation.valid) {
    throw new RangeError(Object.values(validation.errors).join(' '));
  }

  const reduction = input.reductionHoursPerDay ?? 0;
  const baselineKwh = calculateEnergyKwh(
    input.quantity,
    input.powerWatts,
    input.hoursPerDay,
    input.daysPerMonth
  );
  const baselineCost = calculateCostInr(baselineKwh, input.ratePerKwh);

  const savedKwh = calculateEnergyKwh(
    input.quantity,
    input.powerWatts,
    reduction,
    input.daysPerMonth
  );
  const savedCost = calculateCostInr(savedKwh, input.ratePerKwh);

  const optimizedKwh = Math.max(0, baselineKwh - savedKwh);
  const optimizedCost = Math.max(0, baselineCost - savedCost);
  const reductionPercent = baselineKwh > 0 ? (savedKwh / baselineKwh) * 100 : 0;

  return {
    baselineKwh,
    baselineCost,
    optimizedKwh,
    optimizedCost,
    savedKwh,
    savedCost,
    reductionPercent,
  };
}

export function evaluateApplianceSimulation(input: ApplianceInput): SimulationEvaluation {
  const validation = validateApplianceInput(input);
  if (!validation.valid) {
    return {
      valid: false,
      errors: validation.errors,
      result: ZERO_RESULT,
    };
  }

  return {
    valid: true,
    errors: {},
    result: calculateApplianceConsumption(input),
  };
}

export function formatKwh(kwh: number, decimals = 1): string {
  if (!Number.isFinite(kwh)) return '0 kWh';
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: Number.isInteger(kwh) ? 0 : decimals,
    maximumFractionDigits: decimals,
  }).format(kwh);
  return `${formatted} kWh`;
}

export function formatInr(amount: number, decimals = 2): string {
  if (!Number.isFinite(amount)) return '₹0';
  const isWhole = Math.abs(amount - Math.round(amount)) < 1e-9;
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: isWhole ? 0 : decimals,
    maximumFractionDigits: decimals,
  }).format(amount);
  return `₹${formatted}`;
}

export function formatPercent(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '0%';
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(value);
  return `${formatted}%`;
}
