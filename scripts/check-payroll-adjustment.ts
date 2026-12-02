import assert from 'node:assert/strict';
import type { Enrollment, LessonRecord, PayrollAdjustment, Teacher } from '../src/types.ts';
import {
  adjustmentAmount,
  buildPayrollReport,
  formatSignedMoney,
  roundMoney,
  lessonCommissionWithAdjustment,
  listPeriodOptions,
  readPayrollAdjustment,
  selectPayrollAdjustments,
} from '../src/utils/payroll.ts';

const NOTE = '唐嘉忆 2026-11-10 多验的一节已改为拒绝，课时费 ¥79.00 此前已发放，此次扣回';

function teacher(partial: Partial<Teacher> & Pick<Teacher, 'id' | 'name' | 'storeId'>): Teacher {
  return { role: 'teacher', ...partial };
}

function enrollment(partial: Partial<Enrollment> & Pick<Enrollment, 'id' | 'teacherId' | 'price' | 'formalLessons' | 'commissionPeriod'>): Enrollment {
  return {
    studentId: 's',
    studentName: '学生',
    course: '声乐',
    courseType: 'fixed',
    storeId: 'chebei',
    enrollmentDate: '2026-11-16',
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

function lesson(partial: Partial<LessonRecord> & Pick<LessonRecord, 'id' | 'teacherId' | 'date' | 'status'>): LessonRecord {
  return {
    studentId: 's',
    studentName: '学生',
    enrollmentId: 'en',
    course: '声乐',
    storeId: 'chebei',
    type: 'formal',
    commissionAmount: 79,
    createdAt: 1,
    ...partial,
  };
}

function deduction(partial: Partial<PayrollAdjustment> & Pick<PayrollAdjustment, 'id' | 'teacherId' | 'period' | 'amount'>): PayrollAdjustment {
  return {
    teacherName: '叶老师',
    storeId: 'chebei',
    note: NOTE,
    ...partial,
  };
}

const raw = readPayrollAdjustment('ye-2026-11-tang', {
  teacherId: 'ye',
  teacherName: '叶老师',
  storeId: 'chebei',
  period: '2026-11',
  amount: '-79.00',
  note: `  ${NOTE}  `,
});
assert.ok(raw);
assert.equal(raw.amount, -79);
assert.equal(raw.note, NOTE);
assert.equal(raw.id, 'ye-2026-11-tang');
assert.equal(readPayrollAdjustment('x', { teacherId: 'ye', storeId: 'chebei', period: '2026-11' }), null);
assert.equal(readPayrollAdjustment('x', { teacherId: 'ye', storeId: 'other', period: '2026-11', amount: -79 }), null);

const ye = teacher({ id: 'ye', name: '叶老师', storeId: 'chebei' });
const other = teacher({ id: 'other', name: '其他老师', storeId: 'chebei' });
const enrollments = [
  enrollment({ id: 'en', teacherId: 'ye', price: 1580, formalLessons: 20, commissionPeriod: '2026-11' }),
  enrollment({ id: 'en-other', teacherId: 'other', price: 2000, formalLessons: 10, commissionPeriod: '2026-11', enrollmentDate: '2026-11-20' }),
  enrollment({ id: 'en-old', teacherId: 'ye', price: 1000, formalLessons: 10, commissionPeriod: '2026-10', enrollmentDate: '2026-10-20' }),
];
const lessons = [
  lesson({ id: 'paid', teacherId: 'ye', enrollmentId: 'en', date: '2026-11-16', status: 'approved' }),
  lesson({ id: 'rejected', teacherId: 'ye', enrollmentId: 'en', date: '2026-11-10', status: 'rejected', commissionAmount: 79 }),
  lesson({ id: 'other-lesson', teacherId: 'other', enrollmentId: 'en-other', date: '2026-11-20', status: 'approved' }),
  lesson({ id: 'old', teacherId: 'ye', enrollmentId: 'en-old', date: '2026-10-20', status: 'approved' }),
];
const input = {
  teachers: [ye, other],
  enrollments,
  lessons,
  storeId: 'all',
  fromPeriod: '2026-10',
  toPeriod: '2026-11',
};

const before = buildPayrollReport(input);
const yeNov = before.details.find(row => row.teacherId === 'ye' && row.period === '2026-11')!;
assert.equal(yeNov.formalLessons, 1);

const adjustment = deduction({ id: 'ye-2026-11-tang', teacherId: 'ye', period: '2026-11', amount: -79, note: NOTE });
const after = buildPayrollReport({ ...input, adjustments: [adjustment, adjustment] });
const yeNovAfter = after.details.find(row => row.teacherId === 'ye' && row.period === '2026-11')!;
const yeOctAfter = after.details.find(row => row.teacherId === 'ye' && row.period === '2026-10')!;
const yeOctBefore = before.details.find(row => row.teacherId === 'ye' && row.period === '2026-10')!;
const otherAfter = after.details.find(row => row.teacherId === 'other' && row.period === '2026-11')!;
const otherBefore = before.details.find(row => row.teacherId === 'other' && row.period === '2026-11')!;

assert.equal(yeNovAfter.lessonCommission, roundMoney(yeNov.lessonCommission - 79));
assert.equal(yeNovAfter.payable, roundMoney(yeNov.payable - 79));
assert.equal(yeNovAfter.halfCommission, yeNov.halfCommission);
assert.equal(yeNovAfter.closeCommission, yeNov.closeCommission);
assert.equal(yeNovAfter.baseSalary, yeNov.baseSalary);
assert.equal(yeNovAfter.socialInsurance, yeNov.socialInsurance);
assert.equal(yeNovAfter.adjustment, -79);
assert.equal(yeNovAfter.adjustmentNotes.length, 1);
assert.equal(yeNovAfter.adjustmentNotes[0].note, NOTE);
assert.equal(
  yeNovAfter.payable,
  Math.round((yeNovAfter.baseSalary + yeNovAfter.lessonCommission + yeNovAfter.halfCommission + yeNovAfter.closeCommission - yeNovAfter.socialInsurance) * 100) / 100,
);

assert.equal(yeOctAfter.lessonCommission, yeOctBefore.lessonCommission);
assert.equal(yeOctAfter.payable, yeOctBefore.payable);
assert.equal(yeOctAfter.adjustment, 0);
assert.equal(otherAfter.lessonCommission, otherBefore.lessonCommission);
assert.equal(otherAfter.payable, otherBefore.payable);
assert.equal(after.totalLesson, roundMoney(before.totalLesson - 79));
assert.equal(after.totalPayable, roundMoney(before.totalPayable - 79));
assert.equal(after.totalHalf, before.totalHalf);
assert.equal(after.totalClose, before.totalClose);
assert.equal(after.totalBase, before.totalBase);
assert.equal(after.totalInsurance, before.totalInsurance);
assert.equal(after.totalAdjustment, -79);
assert.equal(after.periods.find(row => row.period === '2026-10')!.lessonCommission, before.periods.find(row => row.period === '2026-10')!.lessonCommission);
assert.equal(after.periods.find(row => row.period === '2026-11')!.payable, roundMoney(before.periods.find(row => row.period === '2026-11')!.payable - 79));

const removed = buildPayrollReport({ ...input, adjustments: [] });
assert.equal(removed.details.find(row => row.teacherId === 'ye' && row.period === '2026-11')!.payable, yeNov.payable);

const wrongStore = buildPayrollReport({
  ...input,
  adjustments: [deduction({ id: 'wrong-store', teacherId: 'ye', storeId: 'dongguan', period: '2026-11', amount: -79 })],
});
assert.equal(wrongStore.totalPayable, before.totalPayable);

const two = [
  deduction({ id: 'a', teacherId: 'ye', period: '2026-11', amount: -79 }),
  deduction({ id: 'b', teacherId: 'ye', period: '2026-11', amount: -1 }),
];
assert.equal(adjustmentAmount(selectPayrollAdjustments(two, { teacherId: 'ye', storeId: 'chebei', period: '2026-11' })), -80);
assert.equal(lessonCommissionWithAdjustment(200.25, []), 200.25);
assert.equal(lessonCommissionWithAdjustment(200.25, two), 120.25);
assert.equal(formatSignedMoney(-79), '-¥79.00');

const periods = listPeriodOptions([], [], [deduction({ id: 'future', teacherId: 'ye', period: '2030-01', amount: -1 })]);
assert.ok(periods.includes('2030-01'));

console.log('payroll adjustment checks passed');
console.log(`叶老师 2026-11 课时提成 ${yeNov.lessonCommission} → ${yeNovAfter.lessonCommission}，应发 ${yeNov.payable} → ${yeNovAfter.payable}`);
