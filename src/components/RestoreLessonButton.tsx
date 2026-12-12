import { RotateCcw } from 'lucide-react';

/** 店长端恢复误撤回课时的主按钮。老师端不渲染。 */
export default function RestoreLessonButton({
  onClick,
}: {
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid="restore-lesson"
      onClick={event => {
        event.stopPropagation();
        event.preventDefault();
        onClick();
      }}
      className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-rose-700"
    >
      <RotateCcw size={12} />
      恢复课时
      <span className="font-normal opacity-90">撤销撤回</span>
    </button>
  );
}
