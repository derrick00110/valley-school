// 报名剩余课时与之后的消课顺序。只读计算，不改课时费公式，也不改已有消课的报名或金额。
// 正式课剩余 = 该报名自己的节数 − 已经记在这个报名 id 上、且已通过的正式消课。
// 记在较新套餐上的历史消课不会回算到旧套餐，也不会被挪回去。
// 同一学生、同一课程，之后新的消课只能从最早且仍有剩余的套餐开始。

import type { Enrollment, LessonRecord, LessonType } from '../types';
import { calcLessonFee, commissionRateText, resolveTeacherCommission } from './commission';

export type StudentCategory = 'all' | 'unlimited' | 'vocal';

const INSTRUMENTS = ['声乐', '钢琴', '吉他', '架子鼓', '小提琴', '古筝', '尤克里里'];

type RateTeacher = {
  employmentType?: string | null;
  fixedCommissionRate?: number | null;
} | null | undefined;

type MoneyEnrollment = {
  teacherId?: string;
  commissionPeriod?: string;
  price?: number;
};

export function instrumentOf(course: string | null | undefined): string {
  const text = course || '';
  for (const name of INSTRUMENTS) {
    if (text.includes(name)) return name;
  }
  return '';
}

/** 同一门课才互相占用。初级/高级保留；正式课、体验课、课程这类后缀去掉。 */
export function courseKey(course: string | null | undefined): string {
  let text = (course || '').trim().replace(/\s+/g, '');
  if (!text) return '';
  text = text.replace(/(正式课|体验课|课程|课时)$/g, '');
  text = text.replace(/课$/g, '');
  return text;
}

export function isSameCourse(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = courseKey(a);
  const right = courseKey(b);
  return left !== '' && left === right;
}

export function isUnlimitedEnrollment(enrollment: { isUnlimited?: boolean; courseType?: string | null }): boolean {
  return enrollment.isUnlimited === true || enrollment.courseType === 'unlimited';
}

/** 声乐课 = 课程名里有「声乐」，包含无限课时声乐。 */
export function isVocalEnrollment(enrollment: { course?: string | null }): boolean {
  return (enrollment.course || '').includes('声乐');
}

export function studentMatchesCategory(
  enrollments: { studentId?: string; isUnlimited?: boolean; courseType?: string | null; course?: string | null }[],
  studentId: string,
  category: StudentCategory,
): boolean {
  if (category === 'all') return true;
  const mine = enrollments.filter(enrollment => enrollment.studentId === studentId);
  if (category === 'unlimited') return mine.some(isUnlimitedEnrollment);
  return mine.some(isVocalEnrollment);
}

export function compareEnrollmentAge(
  a: { enrollmentDate?: string; createdAt?: number; id: string },
  b: { enrollmentDate?: string; createdAt?: number; id: string },
): number {
  const byDate = (a.enrollmentDate || '9999-99-99').localeCompare(b.enrollmentDate || '9999-99-99');
  if (byDate !== 0) return byDate;
  const byCreated = (a.createdAt || 0) - (b.createdAt || 0);
  if (byCreated !== 0) return byCreated;
  return a.id.localeCompare(b.id);
}

export function enrollmentDateLabel(date: string | undefined | null): string {
  if (!date) return '未填日期报名';
  const parts = date.split('-');
  if (parts.length < 3) return `${date}报名`;
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!month || !day) return `${date}报名`;
  return `${month}月${day}日报名`;
}

function lessonOrder(lesson: { createdAt?: number; date?: string; id?: string }): string {
  const created = String(lesson.createdAt ?? 0).padStart(16, '0');
  return `${created}|${lesson.date || '9999-99-99'}|${lesson.id || ''}`;
}

export interface PackageUsage {
  formalPack: number;
  giftedPack: number;
  formalApproved: number;
  formalPending: number;
  giftedApproved: number;
  giftedPending: number;
  /** 套餐节数 − 已通过。界面上的「剩余」。 */
  formalRemaining: number;
  giftedRemaining: number;
  /** 再减去待审核，用来决定还能不能再提交。 */
  formalOpen: number;
  giftedOpen: number;
}

function countLessons(
  lessons: Pick<LessonRecord, 'enrollmentId' | 'type' | 'status'>[],
  enrollmentId: string,
  type: LessonType,
  status: 'approved' | 'pending',
): number {
  let count = 0;
  for (const lesson of lessons) {
    if (lesson.enrollmentId === enrollmentId && lesson.type === type && lesson.status === status) count += 1;
  }
  return count;
}

export function packageUsage(
  enrollment: { id: string; formalLessons?: number; giftedLessons?: number },
  lessons: Pick<LessonRecord, 'enrollmentId' | 'type' | 'status'>[],
): PackageUsage {
  const formalPack = Number(enrollment.formalLessons) || 0;
  const giftedPack = Number(enrollment.giftedLessons) || 0;
  const formalApproved = countLessons(lessons, enrollment.id, 'formal', 'approved');
  const formalPending = countLessons(lessons, enrollment.id, 'formal', 'pending');
  const giftedApproved = countLessons(lessons, enrollment.id, 'gifted', 'approved');
  const giftedPending = countLessons(lessons, enrollment.id, 'gifted', 'pending');
  return {
    formalPack,
    giftedPack,
    formalApproved,
    formalPending,
    giftedApproved,
    giftedPending,
    formalRemaining: Math.max(0, formalPack - formalApproved),
    giftedRemaining: Math.max(0, giftedPack - giftedApproved),
    formalOpen: Math.max(0, formalPack - formalApproved - formalPending),
    giftedOpen: Math.max(0, giftedPack - giftedApproved - giftedPending),
  };
}

/** 学生各报名剩余正式课之和。无限课时套餐节数通常是 0，加进去也不改变固定课时的合计。 */
export function computedFormalRemaining(
  enrollments: Pick<Enrollment, 'id' | 'studentId' | 'formalLessons'>[],
  lessons: Pick<LessonRecord, 'enrollmentId' | 'type' | 'status'>[],
  studentId: string,
): number {
  let sum = 0;
  for (const enrollment of enrollments) {
    if (enrollment.studentId !== studentId) continue;
    sum += packageUsage(enrollment, lessons).formalRemaining;
  }
  return sum;
}

/** 这条申请提交前，该报名还剩几节：更早的已通过和待审核占位，不含本条，不含已拒绝。 */
export function formalRemainingBefore(
  enrollment: { id: string; formalLessons?: number },
  lessons: Pick<LessonRecord, 'id' | 'enrollmentId' | 'type' | 'status' | 'createdAt' | 'date'>[],
  lesson: { id?: string; createdAt?: number; date?: string },
): number {
  const pack = Number(enrollment.formalLessons) || 0;
  const cutoff = lessonOrder(lesson);
  let used = 0;
  for (const row of lessons) {
    if (row.enrollmentId !== enrollment.id || row.type !== 'formal' || row.id === lesson.id) continue;
    if (row.status !== 'approved' && row.status !== 'pending') continue;
    if (lessonOrder(row) < cutoff) used += 1;
  }
  return Math.max(0, pack - used);
}

export function teacherPeriodRevenue(enrollments: MoneyEnrollment[], teacherId: string, period: string): number {
  let sum = 0;
  for (const enrollment of enrollments) {
    if (enrollment.teacherId === teacherId && enrollment.commissionPeriod === period) {
      sum += Number(enrollment.price) || 0;
    }
  }
  return sum;
}

export function lockedQuote<T extends MoneyEnrollment>(
  enrollment: T,
  enrollments: MoneyEnrollment[],
  teacher: RateTeacher,
) {
  return resolveTeacherCommission(
    teacher,
    teacherPeriodRevenue(enrollments, enrollment.teacherId || '', enrollment.commissionPeriod || ''),
  );
}

export function lockedRateText<T extends MoneyEnrollment>(
  enrollment: T,
  enrollments: MoneyEnrollment[],
  teacher: RateTeacher,
): string {
  return commissionRateText(lockedQuote(enrollment, enrollments, teacher));
}

/** 下一节正式课的课时费。调用现有 calcLessonFee，不另写公式。 */
export function nextFormalFee(price: number, rate: number, formalLessons: number): number {
  return calcLessonFee(price, rate, formalLessons);
}

export interface FifoChoice {
  enrollment: Enrollment | null;
  ambiguousCourses: string[];
}

function openFixedPackages(enrollments: Enrollment[], lessons: Pick<LessonRecord, 'enrollmentId' | 'type' | 'status'>[], studentId: string): Enrollment[] {
  return enrollments.filter(enrollment =>
    enrollment.studentId === studentId &&
    enrollment.status === 'active' &&
    !isUnlimitedEnrollment(enrollment) &&
    packageUsage(enrollment, lessons).formalOpen > 0,
  );
}

/**
 * 同一学生、同一课程里，最早且仍能再消正式课的报名。
 * 排课课程往往只写「声乐正式课」。若该学生这个乐器只剩一门课，就用那一门；
 * 若初级和高级都还有剩余，不猜，交给老师在学生页点对应按钮。
 */
export function chooseFifoEnrollment(
  enrollments: Enrollment[],
  lessons: Pick<LessonRecord, 'enrollmentId' | 'type' | 'status'>[],
  studentId: string,
  course: string,
): FifoChoice {
  const pool = openFixedPackages(enrollments, lessons, studentId);
  const exact = pool.filter(enrollment => isSameCourse(enrollment.course, course)).sort(compareEnrollmentAge);
  if (exact.length > 0) return { enrollment: exact[0], ambiguousCourses: [] };

  const want = courseKey(course);
  const family = instrumentOf(course);
  const generic = want === '' || want === family;
  if (!generic || !family) return { enrollment: null, ambiguousCourses: [] };

  const related = pool.filter(enrollment => instrumentOf(enrollment.course) === family).sort(compareEnrollmentAge);
  const names = new Map<string, string>();
  for (const enrollment of related) {
    const key = courseKey(enrollment.course);
    if (!names.has(key)) names.set(key, enrollment.course);
  }
  if (names.size === 1) return { enrollment: related[0], ambiguousCourses: [] };
  if (names.size > 1) return { enrollment: null, ambiguousCourses: [...names.values()] };
  return { enrollment: null, ambiguousCourses: [] };
}

export function olderRemainingAt(
  enrollments: Enrollment[],
  lessons: Pick<LessonRecord, 'id' | 'enrollmentId' | 'type' | 'status' | 'createdAt' | 'date'>[],
  lesson: Pick<LessonRecord, 'id' | 'enrollmentId' | 'type' | 'createdAt' | 'date'>,
): { enrollment: Enrollment; remaining: number }[] {
  const current = enrollments.find(enrollment => enrollment.id === lesson.enrollmentId);
  if (!current || lesson.type !== 'formal') return [];
  return enrollments
    .filter(enrollment => enrollment.studentId === current.studentId && enrollment.id !== current.id && !isUnlimitedEnrollment(enrollment))
    .filter(enrollment => isSameCourse(enrollment.course, current.course))
    .filter(enrollment => compareEnrollmentAge(enrollment, current) < 0)
    .map(enrollment => ({ enrollment, remaining: formalRemainingBefore(enrollment, lessons, lesson) }))
    .filter(row => row.remaining > 0)
    .sort((a, b) => compareEnrollmentAge(a.enrollment, b.enrollment));
}

export function formalPackageSummary(input: {
  enrollmentDate?: string | null;
  course?: string | null;
  rateText: string;
  remaining: number;
  pack: number;
  feeText: string;
}): string {
  return `${enrollmentDateLabel(input.enrollmentDate)} · ${input.course || '未填课程'} · 锁定 ${input.rateText} · 剩余 ${input.remaining}/${input.pack} 节 · ${input.feeText}/节`;
}

export function notYetAvailableText(older: { enrollmentDate?: string | null; rateText: string; remaining: number }): string {
  return `未到可消课。需先用完${enrollmentDateLabel(older.enrollmentDate)}（锁定 ${older.rateText}，还剩 ${older.remaining} 节）`;
}
