import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

// 错误边界：确保任何崩溃都能看到提示
function FallbackUI() {
  return (
    <div style={{ padding: '40px', textAlign: 'center', fontFamily: 'system-ui' }}>
      <h2 style={{ color: '#333' }}>山谷音乐学校管理系统</h2>
      <p style={{ color: '#666' }}>系统正在加载中，请稍候...</p>
      <p style={{ color: '#999', fontSize: '14px' }}>
        如果长时间停留在本页面，请检查 Firebase 配置
      </p>
    </div>
  );
}

const rootEl = document.getElementById('root')!;

function mount(node: React.ReactNode) {
  ReactDOM.createRoot(rootEl).render(<React.StrictMode>{node}</React.StrictMode>);
}

// 本地预览不加载登录，避免看板去订阅或写入生产 Firestore。
const previewKind = new URLSearchParams(window.location.search).get('preview');
const loaded = previewKind === 'revocation'
  ? import('./preview/RevocationPreviewApp')
  : previewKind === 'revoked'
    ? import('./preview/RevokedLessonPreviewApp')
    : previewKind === 'load'
      ? import('./preview/LoadPreviewApp')
      : import('./App');

loaded.then(mod => {
  try {
    mount(<mod.default />);
  } catch (e) {
    console.error('App crashed:', e);
    mount(<FallbackUI />);
  }
}).catch(e => {
  console.error('App load failed:', e);
  mount(<FallbackUI />);
});
