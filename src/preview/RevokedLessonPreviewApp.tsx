// 老师端 / 店长端的本地预览。不登录、不订阅、不写入 Firestore。
import { useMemo } from 'react';
import ManagerDashboard from '../pages/ManagerDashboard';
import TeacherDashboard from '../pages/TeacherDashboard';
import { AuthContext, type AuthContextType } from '../contexts/AuthContext';
import { DashboardPreviewProvider, type PreviewManagerTab, type PreviewTeacherTab } from './dashboardPreview';
import { buildRevokedLessonPreview } from './revokedLessonFixture';

function previewView(): 'teacher' | 'finance' | 'student' | 'salary' {
  const view = new URLSearchParams(window.location.search).get('view');
  if (view === 'finance' || view === 'student' || view === 'salary' || view === 'teacher') return view;
  return 'teacher';
}

export default function RevokedLessonPreviewApp() {
  const view = previewView();
  const base = useMemo(() => buildRevokedLessonPreview(), []);
  const teacherTab: PreviewTeacherTab = 'lessons';
  const managerTab: PreviewManagerTab = view === 'salary' ? 'salary' : view === 'student' ? 'students' : 'finance';
  const preview = useMemo(() => ({
    ...base,
    teacherTab,
    managerTab,
    selectedStudentId: view === 'student' ? base.studentId : null,
    lessonFilter: 'all',
  }), [base, managerTab, view]);

  const auth = useMemo<AuthContextType>(() => ({
    user: view === 'teacher'
      ? {
        uid: 'preview',
        role: 'teacher',
        teacherId: base.teacherId,
        teacherName: base.teacherName,
        storeId: base.storeId,
        isManager: false,
      }
      : { uid: 'preview', role: 'manager', isManager: true },
    loading: false,
    authError: '',
    teachers: base.teachers,
    loginAsTeacher: () => {},
    loginAsManager: () => true,
    logout: () => {},
  }), [base, view]);

  return (
    <AuthContext.Provider value={auth}>
      <DashboardPreviewProvider value={preview}>
        {view === 'teacher' ? <TeacherDashboard /> : <ManagerDashboard />}
      </DashboardPreviewProvider>
    </AuthContext.Provider>
  );
}
