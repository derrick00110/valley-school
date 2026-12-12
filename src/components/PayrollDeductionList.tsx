import type { PayrollAdjustment } from '../types';
import RestoreLessonButton from './RestoreLessonButton';
import { isRevocationAdjustment } from '../utils/lessonRevocation';
import { formatSignedMoney } from '../utils/payroll';

/** 只展示扣款和备注。金额已经在课时提成里，这里不能再减一次。 */
export default function PayrollDeductionList({
  items,
  onDelete,
  onUndo,
  showPeriod = false,
}: {
  items: PayrollAdjustment[];
  onDelete?: (item: PayrollAdjustment) => void;
  /** 撤回课时生成的扣款走撤销，不单独删除。 */
  onUndo?: (item: PayrollAdjustment) => void;
  showPeriod?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-2 space-y-1">
      {items.map(item => {
        const linked = isRevocationAdjustment(item);
        return (
          <div key={item.id} data-testid={linked ? 'revocation-deduction' : undefined} className={`flex items-start justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs text-rose-700 ${linked ? 'border-rose-300 bg-rose-50' : 'border-rose-100 bg-rose-50'}`}>
            <div className="min-w-0">
              <div className="font-medium">
                {linked ? '撤回课时扣款' : '含扣款'} {formatSignedMoney(item.amount)}
                {showPeriod ? ` · ${item.period}` : ''}
                ，已计入课时提成
              </div>
              <div className="mt-0.5 break-words">备注：{item.note || '（无备注）'}</div>
              {linked && onUndo && (
                <div className="mt-1 text-rose-800 leading-5">这节课已撤回。点右侧「恢复课时」会撤销撤回，学生课时减回，并删掉这笔扣款。</div>
              )}
            </div>
            {linked && onUndo ? (
              <RestoreLessonButton onClick={() => onUndo(item)} />
            ) : !linked && onDelete ? (
              <button type="button" onClick={() => onDelete(item)} className="shrink-0 text-rose-500 hover:text-rose-700">
                删除
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
