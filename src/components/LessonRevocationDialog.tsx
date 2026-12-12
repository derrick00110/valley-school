import { useMemo, useState } from 'react';
import type { Enrollment, LessonRecord, PayrollAdjustment, Student, Teacher } from '../types';
import { getStore } from '../config';
import { formatMoney } from '../utils/commission';
import { formatSignedMoney } from '../utils/payroll';
import {
  planLessonRevocation,
  revocationBlockReason,
  type RevocationContext,
  type RevocationPlan,
} from '../utils/lessonRevocation';

export default function LessonRevocationDialog({
  lessons,
  enrollments,
  students,
  teachers,
  adjustments,
  storeFilter,
  initialSelectedIds,
  initialTeacherId = '',
  initialStudentId = '',
  onClose,
  onConfirm,
}: {
  lessons: LessonRecord[];
  enrollments: Enrollment[];
  students: Student[];
  teachers: Teacher[];
  adjustments: PayrollAdjustment[];
  storeFilter: string;
  initialSelectedIds: string[];
  initialTeacherId?: string;
  initialStudentId?: string;
  onClose: () => void;
  onConfirm: (plan: RevocationPlan) => Promise<void>;
}) {
  const [teacherId, setTeacherId] = useState(initialTeacherId);
  const [studentId, setStudentId] = useState(initialStudentId);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>(initialSelectedIds);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const ctx = useMemo<RevocationContext>(() => ({
    lessons,
    enrollments,
    students,
    teachers,
    adjustments,
  }), [lessons, enrollments, students, teachers, adjustments]);

  const teacherOptions = teachers.filter(teacher => storeFilter === 'all' || teacher.storeId === storeFilter);

  const pool = lessons.filter(lesson => {
    if (lesson.status !== 'approved') return false;
    if (storeFilter !== 'all' && lesson.storeId !== storeFilter) return false;
    if (teacherId && lesson.teacherId !== teacherId) return false;
    return true;
  });

  const studentOptions = students.filter(student => pool.some(lesson => lesson.studentId === student.id));

  const needle = query.trim();
  const visible = pool.filter(lesson => {
    if (studentId && lesson.studentId !== studentId) return false;
    if (!needle) return true;
    const teacherName = teachers.find(teacher => teacher.id === lesson.teacherId)?.name || '';
    return lesson.studentName.includes(needle) || lesson.course.includes(needle) || teacherName.includes(needle);
  });

  const selectable = visible.filter(lesson => revocationBlockReason(lesson, ctx) === null);
  const excluded = visible.filter(lesson => revocationBlockReason(lesson, ctx) !== null);
  const ordered = [...selectable].sort((a, b) => {
    const picked = Number(selected.includes(b.id)) - Number(selected.includes(a.id));
    if (picked !== 0) return picked;
    return b.date.localeCompare(a.date) || a.id.localeCompare(b.id);
  });

  const plan = useMemo(() => planLessonRevocation(ctx, selected), [ctx, selected]);
  const catalog = useMemo(
    () => planLessonRevocation(ctx, ordered.map(lesson => lesson.id)),
    [ctx, ordered],
  );
  const lineById = useMemo(() => new Map(catalog.lines.map(line => [line.lessonId, line])), [catalog.lines]);

  const toggle = (lessonId: string) => {
    setSelected(current => current.includes(lessonId)
      ? current.filter(id => id !== lessonId)
      : [...current, lessonId]);
  };

  const submit = async () => {
    if (!plan.ready || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      await onConfirm(plan);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '撤回失败';
      setError(message);
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="revoke-title"
        data-testid="revocation-dialog"
        className="bg-white rounded-2xl w-full max-w-5xl shadow-xl max-h-[92vh] overflow-hidden flex flex-col"
        onClick={event => event.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
          <div>
            <h3 id="revoke-title" className="font-bold text-slate-800">撤回课时</h3>
            <p className="text-xs text-slate-500 mt-1 leading-5">
              勾选已通过的正式课或赠送课。同一学生有多份报名时，请按课程和锁定比例核对。
              本周期的课会从当前课时提成里直接去掉，不再另记扣款；往期已经发过的课，按锁定比例自动记入本周期。
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 text-sm" aria-label="关闭">✕</button>
        </div>

        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-2 min-h-0">
          <div className="p-4 border-b lg:border-b-0 lg:border-r border-slate-100 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-slate-500">
                <span className="block mb-1">老师</span>
                <select
                  aria-label="按老师筛选"
                  className="w-full px-2 py-1.5 bg-slate-50 border rounded-lg text-sm"
                  value={teacherId}
                  onChange={event => { setTeacherId(event.target.value); setStudentId(''); }}
                >
                  <option value="">全部老师</option>
                  {teacherOptions.map(teacher => (
                    <option key={teacher.id} value={teacher.id}>{teacher.name} · {getStore(teacher.storeId).shortName}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-slate-500">
                <span className="block mb-1">学生</span>
                <select
                  aria-label="按学生筛选"
                  className="w-full px-2 py-1.5 bg-slate-50 border rounded-lg text-sm"
                  value={studentId}
                  onChange={event => setStudentId(event.target.value)}
                >
                  <option value="">全部学生</option>
                  {studentOptions.map(student => (
                    <option key={student.id} value={student.id}>{student.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <input
              aria-label="搜索学生或课程"
              className="w-full px-2 py-1.5 bg-slate-50 border rounded-lg text-sm"
              placeholder="搜索学生或课程"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-400">可撤回 {selectable.length} 节 · 已选 {selected.length} 节</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="text-xs text-indigo-600"
                  onClick={() => setSelected(current => [...new Set([...current, ...selectable.map(lesson => lesson.id)])])}
                >
                  全选当前筛选
                </button>
                <button type="button" className="text-xs text-slate-400" onClick={() => setSelected([])}>清空</button>
              </div>
            </div>

            <div className="space-y-2">
              {ordered.map(lesson => {
                const line = lineById.get(lesson.id);
                const teacher = teachers.find(item => item.id === lesson.teacherId);
                const checked = selected.includes(lesson.id);
                return (
                  <label
                    key={lesson.id}
                    className={`flex gap-2 rounded-xl border px-3 py-2 cursor-pointer ${checked ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}
                  >
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={checked}
                      onChange={() => toggle(lesson.id)}
                      aria-label={`撤回 ${lesson.studentName} ${lesson.date} ${lesson.course}`}
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-slate-800">
                        {lesson.studentName} · {lesson.date}
                        <span className={`ml-2 text-[10px] px-1.5 py-0.5 rounded ${lesson.type === 'gifted' ? 'bg-emerald-50 text-emerald-600' : 'bg-indigo-50 text-indigo-600'}`}>
                          {lesson.type === 'gifted' ? '赠送' : '正式'}
                        </span>
                      </span>
                      <span className="block text-xs text-slate-500 mt-0.5">
                        {line ? `${line.enrollmentLabel} · 锁定 ${line.rateText} · ${line.kind === 'gifted' ? '扣款 ¥0.00' : formatMoney(line.amount)}` : lesson.course}
                        {teacher ? ` · ${teacher.name}` : ''}
                      </span>
                    </span>
                  </label>
                );
              })}
              {ordered.length === 0 && <p className="text-xs text-slate-400 py-6 text-center">当前筛选下没有可撤回的已通过课时</p>}
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
              <h4 className="text-xs font-bold text-slate-600">不能按单节撤回</h4>
              <p className="text-[11px] text-slate-500 mt-1 leading-5">
                过半提成、结课提成和无限课时不在这里改。按单节撤回会把阶段奖金算乱，请仍在审核里处理。
              </p>
              {excluded.length > 0 && (
                <div className="mt-2 space-y-1">
                  {excluded.map(lesson => (
                    <p key={lesson.id} className="text-[11px] text-slate-500">
                      {lesson.studentName} · {lesson.date} · {lesson.course}：{revocationBlockReason(lesson, ctx)}
                    </p>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="p-4 bg-slate-50 space-y-3" data-testid="revocation-preview">
            <h4 className="text-sm font-bold text-slate-800">撤回预览</h4>
            {plan.lines.length === 0 && (
              <p className="text-xs text-slate-500 leading-5">请勾选要撤回的课时。预览会列出学生、日期、报名、锁定比例和单节金额，不用手填扣款。</p>
            )}
            {plan.lines.map(line => (
              <div key={line.lessonId} className="bg-white rounded-xl border border-slate-200 px-3 py-2 text-xs leading-5">
                <div className="font-medium text-slate-800">{line.studentName} · {line.date} · {line.course}</div>
                <div className="text-slate-600">{line.enrollmentLabel}</div>
                <div className="text-slate-600">锁定 {line.rateText} · 单节 {line.kind === 'gifted' ? '¥0.00' : formatMoney(line.amount)}</div>
                <div className={line.timing === 'past' ? 'text-rose-700' : 'text-indigo-700'}>{line.timingText}</div>
                {line.reopenEnrollment && <div className="text-amber-700">该报名已结课，撤回后改回进行中，退回的课时可以继续消。</div>}
              </div>
            ))}
            {plan.blocked.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {plan.summaryError}
                {plan.blocked.map(item => (
                  <div key={item.lessonId} className="mt-1">{item.studentName || '未知学生'} {item.date}：{item.reason}</div>
                ))}
              </div>
            )}
            {plan.previewNotes.length > 0 && (
              <div className="rounded-xl border border-indigo-100 bg-white px-3 py-2 text-xs text-slate-700 space-y-1">
                {plan.previewNotes.map(note => <p key={note}>{note}</p>)}
              </div>
            )}
            {plan.ready && plan.adjustmentsToCreate.map(item => (
              <div key={item.id} className="rounded-xl border border-rose-100 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                <div className="font-medium">将记入本周期扣款 {formatSignedMoney(item.amount)} · {item.period}</div>
                <div className="mt-1 leading-5">备注：{item.note}</div>
              </div>
            ))}
            {plan.ready && plan.adjustmentsToCreate.length === 0 && plan.currentAutoCount > 0 && (
              <p className="text-xs text-indigo-700">这次没有往期已发放的正式课，不会新建扣款。</p>
            )}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between gap-3">
          <p className="text-xs text-rose-600 min-h-[1rem]">{error}</p>
          <div className="flex gap-2 shrink-0">
            <button type="button" onClick={onClose} className="px-4 py-2 bg-slate-100 rounded-lg text-sm">取消</button>
            <button
              type="button"
              data-testid="revocation-confirm"
              disabled={!plan.ready || submitting}
              onClick={() => { void submit(); }}
              className="px-4 py-2 bg-rose-600 text-white rounded-lg text-sm font-medium disabled:opacity-50"
            >
              {submitting ? '撤回中…' : `确认撤回${plan.lines.length ? ` ${plan.lines.length} 节` : ''}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
