import type { ReactNode } from 'react';
import type { Enrollment, LessonRecord, Teacher } from '../types';
import { formatPeriodLabel } from '../config';
import { formatMoney } from '../utils/commission';
import {
  chooseFifoEnrollment,
  compareEnrollmentAge,
  computedFormalRemaining,
  enrollmentDateLabel,
  formalPackageSummary,
  formalRemainingBefore,
  isUnlimitedEnrollment,
  lockedQuote,
  lockedRateText,
  nextFormalFee,
  notYetAvailableText,
  olderRemainingAt,
  packageUsage,
  type StudentCategory,
} from '../utils/enrollmentBalance';

const CATEGORIES: { id: StudentCategory; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'unlimited', label: '无限课时' },
  { id: 'vocal', label: '声乐课' },
];

export function StudentCategoryFilter({
  value,
  onChange,
}: {
  value: StudentCategory;
  onChange: (value: StudentCategory) => void;
}) {
  return (
    <div>
      <div className="flex flex-wrap gap-1">
        {CATEGORIES.map(option => (
          <button
            key={option.id}
            type="button"
            onClick={() => onChange(option.id)}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium ${value === option.id ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}
          >
            {option.label}
          </button>
        ))}
      </div>
      <p className="text-[10px] text-slate-400 mt-1">
        声乐课包含课程名里有「声乐」的报名，含无限课时声乐。同时符合的学生在两个筛选里都会出现。选「全部」看所有学生。
      </p>
    </div>
  );
}

export function ArchiveGap({
  stored,
  computed,
}: {
  stored: number;
  computed: number;
}) {
  if (stored === computed) {
    return <span>按已通过消课剩余 {computed} 节</span>;
  }
  const diff = stored - computed;
  return (
    <span className="text-amber-700">
      按已通过消课剩余 {computed} 节 · 档案记录 {stored} 节（相差 {diff > 0 ? '+' : ''}{diff}，未改档案）
    </span>
  );
}

export function studentComputedRemaining(
  enrollments: Enrollment[],
  lessons: LessonRecord[],
  studentId: string,
): number {
  return computedFormalRemaining(enrollments, lessons, studentId);
}

function periodText(period: string | undefined): string {
  if (!period) return '';
  return formatPeriodLabel(period);
}

export function FormalPackageRow({
  enrollment,
  enrollments,
  lessons,
  teacher,
  onDeductFormal,
  onDeductGifted,
  extra,
}: {
  enrollment: Enrollment;
  enrollments: Enrollment[];
  lessons: LessonRecord[];
  teacher: Teacher | null | undefined;
  onDeductFormal: () => void;
  onDeductGifted: () => void;
  extra?: ReactNode;
}) {
  const usage = packageUsage(enrollment, lessons);
  const quote = lockedQuote(enrollment, enrollments, teacher);
  const rateText = lockedRateText(enrollment, enrollments, teacher);
  const fee = nextFormalFee(Number(enrollment.price) || 0, quote.rate, Number(enrollment.formalLessons) || 0);
  const feeText = formatMoney(fee);
  const summary = formalPackageSummary({
    enrollmentDate: enrollment.enrollmentDate,
    course: enrollment.course,
    rateText,
    remaining: usage.formalRemaining,
    pack: usage.formalPack,
    feeText,
  });
  const period = periodText(enrollment.commissionPeriod);
  const giftText = usage.giftedPack > 0 ? ` · 赠送剩余 ${usage.giftedRemaining}/${usage.giftedPack}` : '';
  const unlimited = isUnlimitedEnrollment(enrollment);
  const choice = unlimited
    ? null
    : chooseFifoEnrollment(enrollments, lessons, enrollment.studentId, enrollment.course);
  const actionable = !unlimited && enrollment.status === 'active' && choice?.enrollment?.id === enrollment.id;
  const older = choice?.enrollment && choice.enrollment.id !== enrollment.id ? choice.enrollment : null;
  const blocked = !unlimited && enrollment.status === 'active' && usage.formalOpen > 0 && !!older;
  const heldByPending = !unlimited && enrollment.status === 'active' && usage.formalRemaining > 0 && usage.formalOpen === 0;
  const usedUp = !unlimited && usage.formalRemaining === 0;

  const giftedButton = enrollment.status === 'active' && usage.giftedOpen > 0 ? (
    <button
      type="button"
      onClick={onDeductGifted}
      className="mt-2 text-xs bg-emerald-50 text-emerald-700 border border-emerald-100 px-2 py-1 rounded-lg"
    >
      消赠送 · {enrollmentDateLabel(enrollment.enrollmentDate)} · 剩余 {usage.giftedRemaining}/{usage.giftedPack} 节
    </button>
  ) : null;

  if (unlimited) {
    return (
      <div className="rounded-xl border border-amber-100 bg-amber-50/50 px-3 py-2">
        <div className="text-xs font-medium text-amber-800">{enrollmentDateLabel(enrollment.enrollmentDate)} · {enrollment.course} · 无限课时</div>
        <div className="text-xs text-amber-900 mt-0.5">锁定 {rateText}{period ? ` · ${period}` : ''}</div>
        {usage.formalOpen > 0 && (
          <button type="button" onClick={onDeductFormal} className="mt-2 w-full text-left rounded-lg bg-white border border-amber-200 px-2 py-1.5">
            <div className="text-sm font-semibold text-amber-800">消正式课</div>
            <div className="text-xs text-slate-700">{summary}{giftText}</div>
          </button>
        )}
        {giftedButton}
        {extra}
      </div>
    );
  }

  return (
    <div className={`rounded-xl border px-3 py-2 ${actionable ? 'border-indigo-200 bg-white' : 'border-slate-200 bg-slate-50'}`}>
      {actionable ? (
        <button type="button" onClick={onDeductFormal} className="w-full text-left">
          <div className="text-sm font-semibold text-indigo-700">消正式课</div>
          <div className="text-xs text-slate-800 mt-0.5">{summary}{giftText}</div>
          {period && <div className="text-[10px] text-slate-400 mt-0.5">周期 {period}</div>}
          {usage.formalPending > 0 && (
            <div className="text-[10px] text-amber-700 mt-0.5">另有待审核 {usage.formalPending} 节，剩余按已通过计算</div>
          )}
        </button>
      ) : (
        <div>
          <div className="text-sm font-semibold text-slate-500">
            {blocked ? '未到可消课' : usedUp ? '已用完' : heldByPending ? '待审核已占满' : enrollment.status === 'completed' ? '已结课' : '暂不可消'}
          </div>
          <div className="text-xs text-slate-700 mt-0.5">{summary}{giftText}</div>
          {period && <div className="text-[10px] text-slate-400 mt-0.5">周期 {period}</div>}
          {blocked && older && (
            <div className="text-[11px] text-amber-700 mt-1">
              {notYetAvailableText({
                enrollmentDate: older.enrollmentDate,
                rateText: lockedRateText(older, enrollments, teacher),
                remaining: packageUsage(older, lessons).formalRemaining,
              })}
            </div>
          )}
          {heldByPending && (
            <div className="text-[11px] text-amber-700 mt-1">剩余 {usage.formalRemaining} 节，待审核 {usage.formalPending} 节，暂不能再提交。</div>
          )}
          {usedUp && (
            <div className="text-[11px] text-slate-500 mt-1">剩余 0 节，不再显示消课。未自动标为结课。</div>
          )}
        </div>
      )}
      {giftedButton}
      {extra}
    </div>
  );
}

export function sortedEnrollments(enrollments: Enrollment[]): Enrollment[] {
  return [...enrollments].sort(compareEnrollmentAge);
}

export function LessonPackageNote({
  lesson,
  enrollment,
  enrollments,
  lessons,
  teacher,
  formulaFee,
}: {
  lesson: LessonRecord;
  enrollment: Enrollment | undefined;
  enrollments: Enrollment[];
  lessons: LessonRecord[];
  teacher: Teacher | null | undefined;
  formulaFee: number;
}) {
  if (!enrollment) {
    return <div className="text-[11px] text-slate-400 mt-1">找不到对应报名{lesson.course ? ` · 记录课程 ${lesson.course}` : ''}</div>;
  }
  const rateText = lockedRateText(enrollment, enrollments, teacher);
  const period = periodText(enrollment.commissionPeriod);
  const stored = Number(lesson.commissionAmount) || 0;
  const storedDiffers = formulaFee > 0 && Math.abs(stored - formulaFee) > 0.01;
  const before = lesson.type === 'formal' ? formalRemainingBefore(enrollment, lessons, lesson) : null;
  const older = lesson.type === 'formal' ? olderRemainingAt(enrollments, lessons, lesson) : [];

  return (
    <div className="mt-1 text-[11px] leading-5 text-slate-500">
      <div className="text-slate-700">
        本条使用的报名：{enrollmentDateLabel(enrollment.enrollmentDate)} · {enrollment.course} · {enrollment.formalLessons || 0}节
        {isUnlimitedEnrollment(enrollment) ? ' · 无限课时' : ''}
      </div>
      <div>锁定 {rateText}{period ? ` · 周期 ${period}` : ''}</div>
      {before != null && <div>提交前本包剩余 {before} 节</div>}
      {formulaFee > 0 && <div>本节课时费 {formatMoney(formulaFee)}</div>}
      {storedDiffers && <div>已记录 {formatMoney(stored)}，未改这条历史金额</div>}
      {older.map(row => (
        <div key={row.enrollment.id} className="text-amber-700">
          仍记在上面这个报名上，没有改回更早的套餐。更早的{enrollmentDateLabel(row.enrollment.enrollmentDate)}（锁定 {lockedRateText(row.enrollment, enrollments, teacher)}）没有被这节课扣减，当时仍剩 {row.remaining} 节。
        </div>
      ))}
    </div>
  );
}
