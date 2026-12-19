export default function DashboardSkeleton({
  title = '正在加载看板',
  hint = '先画出页面轮廓，数据到达后立即替换',
}: {
  title?: string;
  hint?: string;
}) {
  return (
    <div className="min-h-screen bg-slate-50" data-testid="dashboard-skeleton" aria-busy="true" aria-live="polite">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4">
          <div className="flex items-center justify-between h-14">
            <div className="flex items-center gap-2">
              <div className="skeleton-block w-5 h-5 rounded" />
              <div className="skeleton-block w-24 h-4 rounded" />
              <div className="skeleton-block w-28 h-4 rounded" />
            </div>
            <div className="skeleton-block w-16 h-4 rounded" />
          </div>
          <div className="flex gap-2 pb-2 overflow-hidden">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton-block w-16 h-7 rounded-lg shrink-0" />
            ))}
          </div>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-4 py-4 space-y-4">
        <div>
          <p className="text-sm font-medium text-slate-600">{title}</p>
          <p className="text-xs text-slate-400 mt-0.5">{hint}</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[0, 1].map(card => (
            <div key={card} className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <div className="skeleton-block w-28 h-4 rounded" />
                <div className="skeleton-block w-16 h-4 rounded" />
              </div>
              <div className="grid grid-cols-3 gap-3">
                {[0, 1, 2].map(cell => (
                  <div key={cell} className="text-center space-y-2">
                    <div className="skeleton-block w-10 h-6 rounded mx-auto" />
                    <div className="skeleton-block w-12 h-3 rounded mx-auto" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="bg-white rounded-xl p-4 border border-slate-200">
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-2 flex-1">
                  <div className="skeleton-block w-32 h-4 rounded" />
                  <div className="skeleton-block w-48 h-3 rounded" />
                </div>
                <div className="skeleton-block w-14 h-6 rounded" />
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2" data-testid="list-skeleton" aria-busy="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="bg-white rounded-xl p-4 border border-slate-200">
          <div className="skeleton-block w-36 h-4 rounded mb-2" />
          <div className="skeleton-block w-52 h-3 rounded" />
        </div>
      ))}
    </div>
  );
}
