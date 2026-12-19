// Firestore 查询约定：只用单字段条件，避免生产环境缺少复合索引而失败。
// 同一字段上的区间（date >= start 且 date <= end）可以使用自动单字段索引。
// 禁止：where 一个字段 + orderBy 另一个字段；禁止多个不同字段的不等式。

import {
  collection,
  query,
  where,
  type Firestore,
  type Query,
  type CollectionReference,
} from 'firebase/firestore';
import { getCurrentPeriodInfo } from '../utils/commission';

export const PAGE_SIZE = 20;
export const FIRESTORE_IN_LIMIT = 30;

export function storeCollection(db: Firestore, name: string, storeId: string): CollectionReference {
  return collection(db, `${name}_${storeId}`);
}

/** 当前考核周期的日期闭区间，与页面上「当前周期」筛选口径一致。 */
export function currentPeriodDateBounds(): { start: string; end: string; period: string } {
  const period = getCurrentPeriodInfo();
  return { start: period.start, end: period.end, period: period.period };
}

export function dateInPeriod(date: string | undefined, start: string, end: string): boolean {
  if (!date) return false;
  return date >= start && date <= end;
}

/** 单字段日期区间。不要再叠加 teacherId / status。 */
export function periodDateQuery(col: CollectionReference, start: string, end: string): Query {
  return query(col, where('date', '>=', start), where('date', '<=', end));
}

export function equalityQuery(col: CollectionReference, field: string, value: string): Query {
  return query(col, where(field, '==', value));
}

export function studentIdInQuery(col: CollectionReference, studentIds: string[]): Query | null {
  const ids = [...new Set(studentIds.filter(Boolean))].slice(0, FIRESTORE_IN_LIMIT);
  if (ids.length === 0) return null;
  if (ids.length === 1) return query(col, where('studentId', '==', ids[0]));
  return query(col, where('studentId', 'in', ids));
}

export function chunkIds(ids: string[], size = FIRESTORE_IN_LIMIT): string[][] {
  const unique = [...new Set(ids.filter(Boolean))];
  const out: string[][] = [];
  for (let i = 0; i < unique.length; i += size) out.push(unique.slice(i, i + size));
  return out;
}

export function lessonInCurrentView(
  lesson: { date?: string; status?: string; type?: string; revokedAt?: number; revocationId?: string },
  start: string,
  end: string,
  showHistory: boolean,
): boolean {
  if (showHistory) return true;
  if (lesson.status === 'pending') return true;
  if (lesson.revokedAt || lesson.revocationId) return true;
  if (lesson.type === 'half' || lesson.type === 'close') return true;
  return dateInPeriod(lesson.date, start, end);
}

export function scheduleInCurrentView(
  schedule: { date?: string },
  start: string,
  end: string,
  showHistory: boolean,
): boolean {
  if (showHistory) return true;
  return dateInPeriod(schedule.date, start, end);
}
