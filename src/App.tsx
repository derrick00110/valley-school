// ===================== 主应用 =====================
import React, { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import LoginPage from './pages/LoginPage';
import TeacherDashboard from './pages/TeacherDashboard';
import ManagerDashboard from './pages/ManagerDashboard';
import RevocationPreviewApp from './preview/RevocationPreviewApp';
import LoadPreviewApp from './preview/LoadPreviewApp';
import DashboardSkeleton from './components/DashboardSkeleton';

function revocationPreviewRequested(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === 'revocation';
}

function loadPreviewRequested(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === 'load';
}

function AppContent() {
  const { user, loading, authError } = useAuth();

  if (loading) {
    if (authError) {
      return (
        <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', fontFamily: 'system-ui, sans-serif' }}>
          <div style={{ textAlign: 'center', maxWidth: 320 }}>
            <div style={{ background: '#fef2f2', borderRadius: 12, padding: '12px 16px' }}>
              <p style={{ color: '#dc2626', fontSize: 13, margin: 0 }}>⚠️ {authError}</p>
              <p style={{ color: '#64748b', fontSize: 11, margin: '8px 0 0' }}>
                请确认：<br/>
                1. Firebase 已启用 Anonymous 登录<br/>
                2. Vercel 域名已加入 Firebase 授权域名
              </p>
            </div>
          </div>
        </div>
      );
    }
    return <DashboardSkeleton title="正在连接云端" hint="先显示页面轮廓，登录完成后进入看板" />;
  }

  if (!user) return <ErrorBoundary><LoginPage /></ErrorBoundary>;
  if (user.isManager) return <ErrorBoundary><ManagerDashboard /></ErrorBoundary>;
  return <ErrorBoundary><TeacherDashboard /></ErrorBoundary>;
}

export default function App() {
  const [init, setInit] = useState(false);
  useEffect(() => { setInit(true); }, []);
  if (!init) return <div style={{ minHeight: '100vh', background: '#f8fafc' }} />;
  // 本地预览只用内存数据，不登录、不订阅、不写入 Firestore。
  if (revocationPreviewRequested()) return <RevocationPreviewApp />;
  if (loadPreviewRequested()) return <LoadPreviewApp />;

  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
