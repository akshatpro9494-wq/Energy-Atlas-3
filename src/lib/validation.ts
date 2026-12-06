import { z } from 'zod';
import { isSafeHttpUrl } from '../engine/carbon';
import { validateBillingPeriod } from '../engine/normalization';
import { validateTariffSlabs } from '../engine/tariff';

// ---------------------------------------------------------------------------
// Blueprint-synchronized validation constants (firebase-blueprint.json & firestore.rules)
// ---------------------------------------------------------------------------
export const BLUEPRINT_LIMITS = {
  idMaxLength: 128,
  idPattern: /^[a-zA-Z0-9_-]+$/,
  isoDatePattern: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  currencyCodePattern: /^[A-Z]{3}$/,
  safeHttpUrlPattern: /^https?:\/\/.+/,
  displayNameMaxLength: 120,
  workspaceNameMaxLength: 120,
  tariffNameMaxLength: 120,
  notesMaxLength: 500,
  anomalyNoteMaxLength: 1000,
  unitMaxLength: 40,
  regionMaxLength: 120,
  sourceNameMaxLength: 200,
  sourceUrlMaxLength: 500,
  calendarTitleMaxLength: 160,
  maxTariffSlabs: 20,
  maxConsumptionKwh: 100_000_000,
  maxActualCostInr: 1_000_000_000,
  maxRatePerKwh: 10_000,
  maxFixedChargeInr: 1_000_000,
  maxEmissionFactor: 10,
  minReferenceYear: 1990,
  maxReferenceYear: 2100,
} as const;

export const emailSchema = z
  .string()
  .trim()
  .min(1, 'Enter your email address.')
  .email('Enter a valid email address.');

export const passwordAuthSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long.')
    .max(128, 'Password cannot exceed 128 characters.'),
});

export const usageRecordFormSchema = z
  .object({
    periodStart: z
      .string()
      .trim()
      .min(1, 'Start date is required.')
      .regex(BLUEPRINT_LIMITS.isoDatePattern, 'Start date must use YYYY-MM-DD format.'),
    periodEnd: z
      .string()
      .trim()
      .min(1, 'End date is required.')
      .regex(BLUEPRINT_LIMITS.isoDatePattern, 'End date must use YYYY-MM-DD format.'),
    consumptionKwh: z
      .number({ message: 'Enter a valid consumption number in kWh.' })
      .finite('Consumption must be a finite number.')
      .min(0, 'Consumption cannot be negative.')
      .max(BLUEPRINT_LIMITS.maxConsumptionKwh, 'Consumption exceeds supported limit.'),
    actualCostInr: z
      .number({ message: 'Actual bill must be a valid number.' })
      .finite('Actual bill must be a finite number.')
      .min(0, 'Actual bill cannot be negative.')
      .max(BLUEPRINT_LIMITS.maxActualCostInr, 'Actual bill exceeds supported limit.')
      .nullable(),
    notes: z
      .string()
      .trim()
      .max(BLUEPRINT_LIMITS.notesMaxLength, 'Notes cannot exceed 500 characters.')
      .transform((val) => (val === '' ? null : val))
      .nullable(),
  })
  .superRefine((data, ctx) => {
    const check = validateBillingPeriod(data.periodStart, data.periodEnd);
    if (!check.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [check.error?.toLowerCase().includes('start date') ? 'periodStart' : 'periodEnd'],
        message: check.error ?? 'Invalid billing period.',
      });
    }
  });

export const workspaceSettingsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter a workspace name.')
    .max(BLUEPRINT_LIMITS.workspaceNameMaxLength, 'Workspace name cannot exceed 120 characters.'),
  siteType: z.enum(['school', 'household']),
  defaultRatePerKwh: z
    .number({ message: 'Enter a valid default electricity rate.' })
    .finite('Rate must be a finite number.')
    .min(0, 'Rate must be ₹0/kWh or greater.')
    .max(BLUEPRINT_LIMITS.maxRatePerKwh, 'Rate exceeds supported limit.'),
  operatingDaysPerWeek: z
    .number()
    .int('Operating days must be a whole number.')
    .min(1, 'Operating days must be between 1 and 7.')
    .max(7, 'Operating days must be between 1 and 7.')
    .nullable(),
  scheduleNotes: z
    .string()
    .trim()
    .max(BLUEPRINT_LIMITS.notesMaxLength, 'Schedule notes cannot exceed 500 characters.')
    .nullable(),
  holidayNotes: z
    .string()
    .trim()
    .max(BLUEPRINT_LIMITS.notesMaxLength, 'Holiday/occupancy notes cannot exceed 500 characters.')
    .nullable(),
});

export const tariffSlabSchema = z.object({
  slabOrder: z.number().int().min(0).max(BLUEPRINT_LIMITS.maxTariffSlabs),
  minKwh: z
    .number()
    .finite()
    .min(0, 'Minimum kWh must be 0 or greater.')
    .max(BLUEPRINT_LIMITS.maxConsumptionKwh, 'Minimum kWh exceeds supported limit.'),
  maxKwh: z
    .number()
    .finite()
    .positive('Upper limit must be greater than 0.')
    .max(BLUEPRINT_LIMITS.maxConsumptionKwh, 'Upper limit exceeds supported limit.')
    .nullable(),
  ratePerKwh: z
    .number({ message: 'Enter a valid rate.' })
    .finite()
    .min(0, 'Rate must be ₹0/kWh or greater.')
    .max(BLUEPRINT_LIMITS.maxRatePerKwh, 'Rate exceeds supported limit.'),
});

export const tariffSettingsSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Enter a tariff name.')
      .max(BLUEPRINT_LIMITS.tariffNameMaxLength, 'Tariff name cannot exceed 120 characters.'),
    tariffType: z.enum(['flat', 'progressive_slab']),
    flatRatePerKwh: z
      .number({ message: 'Enter a valid flat rate.' })
      .finite()
      .min(0, 'Flat rate must be ₹0/kWh or greater.')
      .max(BLUEPRINT_LIMITS.maxRatePerKwh, 'Flat rate exceeds supported limit.'),
    fixedChargeInr: z
      .number({ message: 'Enter a valid fixed charge.' })
      .finite()
      .min(0, 'Fixed charge cannot be negative.')
      .max(BLUEPRINT_LIMITS.maxFixedChargeInr, 'Fixed charge exceeds supported limit.'),
    isIllustrative: z.boolean(),
    notes: z
      .string()
      .trim()
      .max(BLUEPRINT_LIMITS.notesMaxLength, 'Notes cannot exceed 500 characters.')
      .nullable(),
    slabs: z
      .array(tariffSlabSchema)
      .max(BLUEPRINT_LIMITS.maxTariffSlabs, 'Tariffs support up to 20 progressive slabs.'),
  })
  .superRefine((data, ctx) => {
    if (data.tariffType === 'progressive_slab') {
      const check = validateTariffSlabs(data.slabs);
      if (!check.valid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['slabs'],
          message: check.error ?? 'Invalid progressive tariff slabs.',
        });
      }
    }
  });

export const emissionFactorSettingsSchema = z
  .object({
    valueKgCo2ePerKwh: z
      .number({ message: 'Enter a valid emission factor.' })
      .finite()
      .min(0, 'Emission factor cannot be negative.')
      .max(BLUEPRINT_LIMITS.maxEmissionFactor, 'Emission factor cannot exceed 10 kg CO₂e/kWh.'),
    unit: z
      .string()
      .trim()
      .min(1, 'Unit is required.')
      .max(BLUEPRINT_LIMITS.unitMaxLength, 'Unit is too long.'),
    region: z
      .string()
      .trim()
      .min(1, 'Region is required.')
      .max(BLUEPRINT_LIMITS.regionMaxLength, 'Region is too long.'),
    referenceYear: z
      .number({ message: 'Enter a valid reference year.' })
      .int('Reference year must be a whole number.')
      .min(BLUEPRINT_LIMITS.minReferenceYear, 'Year must be 1990 or later.')
      .max(BLUEPRINT_LIMITS.maxReferenceYear, 'Year must be 2100 or earlier.'),
    sourceName: z
      .string()
      .trim()
      .min(1, 'Source description is required.')
      .max(BLUEPRINT_LIMITS.sourceNameMaxLength, 'Source description cannot exceed 200 characters.'),
    sourceUrl: z
      .string()
      .trim()
      .max(BLUEPRINT_LIMITS.sourceUrlMaxLength, 'URL is too long.')
      .refine((v) => isSafeHttpUrl(v), {
        message: 'Source URL must begin with https:// or http://.',
      })
      .transform((v) => (v === '' ? null : v))
      .nullable(),
    provenanceStatus: z.enum(['illustrative', 'sourced']),
  })
  .superRefine((data, ctx) => {
    if (
      data.provenanceStatus === 'sourced' &&
      data.sourceName.toLowerCase().includes('illustrative example')
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sourceName'],
        message: 'Provide the verified source name before marking this factor as sourced.',
      });
    }
  });

export const onboardingWorkspaceSchema = z.object({
  siteType: z.enum(['school', 'household']),
  name: z
    .string()
    .trim()
    .min(1, 'Enter a name for your workspace.')
    .max(BLUEPRINT_LIMITS.workspaceNameMaxLength, 'Workspace name cannot exceed 120 characters.'),
  defaultRatePerKwh: z
    .number({ message: 'Enter a valid electricity rate.' })
    .finite()
    .min(0, 'Rate must be ₹0/kWh or greater.')
    .max(BLUEPRINT_LIMITS.maxRatePerKwh, 'Rate exceeds supported limit.'),
  operatingDaysPerWeek: z.number().int().min(1).max(7).nullable(),
  scheduleNotes: z.string().trim().max(BLUEPRINT_LIMITS.notesMaxLength).nullable(),
  holidayNotes: z.string().trim().max(BLUEPRINT_LIMITS.notesMaxLength).nullable(),
});

export const anomalyNoteSchema = z
  .string()
  .trim()
  .max(BLUEPRINT_LIMITS.anomalyNoteMaxLength, 'Investigation note cannot exceed 1,000 characters.')
  .transform((val) => (val === '' ? null : val))
  .nullable();

export const applianceCategorySchema = z.enum([
  'cooling',
  'lighting',
  'computing',
  'heating',
  'refrigeration',
  'electronics',
  'other',
]);

export const applianceItemSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Enter an appliance name.')
      .max(120, 'Appliance name cannot exceed 120 characters.'),
    category: applianceCategorySchema,
    quantity: z
      .number({ message: 'Enter a valid quantity.' })
      .int('Quantity must be a whole number.')
      .min(0, 'Quantity must be 0 or greater.')
      .max(100_000, 'Quantity exceeds supported limit.'),
    powerWatts: z
      .number({ message: 'Enter a valid wattage.' })
      .finite('Power must be a finite number.')
      .min(0, 'Power must be 0 W or greater.')
      .max(1_000_000, 'Power exceeds supported limit.'),
    hoursPerDay: z
      .number({ message: 'Enter valid daily operating hours.' })
      .finite('Operating hours must be finite.')
      .min(0, 'Daily runtime must be between 0 and 24 hours.')
      .max(24, 'Daily runtime must be between 0 and 24 hours.'),
    daysPerMonth: z
      .number({ message: 'Enter valid monthly operating days.' })
      .int('Operating days must be a whole number.')
      .min(0, 'Operating days must be between 0 and 31.')
      .max(31, 'Operating days must be between 0 and 31.'),
    dutyCycle: z
      .number({ message: 'Enter a valid duty cycle.' })
      .finite('Duty cycle must be finite.')
      .gt(0, 'Duty cycle must be greater than 0%.')
      .lte(1, 'Duty cycle cannot exceed 100%.'),
    standbyWatts: z
      .number({ message: 'Enter a valid standby wattage.' })
      .finite('Standby power must be finite.')
      .min(0, 'Standby power must be 0 W or greater.')
      .max(10_000, 'Standby power exceeds supported limit.'),
    standbyHoursPerDay: z
      .number({ message: 'Enter valid standby hours.' })
      .finite('Standby hours must be finite.')
      .min(0, 'Standby hours must be between 0 and 24.')
      .max(24, 'Standby hours must be between 0 and 24.'),
    notes: z
      .string()
      .trim()
      .max(BLUEPRINT_LIMITS.notesMaxLength, 'Notes cannot exceed 500 characters.')
      .transform((val) => (val === '' ? null : val))
      .nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.hoursPerDay + data.standbyHoursPerDay > 24 + 1e-9) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['standbyHoursPerDay'],
        message: `Active (${data.hoursPerDay} h) + standby (${data.standbyHoursPerDay} h) cannot exceed 24 hours per day.`,
      });
    }
  });

export const scenarioMetaSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter a scenario name.')
    .max(120, 'Scenario name cannot exceed 120 characters.'),
  description: z
    .string()
    .trim()
    .max(BLUEPRINT_LIMITS.notesMaxLength, 'Description cannot exceed 500 characters.')
    .transform((val) => (val === '' ? null : val))
    .nullable(),
});

export const recommendationCategorySchema = z.enum([
  'anomaly_review',
  'trend_watch',
  'saved_scenario',
  'standby_reduction',
  'efficient_replacement',
  'runtime_optimization',
  'data_quality',
]);

export const conservationActionSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Enter an action title.')
    .max(140, 'Action title cannot exceed 140 characters.'),
  description: z
    .string()
    .trim()
    .max(BLUEPRINT_LIMITS.notesMaxLength, 'Description cannot exceed 500 characters.')
    .transform((val) => (val === '' ? null : val))
    .nullable(),
  category: recommendationCategorySchema,
  status: z.enum(['planned', 'in_progress', 'completed']),
  difficulty: z.enum(['low', 'medium', 'high']),
  estimatedMonthlySavingKwh: z
    .number()
    .finite()
    .min(0, 'Estimated saving cannot be negative.')
    .max(BLUEPRINT_LIMITS.maxConsumptionKwh)
    .nullable(),
  estimatedMonthlySavingInr: z
    .number()
    .finite()
    .min(0, 'Estimated financial saving cannot be negative.')
    .max(BLUEPRINT_LIMITS.maxActualCostInr)
    .nullable(),
  linkedScenarioId: z
    .string()
    .trim()
    .max(BLUEPRINT_LIMITS.idMaxLength)
    .transform((val) => (val === '' ? null : val))
    .nullable(),
  linkedRecommendationKey: z
    .string()
    .trim()
    .max(BLUEPRINT_LIMITS.idMaxLength)
    .transform((val) => (val === '' ? null : val))
    .nullable(),
  targetDate: z
    .string()
    .trim()
    .refine((v) => v === '' || BLUEPRINT_LIMITS.isoDatePattern.test(v), {
      message: 'Target date must use YYYY-MM-DD format.',
    })
    .transform((val) => (val === '' ? null : val))
    .nullable(),
  notes: z
    .string()
    .trim()
    .max(BLUEPRINT_LIMITS.notesMaxLength, 'Notes cannot exceed 500 characters.')
    .transform((val) => (val === '' ? null : val))
    .nullable(),
});

export const reductionGoalSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Enter a goal title.')
      .max(140, 'Goal title cannot exceed 140 characters.'),
    metricType: z.enum(['kwh', 'percent', 'cost_inr']),
    targetValue: z
      .number({ message: 'Enter a valid target value.' })
      .finite('Target must be finite.')
      .gt(0, 'Target must be greater than 0.')
      .max(BLUEPRINT_LIMITS.maxActualCostInr),
    baselineKwh: z
      .number({ message: 'Enter a valid baseline kWh.' })
      .finite('Baseline kWh must be finite.')
      .gt(0, 'Baseline kWh must be greater than 0.')
      .max(BLUEPRINT_LIMITS.maxConsumptionKwh),
    baselineCostInr: z
      .number()
      .finite()
      .min(0)
      .max(BLUEPRINT_LIMITS.maxActualCostInr)
      .nullable(),
    baselinePeriodStart: z
      .string()
      .trim()
      .refine((v) => v === '' || BLUEPRINT_LIMITS.isoDatePattern.test(v), {
        message: 'Baseline start must use YYYY-MM-DD format.',
      })
      .transform((v) => (v === '' ? null : v))
      .nullable(),
    baselinePeriodEnd: z
      .string()
      .trim()
      .refine((v) => v === '' || BLUEPRINT_LIMITS.isoDatePattern.test(v), {
        message: 'Baseline end must use YYYY-MM-DD format.',
      })
      .transform((v) => (v === '' ? null : v))
      .nullable(),
    baselineRecordId: z
      .string()
      .trim()
      .max(BLUEPRINT_LIMITS.idMaxLength)
      .transform((v) => (v === '' ? null : v))
      .nullable(),
    baselineLabel: z
      .string()
      .trim()
      .min(1, 'Enter a baseline description.')
      .max(120, 'Baseline label cannot exceed 120 characters.'),
    targetDate: z
      .string()
      .trim()
      .regex(BLUEPRINT_LIMITS.isoDatePattern, 'Target date must use YYYY-MM-DD format.'),
    linkedScenarioId: z
      .string()
      .trim()
      .max(BLUEPRINT_LIMITS.idMaxLength)
      .transform((v) => (v === '' ? null : v))
      .nullable(),
    notes: z
      .string()
      .trim()
      .max(BLUEPRINT_LIMITS.notesMaxLength, 'Notes cannot exceed 500 characters.')
      .transform((v) => (v === '' ? null : v))
      .nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.metricType === 'percent' && data.targetValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetValue'],
        message: 'Percentage reduction target cannot exceed 100%.',
      });
    }
    if (data.metricType === 'kwh' && data.targetValue > data.baselineKwh) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetValue'],
        message: 'kWh reduction target cannot exceed the baseline consumption.',
      });
    }
  });


