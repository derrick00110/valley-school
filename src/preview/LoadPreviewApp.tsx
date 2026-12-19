// 加载优化的本地预览。内存数据，不登录、不订阅、不写入 Firestore。
import { useMemo, useState } from 'react';
import ManagerDashboard from '../pages/ManagerDashboard';
import TeacherDashboard from '../pages/TeacherDashboard';
import DashboardSkeleton from '../components/DashboardSkeleton';
import { AuthContext, type AuthContextType } from '../contexts/AuthContext';
import { DashboardPreviewProvider } from './dashboardPreview';
import { getCurrentPeriodInfo } from '../utils/commission';
import type { Enrollment, LessonRecord, ScheduleAppointment, Student, Teacher } from '../types';

function previewState(): 'skeleton' | 'manager' | 'teacher' | 'finance' | 'students' {
  const state = new URLSearchParams(window.location.search).get('state');
  if (state === 'skeleton' || state === 'teacher' || state === 'finance' || state === 'students') return state;
  return 'manager';
}

function buildLoadPreview() {
  const period = getCurrentPeriodInfo();
  const teachers: Teacher[] = [
    { id: 'ye', name: '叶老师', storeId: 'chebei', role: 'teacher' },
    { id: 'zhou', name: '周老师', storeId: 'dongguan', role: 'teacher' },
    { id: 'lin', name: '林老师', storeId: 'chebei', role: 'teacher', employmentType: 'parttime', fixedCommissionRate: 0.4 },
  ];
  const students: Student[] = Array.from({ length: 34 }, (_, i) => ({
    id: `stu-${i + 1}`,
    name: i === 0 ? '唐嘉忆' : `学员${String(i + 1).padStart(2, '0')}`,
    phone: '',
    storeId: i < 26 ? 'chebei' : 'dongguan',
    teacherId: i < 26 ? (i < 22 ? 'ye' : 'lin') : 'zhou',
    formalLessons: 8,
    giftedLessons: 1,
    totalFormal: 10,
    note: '',
    createdAt: i + 1,
  }));
  const enrollments: Enrollment[] = students.map((stu, i) => ({
    id: `en-${stu.id}`,
    studentId: stu.id,
    studentName: stu.name,
    course: i % 3 === 0 ? '钢琴' : '声乐初级',
    courseType: i % 3 === 0 ? 'unlimited' : 'fixed',
    price: 8000,
    teacherId: stu.teacherId,
    storeId: stu.storeId,
    enrollmentDate: `${period.period}-16`,
    commissionPeriod: period.period,
    commissionRate: 0.2,
    formalLessons: i % 3 === 0 ? 0 : 10,
    giftedLessons: 1,
    lessonsPerSession: 160,
    isUnlimited: i % 3 === 0,
    unlimitedHalfApproved: false,
    status: 'active',
    createdAt: i + 1,
  }));
  const lessons: LessonRecord[] = students.flatMap((stu, i) => ([
    {
      id: `cur-${stu.id}`,
      studentId: stu.id,
      studentName: stu.name,
      enrollmentId: `en-${stu.id}`,
      course: enrollments[i].course,
      teacherId: stu.teacherId,
      storeId: stu.storeId,
      date: `${period.period}-20`,
      type: 'formal' as const,
      commissionAmount: 160,
      status: i % 5 === 0 ? 'pending' as const : 'approved' as const,
      createdAt: 1000 + i,
    },
    {
      id: `old-${stu.id}`,
      studentId: stu.id,
      studentName: stu.name,
      enrollmentId: `en-${stu.id}`,
      course: enrollments[i].course,
      teacherId: stu.teacherId,
      storeId: stu.storeId,
      date: '2026-08-20',
      type: 'formal' as const,
      commissionAmount: 160,
      status: 'approved' as const,
      createdAt: 100 + i,
    },
  ]));
  const schedules: ScheduleAppointment[] = students.slice(0, 8).map((stu, i) => ({
    id: `sch-${stu.id}`,
    studentId: stu.id,
    studentName: stu.name,
    course: '声乐正式课',
    teacherId: stu.teacherId,
    storeId: stu.storeId,
    date: `${period.period}-20`,
    startTime: `${10 + (i % 6)}:00`,
    endTime: `${11 + (i % 6)}:00`,
    room: '主声乐教室',
    note: '',
    checkedIn: i % 2 === 0,
    createdAt: i + 1,
  }));

  return {
    teachers,
    students,
    enrollments,
    lessons,
    adjustments: [],
    schedules,
    leaves: [],
    teacherId: 'ye',
    teacherName: '叶老师',
    storeId: 'chebei' as const,
    studentId: 'stu-1',
    studentName: '唐嘉忆',
    beforeRemaining: 8,
  };
}

export default function LoadPreviewApp() {
  const state = previewState();
  const [forceSkeleton] = useState(state === 'skeleton');
  const base = useMemo(() => buildLoadPreview(), []);
  const preview = useMemo(() => ({
    ...base,
    teacherTab: 'students' as const,
    managerTab: state === 'finance' ? 'finance' as const : state === 'students' ? 'students' as const : 'overview' as const,
    students: state === 'teacher' ? base.students.filter(s => s.teacherId === 'ye') : base.students,
    enrollments: state === 'teacher' ? base.enrollments.filter(e => e.teacherId === 'ye') : base.enrollments,
    lessons: state === 'teacher' ? base.lessons.filter(l => l.teacherId === 'ye') : base.lessons,
    schedules: state === 'teacher' ? base.schedules.filter(s => s.teacherId === 'ye') : base.schedules,
  }), [base, state]);

  const auth = useMemo<AuthContextType>(() => ({
    user: state === 'teacher'
      ? { uid: 'preview', role: 'teacher', teacherId: 'ye', teacherName: '叶老师', storeId: 'chebei', isManager: false }
      : { uid: 'preview', role: 'manager', isManager: true },
    loading: false,
    authError: '',
    teachers: base.teachers,
    loginAsTeacher: () => {},
    loginAsManager: () => true,
    logout: () => {},
  }), [base.teachers, state]);

  if (forceSkeleton) {
    return <DashboardSkeleton title="正在加载店长看板" hint="无缓存时先显示页面轮廓，避免空白等待" />;
  }

  return (
    <AuthContext.Provider value={auth}>
      <DashboardPreviewProvider value={preview}>
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900" data-testid="load-preview-banner">
          本地预览加载优化：不连接、不写入生产 Firestore。学生/消课列表分页，店长默认按门店查看。
        </div>
        {state === 'teacher' ? <TeacherDashboard /> : <ManagerDashboard />}
      </DashboardPreviewProvider>
    </AuthContext.Provider>
  );
}
