import { createContext, useContext, type ReactNode } from 'react';
import type { Enrollment, LeaveRecord, LessonRecord, PayrollAdjustment, ScheduleAppointment, StoreId, Student, Teacher } from '../types';

export type PreviewTeacherTab = 'schedule' | 'students' | 'lessons' | 'salary' | 'leave';
export type PreviewManagerTab = 'overview' | 'board' | 'teachers' | 'students' | 'schedule' | 'leave' | 'finance' | 'salary';

/** 本地预览注入的内存数据。有值时看板不订阅、不写入 Firestore。 */
export interface DashboardPreview {
  teachers: Teacher[];
  students: Student[];
  enrollments: Enrollment[];
  lessons: LessonRecord[];
  adjustments: PayrollAdjustment[];
  schedules: ScheduleAppointment[];
  leaves: LeaveRecord[];
  teacherId: string;
  teacherName: string;
  storeId: StoreId;
  studentId: string;
  studentName: string;
  /** 撤回前，按已通过消课算出的剩余正式课时。 */
  beforeRemaining: number;
  teacherTab?: PreviewTeacherTab;
  managerTab?: PreviewManagerTab;
  selectedStudentId?: string | null;
  lessonFilter?: string;
}

const DashboardPreviewContext = createContext<DashboardPreview | null>(null);

export function DashboardPreviewProvider({
  value,
  children,
}: {
  value: DashboardPreview;
  children: ReactNode;
}) {
  return <DashboardPreviewContext.Provider value={value}>{children}</DashboardPreviewContext.Provider>;
}

export function useDashboardPreview(): DashboardPreview | null {
  return useContext(DashboardPreviewContext);
}
