import assert from 'node:assert/strict';
import { calcLessonFee, resolveTeacherCommission } from '../src/utils/commission.ts';
import {
  chooseFifoEnrollment,
  computedFormalRemaining,
  courseKey,
  enrollmentDateLabel,
  formalPackageSummary,
  formalRemainingBefore,
  isSameCourse,
  notYetAvailableText,
  olderRemainingAt,
  packageUsage,
  studentMatchesCategory,
  teacherPeriodRevenue,
} from '../src/utils/enrollmentBalance.ts';
import { formatMoney } from '../src/utils/commission.ts';
import type { Enrollment, LessonRecord } from '../src/types.ts';

function enrollment(partial: Partial<Enrollment> & Pick<Enrollment, 'id' | 'course' | 'enrollmentDate'>): Enrollment {
  return {
    studentId: 'huang',
    studentName: '黄绍斌',
    courseType: 'fixed',
    price: 4980,
    teacherId: 'ye',
    storeId: 'chebei',
    commissionPeriod: '2026-07',
    commissionRate: 0.3,
    formalLessons: 20,
    giftedLessons: 2,
    lessonsPerSession: 74.7,
    isUnlimited: false,
    unlimitedHalfApproved: false,
    status: 'active',
    createdAt: 1,
    ...partial,
  };
}

function lesson(partial: Partial<LessonRecord> & Pick<LessonRecord, 'id' | 'enrollmentId' | 'createdAt'>): LessonRecord {
  return {
    studentId: 'huang',
    studentName: '黄绍斌',
    course: '声乐高级',
    teacherId: 'ye',
    storeId: 'chebei',
    date: '2026-08-05',
    type: 'formal',
    commissionAmount: 74.7,
    status: 'approved',
    ...partial,
  };
}

const july = enrollment({
  id: 'july',
  course: '声乐高级',
  enrollmentDate: '2026-07-30',
  commissionPeriod: '2026-07',
  commissionRate: 0.3,
  lessonsPerSession: 74.7,
  createdAt: 100,
});
const november = enrollment({
  id: 'nov',
  course: '声乐高级',
  enrollmentDate: '2026-11-14',
  commissionPeriod: '2026-10',
  commissionRate: 0.4,
  lessonsPerSession: 99.6,
  createdAt: 200,
});

const julyLessons = Array.from({ length: 13 }, (_, index) => lesson({
  id: `old-${index}`,
  enrollmentId: 'july',
  createdAt: 1000 + index,
  date: `2026-08-${String(index + 1).padStart(2, '0')}`,
  commissionAmount: 74.7,
}));
const nov22 = lesson({
  id: 'nov-22',
  enrollmentId: 'nov',
  createdAt: 5000,
  date: '2026-11-22',
  commissionAmount: 99.6,
});
const nov28 = lesson({
  id: 'nov-28',
  enrollmentId: 'nov',
  createdAt: 6000,
  date: '2026-11-28',
  commissionAmount: 99.6,
});
const lessons = [...julyLessons, nov22, nov28];
const enrollments = [november, july];

assert.equal(calcLessonFee(4980, 0.3, 20), 74.7);
assert.equal(calcLessonFee(4980, 0.4, 20), 99.6);
assert.equal(Math.round((99.6 - 74.7) * 100) / 100, 24.9);
assert.equal(resolveTeacherCommission(null, 40640).rate, 0.3);
assert.equal(resolveTeacherCommission(null, 60223).rate, 0.4);
assert.equal(resolveTeacherCommission({ employmentType: 'parttime', fixedCommissionRate: 0.4 }, 1000).rate, 0.4);

assert.equal(packageUsage(july, lessons).formalRemaining, 7);
assert.equal(packageUsage(november, lessons).formalRemaining, 18);
assert.equal(computedFormalRemaining(enrollments, lessons, 'huang'), 25);

const fifo = chooseFifoEnrollment(enrollments, lessons, 'huang', '声乐高级');
assert.equal(fifo.enrollment?.id, 'july');
const fromSchedule = chooseFifoEnrollment(enrollments, lessons, 'huang', '声乐正式课');
assert.equal(fromSchedule.enrollment?.id, 'july');
assert.deepEqual(fromSchedule.ambiguousCourses, []);

const beginner = enrollment({
  id: 'beginner',
  course: '声乐初级',
  enrollmentDate: '2026-06-01',
  formalLessons: 10,
  createdAt: 50,
});
const ambiguous = chooseFifoEnrollment([beginner, july, november], lessons, 'huang', '声乐正式课');
assert.equal(ambiguous.enrollment, null);
assert.deepEqual(ambiguous.ambiguousCourses, ['声乐初级', '声乐高级']);
assert.equal(chooseFifoEnrollment([beginner, july, november], lessons, 'huang', '声乐高级').enrollment?.id, 'july');

const filled = [
  ...lessons,
  ...Array.from({ length: 7 }, (_, index) => lesson({
    id: `fill-${index}`,
    enrollmentId: 'july',
    createdAt: 7000 + index,
    status: 'approved',
  })),
];
assert.equal(packageUsage(july, filled).formalRemaining, 0);
assert.equal(chooseFifoEnrollment(enrollments, filled, 'huang', '声乐高级').enrollment?.id, 'nov');

assert.equal(formalRemainingBefore(november, lessons, nov22), 20);
assert.equal(formalRemainingBefore(november, lessons, nov28), 19);
const older = olderRemainingAt(enrollments, lessons, nov22);
assert.equal(older.length, 1);
assert.equal(older[0].enrollment.id, 'july');
assert.equal(older[0].remaining, 7);
assert.equal(olderRemainingAt(enrollments, lessons, julyLessons[0]).length, 0);

const pending = lesson({ id: 'pending', enrollmentId: 'july', createdAt: 8000, status: 'pending', commissionAmount: 74.7 });
assert.equal(packageUsage(july, [...lessons, pending]).formalRemaining, 7);
assert.equal(packageUsage(july, [...lessons, pending]).formalOpen, 6);
const rejected = lesson({ id: 'rejected', enrollmentId: 'july', createdAt: 9000, status: 'rejected', commissionAmount: 74.7 });
assert.equal(packageUsage(july, [...lessons, rejected]).formalRemaining, 7);

const piano = enrollment({ id: 'piano', studentId: 'other', course: '钢琴初级', enrollmentDate: '2026-01-01', isUnlimited: true, courseType: 'unlimited', formalLessons: 0 });
const vocalUnlimited = enrollment({ id: 'vocal-u', studentId: 'both', course: '声乐高级', enrollmentDate: '2026-01-02', isUnlimited: true, courseType: 'unlimited' });
const vocalFixed = enrollment({ id: 'vocal-f', studentId: 'both', course: '声乐初级', enrollmentDate: '2026-01-03' });
assert.equal(studentMatchesCategory([piano], 'other', 'unlimited'), true);
assert.equal(studentMatchesCategory([piano], 'other', 'vocal'), false);
assert.equal(studentMatchesCategory([vocalUnlimited, vocalFixed], 'both', 'unlimited'), true);
assert.equal(studentMatchesCategory([vocalUnlimited, vocalFixed], 'both', 'vocal'), true);
assert.equal(studentMatchesCategory([vocalUnlimited, vocalFixed], 'both', 'all'), true);
assert.equal(isSameCourse('声乐高级', '声乐高级'), true);
assert.equal(isSameCourse('声乐初级', '声乐高级'), false);
assert.equal(courseKey('声乐正式课'), '声乐');
assert.equal(courseKey('声乐初级课程'), '声乐初级');

const summary = formalPackageSummary({
  enrollmentDate: '2026-07-30',
  course: '声乐高级',
  rateText: '30%',
  remaining: 7,
  pack: 20,
  feeText: formatMoney(calcLessonFee(4980, 0.3, 20)),
});
assert.equal(summary, '7月30日报名 · 声乐高级 · 锁定 30% · 剩余 7/20 节 · ¥74.70/节');
assert.equal(enrollmentDateLabel('2026-11-14'), '11月14日报名');
assert.equal(notYetAvailableText({ enrollmentDate: '2026-07-30', rateText: '30%', remaining: 7 }), '未到可消课。需先用完7月30日报名（锁定 30%，还剩 7 节）');

const periodEnrollments = [
  { teacherId: 'ye', commissionPeriod: '2026-07', price: 40640 },
  { teacherId: 'ye', commissionPeriod: '2026-10', price: 60223 },
];
assert.equal(teacherPeriodRevenue(periodEnrollments, 'ye', '2026-07'), 40640);
assert.equal(teacherPeriodRevenue(periodEnrollments, 'ye', '2026-10'), 60223);

// 已通过、但记在较新套餐上的消课保持原 enrollmentId。旧套餐剩余不被这些课扣减。
function kept(partial: Partial<Enrollment> & Pick<Enrollment, 'id' | 'course' | 'enrollmentDate' | 'formalLessons' | 'commissionPeriod' | 'price'>): Enrollment {
  return enrollment({ studentId: 's', giftedLessons: 0, ...partial });
}
function row(id: string, enrollmentId: string, createdAt: number, date: string, amount: number): LessonRecord {
  return lesson({ id, enrollmentId, createdAt, date, commissionAmount: amount, studentId: 's' });
}

const guOld = kept({ id: 'gu-0816', course: '声乐初级', enrollmentDate: '2026-08-16', formalLessons: 6, commissionPeriod: '2026-08', price: 1580, createdAt: 1 });
const guMid = kept({ id: 'gu-1010', course: '声乐初级', enrollmentDate: '2026-10-10', formalLessons: 4, commissionPeriod: '2026-09', price: 1000, createdAt: 2 });
const guNew = kept({ id: 'gu-1111', course: '声乐初级', enrollmentDate: '2026-11-11', formalLessons: 10, commissionPeriod: '2026-10', price: 2580, createdAt: 3 });
const guLessons = [
  ...Array.from({ length: 6 }, (_, i) => row(`gu-old-${i}`, 'gu-0816', 100 + i, '2026-09-01', 52.67)),
  row('gu-1017', 'gu-1010', 200, '2026-10-17', 50),
  row('gu-1111', 'gu-1111', 300, '2026-11-11', 103.2),
  row('gu-1115', 'gu-1111', 301, '2026-11-15', 103.2),
  row('gu-1129', 'gu-1111', 302, '2026-11-29', 103.2),
];
assert.equal(packageUsage(guOld, guLessons).formalRemaining, 0);
assert.equal(packageUsage(guMid, guLessons).formalRemaining, 3);
assert.equal(packageUsage(guNew, guLessons).formalRemaining, 7);
assert.equal(chooseFifoEnrollment([guNew, guOld, guMid], guLessons, 's', '声乐初级').enrollment?.id, 'gu-1010');
assert.deepEqual(guLessons.filter(item => item.date.startsWith('2026-11')).map(item => item.enrollmentId), ['gu-1111', 'gu-1111', 'gu-1111']);
assert.equal(calcLessonFee(1000, 0.2, 4), 50);
assert.equal(calcLessonFee(2580, 0.4, 10), 103.2);

const yeOld = kept({ id: 'ye-0826', course: '声乐初级', enrollmentDate: '2026-08-26', formalLessons: 10, commissionPeriod: '2026-08', price: 2580, createdAt: 1 });
const yeNew = kept({ id: 'ye-1112', course: '声乐初级', enrollmentDate: '2026-11-12', formalLessons: 6, commissionPeriod: '2026-10', price: 1580, createdAt: 2 });
const yeLessons = [
  ...Array.from({ length: 6 }, (_, i) => row(`ye-old-${i}`, 'ye-0826', 100 + i, '2026-09-02', 51.6)),
  row('ye-1113', 'ye-1112', 400, '2026-11-13', 105.33),
  row('ye-1119', 'ye-1112', 401, '2026-11-19', 105.33),
];
assert.equal(packageUsage(yeOld, yeLessons).formalRemaining, 4);
assert.equal(packageUsage(yeNew, yeLessons).formalRemaining, 4);
assert.equal(chooseFifoEnrollment([yeNew, yeOld], yeLessons, 's', '声乐初级').enrollment?.id, 'ye-0826');
assert.equal(olderRemainingAt([yeOld, yeNew], yeLessons, yeLessons[6])[0].remaining, 4);
assert.deepEqual(yeLessons.slice(6).map(item => item.enrollmentId), ['ye-1112', 'ye-1112']);
assert.equal(calcLessonFee(2580, 0.2, 10), 51.6);
assert.equal(calcLessonFee(1580, 0.4, 6), 105.33);
assert.equal(packageUsage(july, lessons).giftedRemaining, 2);

console.log('enrollment balance checks passed');
