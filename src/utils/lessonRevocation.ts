// 撤回已通过的正式课 / 赠送课。
//
// 剩余课时按「报名节数 − 已通过消课」计算（见 enrollmentBalance.packageUsage）。
// 把 status 从 approved 改成 rejected 之后，这一节不再占用剩余课时，当前周期的工资也不再把它算进课时提成。
// 学生档案上的 formalLessons / giftedLessons 是审核通过时另外减过的计数，这里按节加回，撤销时再减回去。
//
// 扣款只处理「已经发过工资」的课，避免和实时工资算两次：
// - 上课日期落在当前或更晚的考核周期：课时提成会随状态自动去掉，不写 payroll_adjustments。
// - 上课日期落在更早的考核周期：在当前开放周期写一笔负数调整。金额用这节课自己的报名：
//   学费 × 该报名 commissionPeriod 的锁定档位（全职 20%/30%/40%，兼职为固定比例）÷ 正式课时。
//   赠送课为 0，不写扣款文档。
// - 调整的 id、revocationId、lessonIds 由这批课决定。同一批不会写出两笔；手工扣款没有这些字段，原样保留。
//
// 过半、结课、无限课时不在这里改。按单节拒绝会把阶段奖金算乱。
// 固定课时报名如果是已结课，退回的课时在消课入口里用不成（只接受 active）。
// 这种报名改回进行中，并记下 reopenedFrom；撤销撤回且没有别的未恢复课时时再改回已结课。

import type { Enrollment, LessonRecord, PayrollAdjustment, StoreId, Student, Teacher } from '../types';
import { getPeriodForDate } from '../config';
import { calcLessonFee, formatMoney, getCurrentPeriodInfo } from './commission';
import { enrollmentDateLabel, isUnlimitedEnrollment, lockedQuote } from './enrollmentBalance';
import { roundMoney } from './payroll';

const PERIOD_RE = /^\d{4}-\d{2}$/;

export interface RevocationContext {
  lessons: readonly LessonRecord[];
  enrollments: readonly Enrollment[];
  students: readonly Student[];
  teachers: readonly Teacher[];
  adjustments: readonly PayrollAdjustment[];
  /** 默认取今天所在的考核周期。测试传入固定值，避免跟着日历变。 */
  currentPeriod?: string;
  now?: number;
}

export interface RevocationLine {
  lessonId: string;
  studentId: string;
  studentName: string;
  teacherId: string;
  teacherName: string;
  storeId: StoreId;
  date: string;
  course: string;
  enrollmentId: string;
  enrollmentLabel: string;
  kind: 'formal' | 'gifted';
  rate: number;
  rateText: string;
  amount: number;
  payrollPeriod: string;
  timing: 'current' | 'past' | 'future';
  timingText: string;
  reopenEnrollment: boolean;
}

export interface RevocationBlock {
  lessonId: string;
  studentName: string;
  date: string;
  course: string;
  reason: string;
}

export interface RevocationPatch {
  id: string;
  storeId: StoreId;
  /** null 表示删掉该字段。 */
  patch: Record<string, unknown>;
}

export interface RevocationWrites {
  lessonUpdates: RevocationPatch[];
  studentUpdates: RevocationPatch[];
  enrollmentUpdates: RevocationPatch[];
  adjustmentsToCreate: PayrollAdjustment[];
  adjustmentIdsToDelete: string[];
}

export interface RevocationPlan extends RevocationWrites {
  ready: boolean;
  summaryError: string;
  revocationId: string;
  lines: RevocationLine[];
  blocked: RevocationBlock[];
  totalFormalHours: number;
  totalGiftedHours: number;
  /** 记入当前周期的扣款，正数。 */
  totalDeduction: number;
  /** 本周期正式课：课时提成会直接去掉，不另记扣款。更晚周期另见 previewNotes。 */
  currentAutoCount: number;
  currentAutoAmount: number;
  previewNotes: string[];
}

export interface UndoPlan extends RevocationWrites {
  ready: boolean;
  error: string;
  revocationId: string;
  lessonCount: number;
}

export interface SchoolSnapshot {
  lessons: LessonRecord[];
  students: Student[];
  enrollments: Enrollment[];
  adjustments: PayrollAdjustment[];
}

const EMPTY_WRITES: RevocationWrites = {
  lessonUpdates: [],
  studentUpdates: [],
  enrollmentUpdates: [],
  adjustmentsToCreate: [],
  adjustmentIdsToDelete: [],
};

export function isRevocationAdjustment(item: Pick<PayrollAdjustment, 'lessonIds' | 'revocationId'> | null | undefined): boolean {
  if (!item) return false;
  return Boolean(item.revocationId || item.lessonIds?.length);
}

export function linkedAdjustmentGuidance(item: Pick<PayrollAdjustment, 'lessonIds' | 'revocationId'>): string | null {
  if (!isRevocationAdjustment(item)) return null;
  return '这条扣款由撤回课时自动生成，和已退回的课时绑在一起。请点「撤销撤回」，会同时恢复消课、学生课时，并删掉这条扣款。单独删除会让工资和课时对不上。';
}

export function revocationBatchId(lessonIds: readonly string[]): string {
  return `revoke-${fnv1a([...lessonIds].sort().join('|'))}`;
}

export function revocationBlockReason(lesson: LessonRecord | undefined, ctx: RevocationContext): string | null {
  if (!lesson) return '找不到这节消课';
  if (lesson.status !== 'approved') return '只有已通过的消课可以撤回';
  if (lesson.type === 'half') return '过半提成按阶段结算，不能按单节撤回，避免把过半奖金算乱';
  if (lesson.type === 'close') return '结课提成按阶段结算，不能按单节撤回，避免把结课奖金算乱';
  if (lesson.type !== 'formal' && lesson.type !== 'gifted') return '这种消课不能按单节撤回';
  if (lesson.revocationId) return '这节课还留着撤回标记，请先撤销撤回';

  const enrollment = ctx.enrollments.find(item => item.id === lesson.enrollmentId);
  if (!enrollment) return '找不到对应报名，无法按锁定比例计算';
  if (isUnlimitedEnrollment(enrollment)) return '无限课时不按单节计费，不能在这里撤回。过半和结课请在审核里处理';

  const student = ctx.students.find(item => item.id === lesson.studentId);
  if (!student) return '找不到学生档案，无法退回课时';
  const teacher = ctx.teachers.find(item => item.id === lesson.teacherId);
  if (!teacher) return '找不到任课老师，无法确定提成比例';
  if (lesson.type === 'formal' && (Number(enrollment.formalLessons) || 0) <= 0) {
    return '这份报名没有正式课时，算不出单节提成';
  }
  const payrollPeriod = payrollPeriodOf(lesson.date);
  if (!payrollPeriod) return '上课日期对不上考核周期，无法判断是否已经发过工资';
  if (linkedLessonIds(ctx.adjustments).has(lesson.id)) return '这节课已经有关联扣款，请先撤销那次撤回，不要重复扣';
  return null;
}

export function planLessonRevocation(ctx: RevocationContext, lessonIds: readonly string[]): RevocationPlan {
  const currentPeriod = resolveCurrentPeriod(ctx);
  const now = ctx.now ?? Date.now();
  const lines: RevocationLine[] = [];
  const blocked: RevocationBlock[] = [];
  const seen = new Set<string>();

  for (const rawId of lessonIds) {
    const lessonId = rawId.trim();
    if (!lessonId || seen.has(lessonId)) continue;
    seen.add(lessonId);
    const lesson = ctx.lessons.find(item => item.id === lessonId);
    const reason = revocationBlockReason(lesson, ctx);
    if (reason || !lesson) {
      blocked.push({
        lessonId,
        studentName: lesson?.studentName || '',
        date: lesson?.date || '',
        course: lesson?.course || '',
        reason: reason || '找不到这节消课',
      });
      continue;
    }
    lines.push(buildLine(lesson, ctx, currentPeriod));
  }

  const previewNotes = buildPreviewNotes(lines, currentPeriod);
  const totalFormalHours = lines.filter(line => line.kind === 'formal').length;
  const totalGiftedHours = lines.filter(line => line.kind === 'gifted').length;
  const totalDeduction = roundMoney(lines.filter(line => line.timing === 'past').reduce((sum, line) => sum + line.amount, 0));
  const autoLines = lines.filter(line => line.timing === 'current' && line.kind === 'formal');
  const currentAutoAmount = roundMoney(autoLines.reduce((sum, line) => sum + line.amount, 0));
  const ready = lines.length > 0 && blocked.length === 0;
  const summaryError = blocked.length > 0
    ? '勾选里有不能撤回的课时，请先取消后再确认。'
    : '';

  if (!ready) {
    return {
      ...EMPTY_WRITES,
      ready: false,
      summaryError,
      revocationId: '',
      lines,
      blocked,
      totalFormalHours,
      totalGiftedHours,
      totalDeduction,
      currentAutoCount: autoLines.length,
      currentAutoAmount,
      previewNotes,
    };
  }

  const revocationId = revocationBatchId(lines.map(line => line.lessonId));
  const lessonUpdates: RevocationPatch[] = lines.map(line => ({
    id: line.lessonId,
    storeId: line.storeId,
    patch: {
      status: 'rejected',
      revocationId,
      revokedAt: now,
      approvedBy: 'manager',
      approvedAt: now,
    },
  }));

  const studentDeltas = new Map<string, { formal: number; gifted: number }>();
  for (const line of lines) {
    const delta = studentDeltas.get(line.studentId) ?? { formal: 0, gifted: 0 };
    if (line.kind === 'formal') delta.formal += 1;
    else delta.gifted += 1;
    studentDeltas.set(line.studentId, delta);
  }
  const studentUpdates: RevocationPatch[] = [];
  for (const [studentId, delta] of studentDeltas) {
    const student = ctx.students.find(item => item.id === studentId);
    if (!student) continue;
    const patch: Record<string, unknown> = {};
    if (delta.formal) patch.formalLessons = student.formalLessons + delta.formal;
    if (delta.gifted) patch.giftedLessons = student.giftedLessons + delta.gifted;
    studentUpdates.push({ id: student.id, storeId: student.storeId, patch });
  }

  const enrollmentUpdates: RevocationPatch[] = [];
  const reopened = new Set<string>();
  for (const line of lines) {
    if (!line.reopenEnrollment || reopened.has(line.enrollmentId)) continue;
    const enrollment = ctx.enrollments.find(item => item.id === line.enrollmentId);
    if (!enrollment || enrollment.status !== 'completed') continue;
    reopened.add(enrollment.id);
    enrollmentUpdates.push({
      id: enrollment.id,
      storeId: enrollment.storeId,
      patch: { status: 'active', reopenedFrom: 'completed' },
    });
  }

  const adjustmentsToCreate = buildAdjustments(lines, ctx, currentPeriod, revocationId, now);

  return {
    ready: true,
    summaryError: '',
    revocationId,
    lines,
    blocked,
    totalFormalHours,
    totalGiftedHours,
    totalDeduction,
    currentAutoCount: autoLines.length,
    currentAutoAmount,
    previewNotes,
    lessonUpdates,
    studentUpdates,
    enrollmentUpdates,
    adjustmentsToCreate,
    adjustmentIdsToDelete: [],
  };
}

export function planUndoRevocation(
  ctx: RevocationContext,
  target: { revocationId?: string; adjustmentId?: string },
): UndoPlan {
  const revocationId = resolveUndoId(ctx, target);
  const empty = (error: string): UndoPlan => ({
    ...EMPTY_WRITES,
    ready: false,
    error,
    revocationId: revocationId || '',
    lessonCount: 0,
  });
  if (!revocationId) return empty('找不到这次撤回');

  const restoring = ctx.lessons.filter(lesson => lesson.revocationId === revocationId && lesson.status === 'rejected');
  if (restoring.length === 0) {
    return empty('找不到可以恢复的撤回记录。如果课已经是通过状态，请不要单独删除关联扣款。');
  }

  const lessonUpdates: RevocationPatch[] = restoring.map(lesson => ({
    id: lesson.id,
    storeId: lesson.storeId,
    patch: { status: 'approved', revocationId: null, revokedAt: null },
  }));

  const studentDeltas = new Map<string, { formal: number; gifted: number }>();
  for (const lesson of restoring) {
    if (lesson.type !== 'formal' && lesson.type !== 'gifted') continue;
    const delta = studentDeltas.get(lesson.studentId) ?? { formal: 0, gifted: 0 };
    if (lesson.type === 'formal') delta.formal += 1;
    else delta.gifted += 1;
    studentDeltas.set(lesson.studentId, delta);
  }
  const studentUpdates: RevocationPatch[] = [];
  for (const [studentId, delta] of studentDeltas) {
    const student = ctx.students.find(item => item.id === studentId);
    if (!student) continue;
    const patch: Record<string, unknown> = {};
    if (delta.formal) patch.formalLessons = Math.max(0, student.formalLessons - delta.formal);
    if (delta.gifted) patch.giftedLessons = Math.max(0, student.giftedLessons - delta.gifted);
    studentUpdates.push({ id: student.id, storeId: student.storeId, patch });
  }

  const restoredLessons = applyPatches(ctx.lessons, lessonUpdates);
  const enrollmentIds = new Set(restoring.map(lesson => lesson.enrollmentId));
  const enrollmentUpdates: RevocationPatch[] = [];
  for (const enrollmentId of enrollmentIds) {
    const enrollment = ctx.enrollments.find(item => item.id === enrollmentId);
    if (!enrollment || enrollment.reopenedFrom !== 'completed') continue;
    const stillRevoked = restoredLessons.some(lesson =>
      lesson.enrollmentId === enrollmentId && lesson.status === 'rejected' && Boolean(lesson.revocationId),
    );
    if (stillRevoked) continue;
    enrollmentUpdates.push({
      id: enrollment.id,
      storeId: enrollment.storeId,
      patch: { status: 'completed', reopenedFrom: null },
    });
  }

  const restoredIds = new Set(restoring.map(lesson => lesson.id));
  const adjustmentIdsToDelete = ctx.adjustments.filter(item => {
    if (item.revocationId === revocationId) return true;
    if (!item.lessonIds?.length) return false;
    return item.lessonIds.every(id => restoredIds.has(id));
  }).map(item => item.id);

  return {
    ready: true,
    error: '',
    revocationId,
    lessonCount: restoring.length,
    lessonUpdates,
    studentUpdates,
    enrollmentUpdates,
    adjustmentsToCreate: [],
    adjustmentIdsToDelete,
  };
}

export function applyRevocationWrites(state: SchoolSnapshot, writes: RevocationWrites): SchoolSnapshot {
  return {
    lessons: applyPatches(state.lessons, writes.lessonUpdates),
    students: applyPatches(state.students, writes.studentUpdates),
    enrollments: applyPatches(state.enrollments, writes.enrollmentUpdates),
    adjustments: mergeAdjustments(state.adjustments, writes.adjustmentsToCreate, writes.adjustmentIdsToDelete),
  };
}

function buildLine(lesson: LessonRecord, ctx: RevocationContext, currentPeriod: string): RevocationLine {
  const enrollment = ctx.enrollments.find(item => item.id === lesson.enrollmentId)!;
  const teacher = ctx.teachers.find(item => item.id === lesson.teacherId)!;
  const quote = lockedQuote(enrollment, [...ctx.enrollments], teacher);
  const kind = lesson.type === 'gifted' ? 'gifted' : 'formal';
  const amount = kind === 'gifted'
    ? 0
    : calcLessonFee(Number(enrollment.price) || 0, quote.rate, Number(enrollment.formalLessons) || 0);
  const payrollPeriod = payrollPeriodOf(lesson.date) || currentPeriod;
  const timing = classifyTiming(payrollPeriod, currentPeriod);
  const course = enrollment.course || lesson.course;
  return {
    lessonId: lesson.id,
    studentId: lesson.studentId,
    studentName: lesson.studentName,
    teacherId: lesson.teacherId,
    teacherName: teacher.name,
    storeId: lesson.storeId,
    date: lesson.date,
    course,
    enrollmentId: enrollment.id,
    enrollmentLabel: `${enrollmentDateLabel(enrollment.enrollmentDate)} · ${course}`,
    kind,
    rate: quote.rate,
    rateText: quote.fixed ? `兼职${quote.label}` : quote.label,
    amount,
    payrollPeriod,
    timing,
    timingText: describeTiming(timing, kind, amount),
    reopenEnrollment: enrollment.status === 'completed',
  };
}

function describeTiming(timing: RevocationLine['timing'], kind: 'formal' | 'gifted', amount: number): string {
  if (kind === 'gifted') {
    return timing === 'past' ? '往期赠送课，退回 1 节，扣款 ¥0.00' : '赠送课，退回 1 节，扣款 ¥0.00';
  }
  if (timing === 'past') return `往期已发放，从本周期课时提成扣回 ${formatMoney(amount)}`;
  if (timing === 'future') return `尚未到结算周期，撤回后从该周期课时提成自动去掉 ${formatMoney(amount)}，不另记扣款`;
  return `本周期尚未发放，撤回后从当前课时提成自动去掉 ${formatMoney(amount)}，不另记扣款`;
}

function buildPreviewNotes(lines: RevocationLine[], currentPeriod: string): string[] {
  if (lines.length === 0) return [];
  const notes: string[] = [];
  const formal = lines.filter(line => line.kind === 'formal').length;
  const gifted = lines.filter(line => line.kind === 'gifted').length;
  const hours: string[] = [];
  if (formal) hours.push(`正式 ${formal} 节`);
  if (gifted) hours.push(`赠送 ${gifted} 节`);
  if (hours.length) notes.push(`退回课时：${hours.join('，')}`);

  const pastPaid = lines.filter(line => line.timing === 'past' && line.amount > 0);
  if (pastPaid.length > 0) {
    const total = roundMoney(pastPaid.reduce((sum, line) => sum + line.amount, 0));
    notes.push(`往期 ${pastPaid.length} 节已发放，在本周期 ${currentPeriod} 自动扣款 ${formatMoney(total)}，不需要手填金额`);
  }
  const current = lines.filter(line => line.timing === 'current' && line.kind === 'formal');
  if (current.length > 0) {
    const total = roundMoney(current.reduce((sum, line) => sum + line.amount, 0));
    notes.push(`本周期 ${current.length} 节尚未发放，课时提成会自动减少 ${formatMoney(total)}，不再另记扣款，避免扣两次`);
  }
  const future = lines.filter(line => line.timing === 'future' && line.kind === 'formal');
  if (future.length > 0) {
    notes.push(`还有 ${future.length} 节在更晚的周期，撤回后从那个周期的课时提成去掉，不另记扣款`);
  }
  if (gifted > 0) notes.push(`赠送 ${gifted} 节只退课时，扣款 ¥0.00`);
  if (lines.some(line => line.reopenEnrollment)) notes.push('已结课的报名会改回进行中，退回的课时可以继续消');
  return notes;
}

function buildAdjustments(
  lines: RevocationLine[],
  ctx: RevocationContext,
  currentPeriod: string,
  revocationId: string,
  now: number,
): PayrollAdjustment[] {
  const teacherIds = [...new Set(lines.map(line => line.teacherId))];
  const created: PayrollAdjustment[] = [];
  for (const teacherId of teacherIds) {
    const teacher = ctx.teachers.find(item => item.id === teacherId);
    if (!teacher) continue;
    const past = lines.filter(line => line.teacherId === teacherId && line.timing === 'past');
    const amount = roundMoney(past.reduce((sum, line) => sum + line.amount, 0));
    if (past.length === 0 || amount === 0) continue;
    created.push({
      id: `${revocationId}-${teacherId}`,
      teacherId,
      teacherName: teacher.name,
      storeId: teacher.storeId,
      period: currentPeriod,
      amount: roundMoney(-amount),
      note: buildRevocationNote(past),
      createdAt: now,
      lessonIds: past.map(line => line.lessonId).sort(),
      revocationId,
    });
  }
  return created;
}

function buildRevocationNote(lines: RevocationLine[]): string {
  const groups = new Map<string, RevocationLine[]>();
  for (const line of lines) {
    const key = `${line.studentId}|${line.enrollmentId}|${line.kind}|${line.rateText}|${line.amount.toFixed(2)}`;
    const bucket = groups.get(key);
    if (bucket) bucket.push(line);
    else groups.set(key, [line]);
  }
  const ordered = [...groups.values()].sort((a, b) => {
    const left = earliestDate(a);
    const right = earliestDate(b);
    if (left !== right) return left.localeCompare(right);
    return a[0].lessonId.localeCompare(b[0].lessonId);
  });
  const parts = ordered.map(group => {
    const sample = group[0];
    const dates = [...group].sort((a, b) => a.date.localeCompare(b.date)).map(line => cnDate(line.date)).join('、');
    if (sample.kind === 'gifted') {
      return `${sample.studentName} ${dates} ${sample.course}赠送 ${group.length} 节，扣款 ¥0.00`;
    }
    if (group.length === 1) {
      return `${sample.studentName} ${dates} ${sample.course} 1 节，锁定 ${sample.rateText}，${formatMoney(sample.amount)}`;
    }
    const total = roundMoney(group.reduce((sum, line) => sum + line.amount, 0));
    return `${sample.studentName} ${dates} ${sample.course} ${group.length} 节，锁定 ${sample.rateText}，每节 ${formatMoney(sample.amount)}，合计 ${formatMoney(total)}`;
  });
  return `撤回已发放课时：${parts.join('；')}`;
}

function resolveUndoId(ctx: RevocationContext, target: { revocationId?: string; adjustmentId?: string }): string {
  if (target.revocationId) return target.revocationId;
  if (!target.adjustmentId) return '';
  const adjustment = ctx.adjustments.find(item => item.id === target.adjustmentId);
  if (!adjustment) return '';
  if (adjustment.revocationId) return adjustment.revocationId;
  const linkedLesson = ctx.lessons.find(lesson => adjustment.lessonIds?.includes(lesson.id) && lesson.revocationId);
  return linkedLesson?.revocationId || '';
}

function resolveCurrentPeriod(ctx: RevocationContext): string {
  if (ctx.currentPeriod && PERIOD_RE.test(ctx.currentPeriod)) return ctx.currentPeriod;
  return getCurrentPeriodInfo().period;
}

function payrollPeriodOf(date: string): string | null {
  const period = getPeriodForDate(date);
  return PERIOD_RE.test(period) ? period : null;
}

function classifyTiming(period: string, currentPeriod: string): RevocationLine['timing'] {
  if (period < currentPeriod) return 'past';
  if (period > currentPeriod) return 'future';
  return 'current';
}

function linkedLessonIds(adjustments: readonly PayrollAdjustment[]): Set<string> {
  const ids = new Set<string>();
  for (const item of adjustments) {
    for (const id of item.lessonIds ?? []) ids.add(id);
  }
  return ids;
}

function earliestDate(lines: RevocationLine[]): string {
  return [...lines].sort((a, b) => a.date.localeCompare(b.date))[0]?.date || '';
}

function cnDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!match) return date;
  return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function applyPatches<T extends { id: string }>(rows: readonly T[], updates: readonly RevocationPatch[]): T[] {
  const byId = new Map(updates.map(item => [item.id, item.patch]));
  return rows.map(row => {
    const patch = byId.get(row.id);
    if (!patch) return row;
    const next: Record<string, unknown> = { ...row };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete next[key];
      else next[key] = value;
    }
    return next as T;
  });
}

function mergeAdjustments(
  existing: readonly PayrollAdjustment[],
  created: readonly PayrollAdjustment[],
  deleted: readonly string[],
): PayrollAdjustment[] {
  const drop = new Set(deleted);
  const map = new Map<string, PayrollAdjustment>();
  for (const item of existing) {
    if (!drop.has(item.id)) map.set(item.id, item);
  }
  for (const item of created) {
    if (!drop.has(item.id)) map.set(item.id, item);
  }
  return [...map.values()];
}
