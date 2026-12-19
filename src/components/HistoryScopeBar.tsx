export default function HistoryScopeBar({
  showHistory,
  onToggle,
  historyLabel = '查看历史',
  currentLabel = '只看当期',
  hint,
  loading = false,
}: {
  showHistory: boolean;
  onToggle: () => void;
  historyLabel?: string;
  currentLabel?: string;
  hint?: string;
  loading?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 mb-3" data-testid="history-scope-bar">
      <button
        type="button"
        onClick={onToggle}
        disabled={loading}
        className={`text-xs px-2.5 py-1 rounded-lg font-medium ${showHistory ? 'bg-slate-200 text-slate-700' : 'bg-indigo-100 text-indigo-700'}`}
      >
        {loading ? '正在加载历史…' : showHistory ? currentLabel : historyLabel}
      </button>
      <span className="text-[11px] text-slate-400">
        {hint || (showHistory ? '已包含更早周期的记录' : '默认只显示当期、待审核和已撤回记录')}
      </span>
    </div>
  );
}
