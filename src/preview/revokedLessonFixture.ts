// 本地预览数据。数字由撤回函数算出来，不读、不写 Firestore。
import type { Enrollment, LessonRecord, Student, Teacher } from '../types';
import { packageUsage } from '../utils/enrollmentBalance';
import { applyRevocationWrites, planLessonRevocation, type SchoolSnapshot } from '../utils/lessonRevocation';
import type { DashboardPreview } from './dashboardPreview';

function lesson(partial: Partial<LessonRecord> & Pick<LessonRecord, 'id' | 'date' | 'status' | 'createdAt'>): LessonRecord {
  return {
    studentId: 'li-keyu',
    studentName: '李可雨',
    enrollmentId: 'en-vocal',
    course: '声乐初级',
    teacherId: 'ye',
    storeId: 'chebei',
    type: 'formal',
    commissionAmount: 80,
    ...partial,
  };
}

export function buildRevokedLessonPreview(): DashboardPreview {
  const teachers: Teacher[] = [
    { id: 'ye', name: '叶老师', storeId: 'chebei', role: 'teacher' },
  ];
  const student: Student = {
    id: 'li-keyu',
    name: '李可雨',
    phone: '',
    storeId: 'chebei',
    teacherId: 'ye',
    formalLessons: 15,
    giftedLessons: 0,
    totalFormal: 20,
    note: '',
    createdAt: 1,
  };
  const enrollment: Enrollment = {
    id: 'en-vocal',
    studentId: 'li-keyu',
    studentName: '李可雨',
    course: '声乐初级',
    courseType: 'fixed',
    price: 8000,
    teacherId: 'ye',
    storeId: 'chebei',
    enrollmentDate: '2026-09-16',
    commissionPeriod: '2026-09',
    commissionRate: 0.2,
    formalLessons: 20,
    giftedLessons: 0,
    lessonsPerSession: 80,
    isUnlimited: false,
    unlimitedHalfApproved: false,
    status: 'active',
    createdAt: 1,
  };
  const approvedDates = ['2026-11-16', '2026-11-18', '2026-11-20', '2026-11-22'];
  const before: SchoolSnapshot = {
    students: [student],
    enrollments: [enrollment],
    adjustments: [],
    lessons: [
      ...approvedDates.map((date, index) => lesson({
        id: `kept-${index + 1}`,
        date,
        status: 'approved',
        createdAt: 10 + index,
      })),
      lesson({
        id: 'revoke-me',
        date: '2026-10-20',
        status: 'approved',
        createdAt: 30,
      }),
      lesson({
        id: 'denied',
        date: '2026-11-28',
        status: 'rejected',
        createdAt: 20,
      }),
    ],
  };
  const beforeRemaining = packageUsage(enrollment, before.lessons).formalRemaining;
  const plan = planLessonRevocation({
    ...before,
    teachers,
    now: Date.now(),
  }, ['revoke-me']);
  if (!plan.ready) {
    throw new Error(plan.summaryError || plan.blocked.map(item => item.reason).join('；') || '预览数据无法撤回');
  }
  const after = applyRevocationWrites(before, plan);
  return {
    teachers,
    students: after.students,
    enrollments: after.enrollments,
    lessons: after.lessons,
    adjustments: after.adjustments,
    schedules: [],
    leaves: [],
    teacherId: 'ye',
    teacherName: '叶老师',
    storeId: 'chebei',
    studentId: student.id,
    studentName: student.name,
    beforeRemaining,
  };
}
