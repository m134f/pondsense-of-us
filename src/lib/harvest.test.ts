import assert from "node:assert/strict";
import test from "node:test";
import { daysUntilHarvest, estimatedRemainingStock, harvestReminderDue, harvestStock, positiveStockKg, stockedAmount } from "./harvest";

test('stocking validates one unit without converting units and accepts legacy count requests', () => {
  assert.deepEqual(stockedAmount({ stockedCount: '200' }), { stockedCount: 200, stockedWeightKg: null });
  assert.deepEqual(stockedAmount({ stockingMethod: 'weight', stockedCount: null, stockedWeightKg: '50.125' }), {
    stockedCount: null, stockedWeightKg: 50.125
  });
  for (const input of [{ stockedCount: 1.5 }, { stockedCount: true }, { stockedCount: 0 },
    { stockingMethod: 'weight', stockedWeightKg: 50, stockedCount: 100 }, { stockingMethod: 'weight' },
    { stockingMethod: 'weight', stockedWeightKg: 0 }, { stockingMethod: 'weight', stockedWeightKg: -1 }]) {
    assert.equal(stockedAmount(input), null);
  }
  assert.equal(positiveStockKg('0.001'), 0.001);
  assert.equal(positiveStockKg('0.0009'), null);
  assert.equal(positiveStockKg('1e2'), null);
});

test('survival requires counts and weight records never imply a fish or biomass balance', () => {
  assert.deepEqual(harvestStock(null, [{ deadCount: null, deadWeightKg: 1.25 }, { deadCount: 4, deadWeightKg: 0.275 }], [{ fishCount: null }]), {
    stocked: null, dead: 4, deadWeightKg: 1.525, harvested: 0, remaining: null, uncounted: 2, survival: null
  });
  assert.equal(harvestStock(null, [{ deadCount: 2 }], [{ fishCount: 20 }], true).survival, null);
  assert.equal(harvestStock(100, [{ deadCount: 5 }], [{ fishCount: 40 }]).survival, 95);
  assert.equal(harvestStock(100, [{ deadCount: 5 }], [{ fishCount: 95 }], true).survival, 95);
  assert.equal(harvestStock(100, [{ deadCount: 5 }], [{ fishCount: 40 }], true).survival, null);
  assert.equal(harvestStock(100, [], [{ fishCount: null }], true).survival, null);
});

test("partial harvests and mortality reduce estimated remaining stock", () => {
  assert.equal(estimatedRemainingStock(100, [{ deadCount: 3 }, { deadCount: 2 }], [{ fishCount: 10 }, { fishCount: 5 }]), 80);
});

test("unknown harvested fish count is not invented", () => {
  assert.equal(estimatedRemainingStock(100, [], [{ fishCount: null }]), 100);
});

test("reminders appear at seven, one, and zero days, with overdue distinct", () => {
  assert.equal(daysUntilHarvest("2026-11-05", "2026-11-06"), -1);
  assert.equal(harvestReminderDue("2026-11-12", "2026-11-05"), true);
  assert.equal(harvestReminderDue("2026-11-06", "2026-11-05"), true);
  assert.equal(harvestReminderDue("2026-11-05", "2026-11-05"), true);
  assert.equal(harvestReminderDue("2026-11-07", "2026-11-05"), false);
});
