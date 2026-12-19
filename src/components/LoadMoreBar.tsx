import { PAGE_SIZE } from '../data/queries';

export default function LoadMoreBar({
  shown,
  total,
  onMore,
  noun = '条',
}: {
  shown: number;
  total: number;
  onMore: () => void;
  noun?: string;
}) {
  if (total <= PAGE_SIZE && shown >= total) {
    return total > 0 ? (
      <p className="text-center text-[11px] text-slate-400 py-2">共 {total} {noun}</p>
    ) : null;
  }
  return (
    <div className="flex flex-col items-center gap-2 py-3" data-testid="load-more-bar">
      <p className="text-[11px] text-slate-400">已显示 {Math.min(shown, total)} / {total} {noun}</p>
      {shown < total && (
        <button
          type="button"
          onClick={onMore}
          className="px-4 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          加载更多
        </button>
      )}
    </div>
  );
}
