import assert from 'node:assert/strict';
import type { Enrollment, LessonRecord, PayrollAdjustment, Student, Teacher } from '../src/types.ts';
import { formatMoney } from '../src/utils/commission.ts';
import { chooseFifoEnrollment, packageUsage } from '../src/utils/enrollmentBalance.ts';
import { isRevokedLesson, lessonMatchesStatusFilter, lessonReviewLabel } from '../src/utils/lessonStatus.ts';
import {
  applyRevocationWrites,
  linkedAdjustmentGuidance,
  planLessonRevocation,
  planUndoRevocation,
  revocationBlockReason,
  type RevocationContext,
  type SchoolSnapshot,
} from '../src/utils/lessonRevocation.ts';
import { buildPayrollReport, readPayrollAdjustment, roundMoney } from '../src/utils/payroll.ts';

const CURRENT = '2026-12';
const MANUAL_ID = 'ye-2026-11-tang-jiayi';
const MANUAL_NOTE = '唐嘉忆 2026-11-10 多验的一节已改为拒绝，课时费 ¥79.00 此前已发放，此次扣回';

function teacher(partial: Partial<Teacher> & Pick<Teacher, 'id' | 'name'>): Teacher {
  return { storeId: 'chebei', role: 'teacher', ...partial };
}

function student(partial: Partial<Student> & Pick<Student, 'id' | 'name' | 'formalLessons' | 'giftedLessons'>): Student {
  return {
    phone: '',
    storeId: 'chebei',
    teacherId: 'ye',
    totalFormal: partial.formalLessons,
    note: '',
    createdAt: 1,
    ...partial,
  };
}

function enrollment(partial: Partial<Enrollment> & Pick<Enrollment, 'id' | 'price' | 'formalLessons' | 'commissionPeriod'>): Enrollment {
  return {
    studentId: 'tang',
    studentName: '唐嘉忆',
    course: '声乐初级',
    courseType: 'fixed',
    teacherId: 'ye',
    storeId: 'chebei',
    enrollmentDate: `${partial.commissionPeriod}-16`,
    commissionRate: 0.2,
    giftedLessons: 0,
    lessonsPerSession: 0,
    isUnlimited: false,
    unlimitedHalfApproved: false,
    status: 'active',
    createdAt: 1,
    ...partial,
  };
}

function lesson(partial: Partial<LessonRecord> & Pick<LessonRecord, 'id' | 'date' | 'enrollmentId'>): LessonRecord {
  return {
    studentId: 'tang',
    studentName: '唐嘉忆',
    course: '声乐初级',
    teacherId: 'ye',
    storeId: 'chebei',
    type: 'formal',
    commissionAmount: 1,
    status: 'approved',
    createdAt: 1,
    ...partial,
  };
}

function manualAdjustment(): PayrollAdjustment {
  return {
    id: MANUAL_ID,
    teacherId: 'ye',
    teacherName: '叶老师',
    storeId: 'chebei',
    period: CURRENT,
    amount: -79,
    note: MANUAL_NOTE,
  };
}

function ye(): Teacher {
  return teacher({ id: 'ye', name: '叶老师' });
}

function context(snapshot: SchoolSnapshot, teachers: Teacher[]): RevocationContext {
  return { ...snapshot, teachers, currentPeriod: CURRENT, now: 1_700_000_000_000 };
}

function payroll(snapshot: SchoolSnapshot, teachers: Teacher[], from = '2026-10', to = CURRENT) {
  return buildPayrollReport({
    teachers,
    enrollments: snapshot.enrollments,
    lessons: snapshot.lessons,
    adjustments: snapshot.adjustments,
    storeId: 'all',
    fromPeriod: from,
    toPeriod: to,
  });
}

function cell(snapshot: SchoolSnapshot, teachers: Teacher[], teacherId: string, period: string) {
  const row = payroll(snapshot, teachers).details.find(item => item.teacherId === teacherId && item.period === period);
  assert.ok(row, `${teacherId} ${period}`);
  return row;
}

function apply(snapshot: SchoolSnapshot, writes: Parameters<typeof applyRevocationWrites>[1]): SchoolSnapshot {
  return applyRevocationWrites(snapshot, writes);
}

const parsedManual = readPayrollAdjustment(MANUAL_ID, {
  teacherId: 'ye',
  teacherName: '叶老师',
  storeId: 'chebei',
  period: '2026-11',
  amount: '-79.00',
  note: `  ${MANUAL_NOTE}  `,
});
assert.ok(parsedManual);
assert.equal(parsedManual.amount, -79);
assert.equal(parsedManual.note, MANUAL_NOTE);
assert.equal(parsedManual.lessonIds, undefined);
assert.equal(parsedManual.revocationId, undefined);
assert.equal(linkedAdjustmentGuidance(parsedManual), null);

const parsedLinked = readPayrollAdjustment('revoke-demo-ye', {
  teacherId: 'ye',
  storeId: 'chebei',
  period: CURRENT,
  amount: -160,
  note: '撤回已发放课时：唐嘉忆',
  lessonIds: ['past-a', ' ', 3],
  revocationId: ' revoke-demo ',
});
assert.ok(parsedLinked);
assert.deepEqual(parsedLinked.lessonIds, ['past-a']);
assert.equal(parsedLinked.revocationId, 'revoke-demo');
assert.ok(linkedAdjustmentGuidance(parsedLinked)?.includes('撤销撤回'));

// 当前周期两节：课时提成只降一次，不写扣款，原有手工扣款不动。
{
  const teachers = [ye()];
  const basic = enrollment({ id: 'basic', price: 8000, formalLessons: 10, commissionPeriod: '2026-09', course: '声乐初级' });
  const snapshot: SchoolSnapshot = {
    students: [student({ id: 'tang', name: '唐嘉忆', formalLessons: 8, giftedLessons: 0 })],
    enrollments: [basic],
    lessons: [
      lesson({ id: 'now-1', enrollmentId: 'basic', date: '2026-12-16', course: '声乐初级' }),
      lesson({ id: 'now-2', enrollmentId: 'basic', date: '2026-12-18', course: '声乐初级' }),
    ],
    adjustments: [manualAdjustment()],
  };
  const before = cell(snapshot, teachers, 'ye', CURRENT);
  assert.equal(before.formalLessons, 2);
  assert.equal(before.adjustment, -79);
  const first = planLessonRevocation(context(snapshot, teachers), ['now-1', 'now-2']);
  const second = planLessonRevocation(context(snapshot, teachers), ['now-2', 'now-1']);
  assert.equal(first.ready, true);
  assert.equal(first.adjustmentsToCreate.length, 0);
  assert.equal(first.totalDeduction, 0);
  assert.equal(first.currentAutoCount, 2);
  assert.equal(first.currentAutoAmount, 320);
  assert.equal(first.lines[0].rateText, '20%');
  assert.equal(first.lines[0].amount, 160);
  assert.ok(first.previewNotes.some(note => note.includes('不再另记扣款') && note.includes('避免扣两次')));
  assert.equal(first.revocationId, second.revocationId);
  const next = apply(snapshot, first);
  assert.equal(next.adjustments.length, 1);
  assert.equal(next.adjustments[0].id, MANUAL_ID);
  assert.equal(next.adjustments[0].amount, -79);
  assert.equal(next.adjustments[0].note, MANUAL_NOTE);
  assert.equal(next.adjustments[0].lessonIds, undefined);
  assert.equal(next.students[0].formalLessons, 10);
  assert.equal(packageUsage(next.enrollments[0], next.lessons).formalRemaining, 10);
  assert.equal(next.enrollments[0].status, 'active');
  assert.equal(next.enrollments[0].reopenedFrom, undefined);
  assert.ok(next.lessons.every(item => item.status === 'rejected' && item.revocationId === first.revocationId));
  const after = cell(next, teachers, 'ye', CURRENT);
  assert.equal(after.formalLessons, 0);
  assert.equal(after.lessonCommission, before.lessonCommission - 320);
  assert.equal(after.payable, roundMoney(before.payable - 320));
  assert.equal(after.adjustment, -79);
  assert.equal(after.halfCommission, before.halfCommission);
  const again = planLessonRevocation(context(next, teachers), ['now-1', 'now-2']);
  assert.equal(again.ready, false);
  assert.equal(again.adjustmentsToCreate.length, 0);
}

// 往期两节、两份报名、不同锁定比例：当前周期只记一笔自动扣款。
{
  const teachers = [ye()];
  const basic = enrollment({ id: 'basic', price: 8000, formalLessons: 10, commissionPeriod: '2026-07', course: '声乐初级', giftedLessons: 1 });
  const advanced = enrollment({
    id: 'advanced',
    price: 42000,
    formalLessons: 20,
    commissionPeriod: '2026-06',
    course: '声乐高级',
    createdAt: 2,
  });
  const snapshot: SchoolSnapshot = {
    students: [student({ id: 'tang', name: '唐嘉忆', formalLessons: 27, giftedLessons: 0 })],
    enrollments: [basic, advanced],
    lessons: [
      lesson({ id: 'past-a', enrollmentId: 'basic', date: '2026-10-20', course: '声乐初级' }),
      lesson({ id: 'past-b', enrollmentId: 'basic', date: '2026-10-22', course: '声乐初级' }),
      lesson({ id: 'gift-a', enrollmentId: 'basic', date: '2026-10-25', course: '声乐初级', type: 'gifted' }),
      lesson({ id: 'past-adv', enrollmentId: 'advanced', date: '2026-11-20', course: '声乐高级' }),
    ],
    adjustments: [manualAdjustment()],
  };
  const multi = planLessonRevocation(context(snapshot, teachers), ['past-b', 'past-a']);
  assert.equal(multi.ready, true);
  assert.equal(multi.totalDeduction, 320);
  assert.equal(multi.adjustmentsToCreate.length, 1);
  assert.equal(multi.adjustmentsToCreate[0].amount, -320);
  assert.equal(multi.adjustmentsToCreate[0].period, CURRENT);
  assert.deepEqual(multi.adjustmentsToCreate[0].lessonIds, ['past-a', 'past-b']);
  assert.equal(multi.adjustmentsToCreate[0].id, `${multi.revocationId}-ye`);
  assert.equal(
    multi.adjustmentsToCreate[0].note,
    `撤回已发放课时：唐嘉忆 2026年10月20日、2026年10月22日 声乐初级 2 节，锁定 20%，每节 ${formatMoney(160)}，合计 ${formatMoney(320)}`,
  );
  const again = planLessonRevocation(context(snapshot, teachers), ['past-a', 'past-b']);
  assert.equal(again.adjustmentsToCreate[0].id, multi.adjustmentsToCreate[0].id);

  const mixed = planLessonRevocation(context(snapshot, teachers), ['past-a', 'gift-a', 'past-adv']);
  assert.equal(mixed.ready, true);
  assert.equal(mixed.totalFormalHours, 2);
  assert.equal(mixed.totalGiftedHours, 1);
  assert.equal(mixed.totalDeduction, 790);
  assert.equal(mixed.lines.find(item => item.lessonId === 'past-a')?.amount, 160);
  assert.equal(mixed.lines.find(item => item.lessonId === 'past-adv')?.amount, 630);
  assert.equal(mixed.lines.find(item => item.lessonId === 'past-adv')?.rateText, '30%');
  assert.equal(mixed.lines.find(item => item.lessonId === 'gift-a')?.amount, 0);
  assert.ok(mixed.lines.find(item => item.lessonId === 'gift-a')?.timingText.includes('¥0.00'));
  assert.equal(mixed.adjustmentsToCreate.length, 1);
  assert.equal(mixed.adjustmentsToCreate[0].amount, -790);
  assert.deepEqual(mixed.adjustmentsToCreate[0].lessonIds, ['gift-a', 'past-a', 'past-adv']);
  assert.equal(
    mixed.adjustmentsToCreate[0].note,
    `撤回已发放课时：唐嘉忆 2026年10月20日 声乐初级 1 节，锁定 20%，${formatMoney(160)}；唐嘉忆 2026年10月25日 声乐初级赠送 1 节，扣款 ¥0.00；唐嘉忆 2026年11月20日 声乐高级 1 节，锁定 30%，${formatMoney(630)}`,
  );

  const beforeCurrent = cell(snapshot, teachers, 'ye', CURRENT);
  const beforeOctober = cell(snapshot, teachers, 'ye', '2026-10');
  const beforeNovember = cell(snapshot, teachers, 'ye', '2026-11');
  const next = apply(snapshot, mixed);
  assert.equal(next.students[0].formalLessons, 29);
  assert.equal(next.students[0].giftedLessons, 1);
  assert.equal(packageUsage(next.enrollments[0], next.lessons).formalRemaining, 9);
  assert.equal(packageUsage(next.enrollments[0], next.lessons).giftedRemaining, 1);
  assert.equal(packageUsage(next.enrollments[1], next.lessons).formalRemaining, 20);
  const afterCurrent = cell(next, teachers, 'ye', CURRENT);
  const afterOctober = cell(next, teachers, 'ye', '2026-10');
  const afterNovember = cell(next, teachers, 'ye', '2026-11');
  assert.equal(afterCurrent.lessonCommission, beforeCurrent.lessonCommission - 790);
  assert.equal(afterCurrent.payable, roundMoney(beforeCurrent.payable - 790));
  assert.equal(afterCurrent.adjustment, -79 - 790);
  assert.equal(afterCurrent.adjustmentNotes.filter(item => item.id === MANUAL_ID).length, 1);
  assert.equal(afterOctober.lessonCommission, beforeOctober.lessonCommission - 160);
  assert.equal(afterNovember.lessonCommission, beforeNovember.lessonCommission - 630);
  assert.equal(next.adjustments.filter(item => item.revocationId).length, 1);

  const undone = planUndoRevocation(context(next, teachers), { adjustmentId: mixed.adjustmentsToCreate[0].id });
  assert.equal(undone.ready, true);
  assert.equal(undone.lessonCount, 3);
  assert.deepEqual(undone.adjustmentIdsToDelete, [mixed.adjustmentsToCreate[0].id]);
  const restored = apply(next, undone);
  assert.equal(restored.students[0].formalLessons, 27);
  assert.equal(restored.students[0].giftedLessons, 0);
  assert.ok(restored.lessons.every(item => item.status === 'approved' && item.revocationId === undefined));
  assert.equal(restored.adjustments.length, 1);
  assert.equal(restored.adjustments[0].id, MANUAL_ID);
  assert.equal(cell(restored, teachers, 'ye', CURRENT).payable, beforeCurrent.payable);
  assert.equal(cell(restored, teachers, 'ye', '2026-10').lessonCommission, beforeOctober.lessonCommission);
  assert.equal(cell(restored, teachers, 'ye', '2026-11').lessonCommission, beforeNovember.lessonCommission);
}

// 只撤赠送课：退回赠送课时，工资不动，不写 0 元扣款。
{
  const teachers = [ye()];
  const basic = enrollment({ id: 'basic', price: 8000, formalLessons: 10, giftedLessons: 2, commissionPeriod: '2026-07' });
  const snapshot: SchoolSnapshot = {
    students: [student({ id: 'tang', name: '唐嘉忆', formalLessons: 10, giftedLessons: 1 })],
    enrollments: [basic],
    lessons: [lesson({ id: 'gift-only', enrollmentId: 'basic', date: '2026-10-25', type: 'gifted' })],
    adjustments: [],
  };
  const before = payroll(snapshot, teachers);
  const plan = planLessonRevocation(context(snapshot, teachers), ['gift-only']);
  assert.equal(plan.ready, true);
  assert.equal(plan.totalGiftedHours, 1);
  assert.equal(plan.totalDeduction, 0);
  assert.equal(plan.adjustmentsToCreate.length, 0);
  const next = apply(snapshot, plan);
  assert.equal(next.students[0].giftedLessons, 2);
  assert.equal(next.students[0].formalLessons, 10);
  assert.equal(packageUsage(next.enrollments[0], next.lessons).giftedRemaining, 2);
  assert.equal(next.adjustments.length, 0);
  const after = payroll(next, teachers);
  assert.equal(after.totalPayable, before.totalPayable);
  assert.equal(after.totalLesson, before.totalLesson);
  const undone = apply(next, planUndoRevocation(context(next, teachers), { revocationId: plan.revocationId }));
  assert.equal(undone.students[0].giftedLessons, 1);
  assert.equal(undone.lessons[0].status, 'approved');
}

// 锁定比例只看报名所属周期，不把别的周期营业额算进来。全职 40% 与兼职固定比例分开。
{
  const teachers = [
    ye(),
    teacher({ id: 'part', name: '林老师', employmentType: 'parttime', fixedCommissionRate: 0.4 }),
  ];
  const low = enrollment({ id: 'low', price: 10000, formalLessons: 10, commissionPeriod: '2026-07', course: '声乐初级' });
  const high = enrollment({ id: 'high', price: 45000, formalLessons: 10, commissionPeriod: '2026-08', course: '声乐高级', createdAt: 2 });
  const top = enrollment({ id: 'top', price: 50000, formalLessons: 10, commissionPeriod: '2026-05', course: '吉他', createdAt: 3 });
  const side = enrollment({
    id: 'side',
    studentId: 'lin-stu',
    studentName: '林小满',
    teacherId: 'part',
    price: 3000,
    formalLessons: 10,
    commissionPeriod: '2026-07',
    course: '古筝',
    createdAt: 4,
  });
  const snapshot: SchoolSnapshot = {
    students: [
      student({ id: 'tang', name: '唐嘉忆', formalLessons: 27, giftedLessons: 0 }),
      student({ id: 'lin-stu', name: '林小满', teacherId: 'part', formalLessons: 9, giftedLessons: 0 }),
    ],
    enrollments: [low, high, top, side],
    lessons: [
      lesson({ id: 'low-lesson', enrollmentId: 'low', date: '2026-10-20', course: '声乐初级' }),
      lesson({ id: 'top-lesson', enrollmentId: 'top', date: '2026-10-21', course: '吉他' }),
      lesson({ id: 'part-lesson', studentId: 'lin-stu', studentName: '林小满', teacherId: 'part', enrollmentId: 'side', date: '2026-10-22', course: '古筝' }),
    ],
    adjustments: [],
  };
  const plan = planLessonRevocation(context(snapshot, teachers), ['low-lesson', 'top-lesson', 'part-lesson']);
  assert.equal(plan.ready, true);
  assert.equal(plan.lines.find(item => item.lessonId === 'low-lesson')?.amount, 200);
  assert.equal(plan.lines.find(item => item.lessonId === 'low-lesson')?.rateText, '20%');
  assert.equal(plan.lines.find(item => item.lessonId === 'top-lesson')?.amount, 2000);
  assert.equal(plan.lines.find(item => item.lessonId === 'top-lesson')?.rateText, '40%');
  assert.equal(plan.lines.find(item => item.lessonId === 'part-lesson')?.amount, 120);
  assert.equal(plan.lines.find(item => item.lessonId === 'part-lesson')?.rateText, '兼职40%');
  assert.equal(plan.adjustmentsToCreate.length, 2);
  const yeAdjustment = plan.adjustmentsToCreate.find(item => item.teacherId === 'ye')!;
  const partAdjustment = plan.adjustmentsToCreate.find(item => item.teacherId === 'part')!;
  assert.equal(yeAdjustment.amount, -2200);
  assert.equal(partAdjustment.amount, -120);
  assert.deepEqual(yeAdjustment.lessonIds, ['low-lesson', 'top-lesson']);
  assert.deepEqual(partAdjustment.lessonIds, ['part-lesson']);
  assert.ok(partAdjustment.note.includes('兼职40%'));
  assert.ok(partAdjustment.note.includes(formatMoney(120)));
  const next = apply(snapshot, plan);
  assert.equal(cell(next, teachers, 'ye', CURRENT).adjustment, -2200);
  assert.equal(cell(next, teachers, 'part', CURRENT).adjustment, -120);
  assert.equal(cell(next, teachers, 'ye', '2026-10').lessonCommission, 0);
  assert.equal(next.adjustments.length, 2);
}

// 单节四舍五入后按节相加，和工资里逐节相加一致。
{
  const teachers = [ye()];
  const pack = enrollment({ id: 'pack', price: 1000, formalLessons: 3, commissionPeriod: '2026-07' });
  const snapshot: SchoolSnapshot = {
    students: [student({ id: 'tang', name: '唐嘉忆', formalLessons: 1, giftedLessons: 0 })],
    enrollments: [pack],
    lessons: [
      lesson({ id: 'round-1', enrollmentId: 'pack', date: '2026-10-20' }),
      lesson({ id: 'round-2', enrollmentId: 'pack', date: '2026-10-21' }),
    ],
    adjustments: [],
  };
  const plan = planLessonRevocation(context(snapshot, teachers), ['round-1', 'round-2']);
  assert.equal(plan.lines[0].amount, 66.67);
  assert.equal(plan.totalDeduction, 133.34);
  assert.equal(plan.adjustmentsToCreate[0].amount, -133.34);
  const before = cell(snapshot, teachers, 'ye', '2026-10');
  const next = apply(snapshot, plan);
  assert.equal(before.lessonCommission, 133.34);
  assert.equal(cell(next, teachers, 'ye', '2026-10').lessonCommission, 0);
  assert.equal(cell(next, teachers, 'ye', CURRENT).lessonCommission, -133.34);
}

// 本周期和往期一起撤：本周期不进扣款文档，当前应发只减一次。
{
  const teachers = [ye()];
  const basic = enrollment({ id: 'basic', price: 8000, formalLessons: 10, commissionPeriod: '2026-07', course: '声乐初级' });
  const advanced = enrollment({ id: 'advanced', price: 42000, formalLessons: 20, commissionPeriod: '2026-06', course: '声乐高级', createdAt: 2 });
  const piano = enrollment({
    id: 'piano',
    course: '钢琴无限课时',
    courseType: 'unlimited',
    price: 12800,
    formalLessons: 0,
    commissionPeriod: '2026-09',
    isUnlimited: true,
    unlimitedHalfApproved: true,
    createdAt: 3,
  });
  const snapshot: SchoolSnapshot = {
    students: [student({ id: 'tang', name: '唐嘉忆', formalLessons: 27, giftedLessons: 0 })],
    enrollments: [basic, advanced, piano],
    lessons: [
      lesson({ id: 'past-a', enrollmentId: 'basic', date: '2026-10-20', course: '声乐初级' }),
      lesson({ id: 'current-b', enrollmentId: 'advanced', date: '2026-12-20', course: '声乐高级' }),
      lesson({ id: 'future-a', enrollmentId: 'basic', date: '2027-01-20', course: '声乐初级' }),
      lesson({ id: 'half-piano', enrollmentId: 'piano', date: '2026-12-18', course: '钢琴无限课时', type: 'half', commissionAmount: 500 }),
      lesson({ id: 'close-piano', enrollmentId: 'piano', date: '2026-12-19', course: '钢琴无限课时', type: 'close', commissionAmount: 500 }),
    ],
    adjustments: [manualAdjustment()],
  };
  const blocked = planLessonRevocation(context(snapshot, teachers), ['past-a', 'half-piano', 'close-piano']);
  assert.equal(blocked.ready, false);
  assert.equal(blocked.lessonUpdates.length, 0);
  assert.equal(blocked.adjustmentsToCreate.length, 0);
  assert.ok(blocked.blocked.some(item => item.lessonId === 'half-piano' && item.reason.includes('过半')));
  assert.ok(blocked.blocked.some(item => item.lessonId === 'close-piano' && item.reason.includes('结课')));
  const unlimitedFormal = lesson({ id: 'piano-formal', enrollmentId: 'piano', date: '2026-12-17', course: '钢琴无限课时' });
  assert.ok(revocationBlockReason(unlimitedFormal, context({ ...snapshot, lessons: [...snapshot.lessons, unlimitedFormal] }, teachers))?.includes('无限课时'));

  const before = cell(snapshot, teachers, 'ye', CURRENT);
  assert.equal(before.halfCommission, 500);
  assert.equal(before.closeCommission, 500);
  const plan = planLessonRevocation(context(snapshot, teachers), ['past-a', 'current-b', 'future-a']);
  assert.equal(plan.ready, true);
  assert.equal(plan.currentAutoAmount, 630);
  assert.equal(plan.totalDeduction, 160);
  assert.equal(plan.adjustmentsToCreate.length, 1);
  assert.equal(plan.adjustmentsToCreate[0].amount, -160);
  assert.deepEqual(plan.adjustmentsToCreate[0].lessonIds, ['past-a']);
  assert.ok(plan.previewNotes.some(note => note.includes('避免扣两次')));
  assert.ok(plan.previewNotes.some(note => note.includes('更晚的周期')));
  const next = apply(snapshot, plan);
  const after = cell(next, teachers, 'ye', CURRENT);
  assert.equal(after.lessonCommission, before.lessonCommission - 630 - 160);
  assert.equal(after.payable, roundMoney(before.payable - 630 - 160));
  assert.equal(after.halfCommission, 500);
  assert.equal(after.closeCommission, 500);
  assert.equal(next.lessons.find(item => item.id === 'half-piano')?.status, 'approved');
  assert.equal(next.lessons.find(item => item.id === 'close-piano')?.status, 'approved');
  const desynced = {
    ...next,
    lessons: next.lessons.map(item => item.id === 'past-a'
      ? { ...item, status: 'approved' as const, revocationId: undefined, revokedAt: undefined }
      : item),
  };
  const duplicate = planLessonRevocation(context(desynced, teachers), ['past-a']);
  assert.equal(duplicate.ready, false);
  assert.ok(duplicate.blocked[0]?.reason.includes('已经有关联扣款'));
  const futureBefore = payroll(snapshot, teachers, '2027-01', '2027-01');
  const futureAfter = payroll(next, teachers, '2027-01', '2027-01');
  assert.equal(futureBefore.details.find(item => item.teacherId === 'ye' && item.period === '2027-01')?.lessonCommission, 160);
  assert.equal(futureAfter.details.find(item => item.teacherId === 'ye' && item.period === '2027-01')?.lessonCommission, 0);
  assert.equal(futureAfter.totalAdjustment, 0);
  assert.equal(next.adjustments.filter(item => item.revocationId).length, 1);
}

// 已结课的固定课时退回后可以继续消；分两次撤销，最后一次才改回已结课。
{
  const teachers = [ye()];
  const guitar = enrollment({
    id: 'guitar',
    studentId: 'zhou',
    studentName: '周可',
    course: '吉他',
    price: 2000,
    formalLessons: 2,
    commissionPeriod: '2026-07',
    status: 'completed',
  });
  const snapshot: SchoolSnapshot = {
    students: [student({ id: 'zhou', name: '周可', formalLessons: 0, giftedLessons: 0, teacherId: 'ye' })],
    enrollments: [guitar],
    lessons: [
      lesson({ id: 'g1', studentId: 'zhou', studentName: '周可', enrollmentId: 'guitar', date: '2026-10-20', course: '吉他' }),
      lesson({ id: 'g2', studentId: 'zhou', studentName: '周可', enrollmentId: 'guitar', date: '2026-10-21', course: '吉他' }),
    ],
    adjustments: [],
  };
  assert.equal(chooseFifoEnrollment(snapshot.enrollments, snapshot.lessons, 'zhou', '吉他').enrollment, null);
  const first = planLessonRevocation(context(snapshot, teachers), ['g1']);
  assert.equal(first.lines[0].reopenEnrollment, true);
  let next = apply(snapshot, first);
  assert.equal(next.enrollments[0].status, 'active');
  assert.equal(next.enrollments[0].reopenedFrom, 'completed');
  assert.equal(next.students[0].formalLessons, 1);
  assert.equal(packageUsage(next.enrollments[0], next.lessons).formalRemaining, 1);
  assert.equal(chooseFifoEnrollment(next.enrollments, next.lessons, 'zhou', '吉他').enrollment?.id, 'guitar');

  const second = planLessonRevocation(context(next, teachers), ['g2']);
  next = apply(next, second);
  assert.equal(next.enrollments[0].status, 'active');
  assert.equal(next.enrollments[0].reopenedFrom, 'completed');
  assert.equal(next.students[0].formalLessons, 2);

  next = apply(next, planUndoRevocation(context(next, teachers), { revocationId: second.revocationId }));
  assert.equal(next.enrollments[0].status, 'active');
  assert.equal(next.enrollments[0].reopenedFrom, 'completed');
  assert.equal(next.students[0].formalLessons, 1);
  assert.equal(next.lessons.find(item => item.id === 'g2')?.status, 'approved');

  next = apply(next, planUndoRevocation(context(next, teachers), { revocationId: first.revocationId }));
  assert.equal(next.enrollments[0].status, 'completed');
  assert.equal(next.enrollments[0].reopenedFrom, undefined);
  assert.equal(next.students[0].formalLessons, 0);
  assert.equal(packageUsage(next.enrollments[0], next.lessons).formalRemaining, 0);
  assert.equal(chooseFifoEnrollment(next.enrollments, next.lessons, 'zhou', '吉他').enrollment, null);
  assert.equal(next.adjustments.length, 0);
}

// 剩余课时只减已通过。撤回 1 节后立刻从 15 变为 16，撤销撤回再回到 15。
// 已撤回和普通已拒绝用不同文案，筛选也不会混在一起。同一份计划套用两次不会多退一节。
{
  const teachers = [ye()];
  const pack = enrollment({ id: 'pack', price: 8000, formalLessons: 20, commissionPeriod: '2026-09', course: '声乐初级' });
  const approved = (id: string, date: string) => lesson({
    id,
    enrollmentId: 'pack',
    date,
    course: '声乐初级',
    studentName: '李可雨',
  });
  const snapshot: SchoolSnapshot = {
    students: [student({ id: 'tang', name: '李可雨', formalLessons: 15, giftedLessons: 0 })],
    enrollments: [pack],
    lessons: [
      approved('a', '2026-11-16'),
      approved('b', '2026-11-18'),
      approved('c', '2026-11-20'),
      approved('d', '2026-11-22'),
      approved('e', '2026-10-20'),
      lesson({ id: 'denied', enrollmentId: 'pack', date: '2026-11-28', course: '声乐初级', status: 'rejected', studentName: '李可雨' }),
    ],
    adjustments: [],
  };
  assert.equal(packageUsage(pack, snapshot.lessons).formalRemaining, 15);
  assert.equal(lessonReviewLabel(snapshot.lessons.find(item => item.id === 'denied')!), '已拒绝');
  assert.equal(lessonMatchesStatusFilter(snapshot.lessons.find(item => item.id === 'denied')!, 'rejected'), true);
  assert.equal(lessonMatchesStatusFilter(snapshot.lessons.find(item => item.id === 'denied')!, 'revoked'), false);
  assert.equal(isRevokedLesson(snapshot.lessons.find(item => item.id === 'denied')), false);

  const plan = planLessonRevocation(context(snapshot, teachers), ['e']);
  assert.equal(plan.ready, true);
  const next = apply(snapshot, plan);
  const revoked = next.lessons.find(item => item.id === 'e')!;
  assert.equal(packageUsage(pack, next.lessons).formalRemaining, 16);
  assert.equal(next.students[0].formalLessons, 16);
  assert.equal(lessonReviewLabel(revoked), '已撤回');
  assert.equal(isRevokedLesson(revoked), true);
  assert.equal(lessonMatchesStatusFilter(revoked, 'revoked'), true);
  assert.equal(lessonMatchesStatusFilter(revoked, 'rejected'), false);
  assert.equal(lessonMatchesStatusFilter(revoked, 'all'), true);
  assert.equal(lessonReviewLabel(next.lessons.find(item => item.id === 'denied')!), '已拒绝');

  const twice = apply(next, plan);
  assert.equal(twice.students[0].formalLessons, 16);
  assert.equal(packageUsage(pack, twice.lessons).formalRemaining, 16);

  const undone = apply(next, planUndoRevocation(context(next, teachers), { revocationId: plan.revocationId }));
  assert.equal(packageUsage(pack, undone.lessons).formalRemaining, 15);
  assert.equal(undone.students[0].formalLessons, 15);
  assert.equal(lessonReviewLabel(undone.lessons.find(item => item.id === 'e')!), '已通过');
  assert.equal(isRevokedLesson(undone.lessons.find(item => item.id === 'e')), false);
}

console.log('lesson revocation checks passed');
