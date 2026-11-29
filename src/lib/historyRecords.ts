import type { SessionRecord } from '../types';
import { historyRecordDay } from './historyDates';

export const recentHistoryLimit = 100;

export function upsertRecentHistoryRecord(records: SessionRecord[], reading: SessionRecord) {
  const next = records.filter(record => record.id !== reading.id);
  const time = Date.parse(reading.recordedAt ?? '');
  const day = historyRecordDay(reading);
  const index = next.findIndex(record => {
    const previousTime = Date.parse(record.recordedAt ?? '');
    if (Number.isFinite(time) && Number.isFinite(previousTime)) return time >= previousTime;
    const previousDay = historyRecordDay(record);
    return day !== null && (previousDay === null || day >= previousDay);
  });
  next.splice(index < 0 ? next.length : index, 0, reading);
  return next.slice(0, recentHistoryLimit);
}
