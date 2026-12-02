import type { PayrollAdjustment } from '../types';
import { formatSignedMoney } from '../utils/payroll';

/** 只展示扣款和备注。金额已经在课时提成里，这里不能再减一次。 */
export default function PayrollDeductionList({
  items,
  onDelete,
  showPeriod = false,
}: {
  items: PayrollAdjustment[];
  onDelete?: (item: PayrollAdjustment) => void;
  showPeriod?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-2 space-y-1">
      {items.map(item => (
        <div key={item.id} className="flex items-start justify-between gap-2 rounded-lg border border-rose-100 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">
          <div className="min-w-0">
            <div className="font-medium">
              含扣款 {formatSignedMoney(item.amount)}
              {showPeriod ? ` · ${item.period}` : ''}
              ，已计入课时提成
            </div>
            <div className="mt-0.5 break-words">备注：{item.note || '（无备注）'}</div>
          </div>
          {onDelete ? (
            <button type="button" onClick={() => onDelete(item)} className="shrink-0 text-rose-500 hover:text-rose-700">
              删除
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
