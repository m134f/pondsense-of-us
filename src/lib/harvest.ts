export type StockingMethod = 'quantity' | 'weight';
export type HarvestCountRecord = { deadCount: number | null; deadWeightKg?: number | null };
export type HarvestFishRecord = { fishCount: number | null };

export const harvestCountMax = 1_000_000_000;
export const harvestStockKgMax = 1_000_000_000;

function positiveMeasure(value: unknown, pattern: RegExp, max: number) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (!pattern.test(String(value))) return null;
  const amount = Number(value);
  return amount > 0 && amount <= max ? amount : null;
}

export const positiveFishCount = (value: unknown) => positiveMeasure(value, /^\d+$/, harvestCountMax);
export const positiveStockKg = (value: unknown) => positiveMeasure(value, /^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/, harvestStockKgMax);

export function stockedAmount(input: { stockingMethod?: unknown; stockedCount?: unknown; stockedWeightKg?: unknown }) {
  const method = input.stockingMethod === undefined ? 'quantity' : input.stockingMethod;
  const blank = (value: unknown) => value == null || value === '';
  if (method === 'quantity' && blank(input.stockedWeightKg)) {
    const stockedCount = positiveFishCount(input.stockedCount);
    return stockedCount === null ? null : { stockedCount, stockedWeightKg: null };
  }
  if (method === 'weight' && blank(input.stockedCount)) {
    const stockedWeightKg = positiveStockKg(input.stockedWeightKg);
    return stockedWeightKg === null ? null : { stockedCount: null, stockedWeightKg };
  }
  return null;
}

export function harvestStock(
  stockedCount: number | null,
  mortalities: HarvestCountRecord[],
  harvests: HarvestFishRecord[],
  closed = false
) {
  const dead = mortalities.reduce((sum, record) => sum + Number(record.deadCount ?? 0), 0);
  const harvested = harvests.reduce((sum, record) => sum + Number(record.fishCount ?? 0), 0);
  const deathWeights = mortalities.flatMap(record => record.deadWeightKg == null ? [] : [record.deadWeightKg]);
  const deadWeightKg = deathWeights.length ? deathWeights.reduce((sum, kg) => sum + Math.round(kg * 1000), 0) / 1000 : null;
  const stocked = positiveFishCount(stockedCount);
  const remaining = stocked === null ? null : Math.max(0, stocked - dead - harvested);
  const uncounted = harvests.filter(record => record.fishCount == null).length + mortalities.filter(record => record.deadCount == null).length;
  const survival = stocked === null || uncounted > 0 || dead + harvested > stocked || (closed && remaining !== 0)
    ? null : (stocked - dead) / stocked * 100;
  return { stocked, dead, deadWeightKg, harvested, remaining, uncounted, survival };
}

export function estimatedRemainingStock(stockedCount: number, mortalities: HarvestCountRecord[], harvests: HarvestFishRecord[]) {
  return harvestStock(stockedCount, mortalities, harvests).remaining;
}

export function daysUntilHarvest(targetDate: string, today: string) {
  return Math.round((Date.parse(`${targetDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

export function harvestReminderDue(targetDate: string, today: string) {
  return daysUntilHarvest(targetDate, today) < 0 || [7, 1, 0].includes(daysUntilHarvest(targetDate, today));
}

export function harvestStage(target: string, today: string, completed = false) {
  if (completed) return 'completed';
  const days = daysUntilHarvest(target, today);
  return days < 0 ? 'overdue' : days === 0 ? 'due' : days <= 7 ? 'approaching' : 'planned';
}
export function recentMortality(records: Array<{ mortalityDate: string; deadCount: number }>, today: string) {
  return records.filter(r => { const age = daysUntilHarvest(r.mortalityDate, today); return age <= 0 && age >= -6; })
    .reduce((sum, r) => sum + Number(r.deadCount), 0);
}
export function csvCell(value: unknown) {
  const text = String(value ?? '');
  return `"${(/^[\s]*[=+@-]/.test(text) ? "'" + text : text).replaceAll('"', '""')}"`;
}
