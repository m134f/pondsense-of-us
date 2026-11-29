import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionRecord } from '../types';
import { recentHistoryLimit, upsertRecentHistoryRecord } from './historyRecords';

const reading = (id: string, second: number, timestamp = ''): SessionRecord => ({
  id, timestamp, recordedAt: Number.isFinite(second) ? new Date(Date.UTC(2026, 10, 29, 0, 0, second)).toISOString() : undefined,
  ph: 7, temperature: null, dissolvedOxygen: null, turbidity: null, ammonia: null, bestFish: '', score: null
});

test('saving a reading keeps the recent history bounded without truncating it to ten', () => {
  const rows = Array.from({ length: recentHistoryLimit }, (_, i) => reading(String(i), recentHistoryLimit - i));
  const saved = upsertRecentHistoryRecord(rows, reading('new', 120));
  assert.equal(saved.length, recentHistoryLimit);
  assert.equal(saved[0].id, 'new');
  assert.equal(saved.at(-1)?.id, '98');
});

test('a buffered sensor reading is ordered by sample time and duplicate IDs are replaced', () => {
  const existing = [reading('1', 30), reading('2', 10), reading('3', NaN, '11/28/2026, 4:00:00 PM')];
  const merged = upsertRecentHistoryRecord(existing, reading('sensor-2', 20));
  assert.deepEqual(merged.map(record => record.id), ['1', 'sensor-2', '2', '3']);
  const revised = upsertRecentHistoryRecord(merged, { ...reading('sensor-2', 20), turbidity: 0 });
  assert.deepEqual(revised.map(record => record.id), ['1', 'sensor-2', '2', '3']);
  assert.equal(revised[1].turbidity, 0);
});
