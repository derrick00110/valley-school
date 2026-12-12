// 店长端「撤回课时」的本地预览。数据写在内存里，不连接 Firestore。
import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import LessonRevocationDialog from '../components/LessonRevocationDialog';
import PayrollDeductionList from '../components/PayrollDeductionList';
import { ArchiveGap } from '../components/PackageDisplay';
import { getStore } from '../config';
import type { Enrollment, LessonRecord, PayrollAdjustment, Student, Teacher } from '../types';
import { formatMoney, getCurrentPeriodInfo } from '../utils/commission';
import { packageUsage } from '../utils/enrollmentBalance';
import {
  applyRevocationWrites,
  linkedAdjustmentGuidance,
  planUndoRevocation,
  type RevocationPlan,
  type SchoolSnapshot,
} from '../utils/lessonRevocation';
import { buildPayrollReport, selectPayrollAdjustments } from '../utils/payroll';

const MANUAL_NOTE = '唐嘉忆 2026-11-10 多验的一节已改为拒绝，课时费 ¥79.00 此前已发放，此次扣回';

function shiftPeriod(period: string, delta: number): string {
  let [year, month] = period.split('-').map(Number);
  month += delta;
  while (month < 1) {
    month += 12;
    year -= 1;
  }
  while (month > 12) {
    month -= 12;
    year += 1;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

function buildFixture(): { snap: SchoolSnapshot; selectedIds: string[]; currentDate: string; pastDate: string; giftDate: string } {
  const current = getCurrentPeriodInfo().period;
  const past = shiftPeriod(current, -1);
  const basicPeriod = shiftPeriod(current, -3);
  const advancedPeriod = shiftPeriod(current, -4);
  const currentDate = `${current}-20`;
  const pastDate = `${past}-20`;
  const pastDate2 = `${past}-22`;
  const giftDate = `${past}-25`;

  const teachers: Teacher[] = [
    { id: 'ye', name: '叶老师', storeId: 'chebei', role: 'teacher' },
    { id: 'lin', name: '林老师', storeId: 'chebei', role: 'teacher', employmentType: 'parttime', fixedCommissionRate: 0.4 },
  ];
  const students: Student[] = [{
    id: 'tang',
    name: '唐嘉忆',
    phone: '',
    storeId: 'chebei',
    teacherId: 'ye',
    formalLessons: 27,
    giftedLessons: 0,
    totalFormal: 30,
    note: '',
    createdAt: 1,
  }];
  const enrollments: Enrollment[] = [
    {
      id: 'basic',
      studentId: 'tang',
      studentName: '唐嘉忆',
      course: '声乐初级',
      courseType: 'fixed',
      price: 8000,
      teacherId: 'ye',
      storeId: 'chebei',
      enrollmentDate: `${basicPeriod}-16`,
      commissionPeriod: basicPeriod,
      commissionRate: 0.2,
      formalLessons: 10,
      giftedLessons: 1,
      lessonsPerSession: 160,
      isUnlimited: false,
      unlimitedHalfApproved: false,
      status: 'active',
      createdAt: 1,
    },
    {
      id: 'advanced',
      studentId: 'tang',
      studentName: '唐嘉忆',
      course: '声乐高级',
      courseType: 'fixed',
      price: 42000,
      teacherId: 'ye',
      storeId: 'chebei',
      enrollmentDate: `${advancedPeriod}-16`,
      commissionPeriod: advancedPeriod,
      commissionRate: 0.3,
      formalLessons: 20,
      giftedLessons: 0,
      lessonsPerSession: 630,
      isUnlimited: false,
      unlimitedHalfApproved: false,
      status: 'active',
      createdAt: 2,
    },
    {
      id: 'piano',
      studentId: 'tang',
      studentName: '唐嘉忆',
      course: '钢琴无限课时',
      courseType: 'unlimited',
      price: 12800,
      teacherId: 'ye',
      storeId: 'chebei',
      enrollmentDate: `${past}-16`,
      commissionPeriod: past,
      commissionRate: 0.2,
      formalLessons: 0,
      giftedLessons: 0,
      lessonsPerSession: 0,
      isUnlimited: true,
      unlimitedHalfApproved: true,
      status: 'active',
      createdAt: 3,
    },
  ];
  const lesson = (partial: Pick<LessonRecord, 'id' | 'enrollmentId' | 'course' | 'date' | 'type'> & Partial<LessonRecord>): LessonRecord => ({
    studentId: 'tang',
    studentName: '唐嘉忆',
    teacherId: 'ye',
    storeId: 'chebei',
    commissionAmount: 0,
    status: 'approved',
    createdAt: 1,
    ...partial,
  });
  const lessons: LessonRecord[] = [
    lesson({ id: 'past-a', enrollmentId: 'basic', course: '声乐初级', date: pastDate, type: 'formal', commissionAmount: 160, createdAt: 10 }),
    lesson({ id: 'past-b', enrollmentId: 'basic', course: '声乐初级', date: pastDate2, type: 'formal', commissionAmount: 160, createdAt: 11 }),
    lesson({ id: 'gift-a', enrollmentId: 'basic', course: '声乐初级', date: giftDate, type: 'gifted', commissionAmount: 0, createdAt: 12 }),
    lesson({ id: 'current-b', enrollmentId: 'advanced', course: '声乐高级', date: currentDate, type: 'formal', commissionAmount: 630, createdAt: 13 }),
    lesson({ id: 'half-piano', enrollmentId: 'piano', course: '钢琴无限课时', date: currentDate, type: 'half', commissionAmount: 1280, createdAt: 14 }),
  ];
  const adjustments: PayrollAdjustment[] = [{
    id: 'ye-2026-11-tang-jiayi',
    teacherId: 'ye',
    teacherName: '叶老师',
    storeId: 'chebei',
    period: current,
    amount: -79,
    note: MANUAL_NOTE,
    createdAt: 1,
  }];
  return {
    snap: { lessons, students, enrollments, adjustments },
    selectedIds: ['past-a', 'current-b', 'gift-a'],
    currentDate,
    pastDate,
    giftDate,
  };
}

const FIXTURE = buildFixture();

function periodRow(snap: SchoolSnapshot) {
  const current = getCurrentPeriodInfo().period;
  const report = buildPayrollReport({
    teachers: [
      { id: 'ye', name: '叶老师', storeId: 'chebei', role: 'teacher' },
    ],
    enrollments: snap.enrollments,
    lessons: snap.lessons,
    adjustments: snap.adjustments,
    storeId: 'chebei',
    fromPeriod: current,
    toPeriod: current,
  });
  return report.details.find(row => row.teacherId === 'ye' && row.period === current)!;
}

export default function RevocationPreviewApp() {
  const [before] = useState(FIXTURE.snap);
  const [snap, setSnap] = useState(FIXTURE.snap);
  const [phase, setPhase] = useState<'pick' | 'done'>('pick');
  const [open, setOpen] = useState(true);
  const current = getCurrentPeriodInfo();
  const tang = snap.students.find(student => student.id === 'tang')!;
  const computedFormal = snap.enrollments
    .filter(enrollment => enrollment.studentId === 'tang' && !enrollment.isUnlimited)
    .reduce((sum, enrollment) => sum + packageUsage(enrollment, snap.lessons).formalRemaining, 0);
  const computedGift = snap.enrollments
    .filter(enrollment => enrollment.studentId === 'tang')
    .reduce((sum, enrollment) => sum + packageUsage(enrollment, snap.lessons).giftedRemaining, 0);
  const beforeTang = before.students.find(student => student.id === 'tang')!;
  const salary = periodRow(snap);
  const deductions = selectPayrollAdjustments(snap.adjustments, {
    teacherId: 'ye',
    storeId: 'chebei',
    period: current.period,
  });

  const confirm = async (plan: RevocationPlan) => {
    setSnap(applyRevocationWrites(snap, plan));
    setPhase('done');
    setOpen(false);
  };

  const undo = (revocationId: string) => {
    const plan = planUndoRevocation({
      ...snap,
      teachers: [
        { id: 'ye', name: '叶老师', storeId: 'chebei', role: 'teacher' },
        { id: 'lin', name: '林老师', storeId: 'chebei', role: 'teacher', employmentType: 'parttime', fixedCommissionRate: 0.4 },
      ],
    }, { revocationId });
    if (!plan.ready) return;
    setSnap(applyRevocationWrites(snap, plan));
    setPhase('pick');
    setOpen(true);
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center gap-2">
          <ShieldCheck size={20} className="text-indigo-600" />
          <span className="font-bold text-sm">店长管理端</span>
          <span className="text-xs text-slate-400 bg-slate-100 px-2 py-0.5 rounded">{current.label}</span>
          <span className="text-xs text-amber-700 bg-amber-50 px-2 py-0.5 rounded">本地预览，不会写入云端</span>
        </div>
      </header>
      <main className="max-w-5xl mx-auto px-4 py-4">
        {phase === 'done' && (
          <div data-testid="revocation-result" className="space-y-4">
            <div className="bg-emerald-50 border border-emerald-100 rounded-2xl px-4 py-3 text-sm text-emerald-800">
              已撤回 3 节。唐嘉忆的正式课时档案从 {beforeTang.formalLessons} 节变为 {tang.formalLessons} 节，赠送从 {beforeTang.giftedLessons} 节变为 {tang.giftedLessons} 节。
            </div>
            <section className="bg-white rounded-2xl border border-slate-200 p-4">
              <h2 className="font-bold text-sm mb-2">学生档案 · 唐嘉忆</h2>
              <p className="text-xs text-slate-600">
                <ArchiveGap stored={tang.formalLessons} computed={computedFormal} />
                <span> · 赠送档案 {tang.giftedLessons} 节 · 按已通过赠送剩余 {computedGift} 节</span>
              </p>
              <div className="mt-3 space-y-1">
                {snap.lessons.filter(lesson => lesson.teacherId === 'ye' && lesson.type !== 'half').map(lesson => (
                  <div key={lesson.id} className="flex items-center justify-between gap-2 text-xs bg-slate-50 rounded-lg px-3 py-2">
                    <span>{lesson.date} · {lesson.course} · {lesson.type === 'gifted' ? '赠送' : '正式'}</span>
                    <span className="flex items-center gap-2">
                      {lesson.revocationId && lesson.status === 'rejected' ? (
                        <>
                          <span className="text-rose-600">已撤回</span>
                          <button type="button" className="text-slate-700" onClick={() => undo(lesson.revocationId!)}>撤销撤回</button>
                        </>
                      ) : (
                        <span className="text-green-600">已通过</span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </section>
            <section className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-bold text-sm">薪资结算 · {getStore('chebei').name}</h2>
                  <p className="text-xs text-slate-400 mt-0.5">{current.label} · 叶老师</p>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-500">课时提成</div>
                  <div className="text-sm font-bold text-indigo-700">{formatMoney(salary.lessonCommission)}</div>
                </div>
              </div>
              <p className="text-xs text-indigo-700 mt-2">
                {FIXTURE.currentDate} 的声乐高级在本周期，已从课时提成去掉，没有另记一笔扣款。往期 {FIXTURE.pastDate} 的声乐初级记在下面的自动扣款里。
              </p>
              <PayrollDeductionList
                items={deductions}
                onDelete={item => {
                  if (linkedAdjustmentGuidance(item)) return;
                  setSnap(currentSnap => ({
                    ...currentSnap,
                    adjustments: currentSnap.adjustments.filter(adjustment => adjustment.id !== item.id),
                  }));
                }}
                onUndo={item => {
                  if (item.revocationId) undo(item.revocationId);
                }}
              />
            </section>
          </div>
        )}
        {phase === 'pick' && !open && (
          <p className="text-sm text-slate-500">请从消课审核或薪资结算打开撤回课时。</p>
        )}
      </main>
      {open && (
        <LessonRevocationDialog
          lessons={snap.lessons}
          enrollments={snap.enrollments}
          students={snap.students}
          teachers={[
            { id: 'ye', name: '叶老师', storeId: 'chebei', role: 'teacher' },
            { id: 'lin', name: '林老师', storeId: 'chebei', role: 'teacher', employmentType: 'parttime', fixedCommissionRate: 0.4 },
          ]}
          adjustments={snap.adjustments}
          storeFilter="all"
          initialSelectedIds={FIXTURE.selectedIds}
          initialTeacherId="ye"
          initialStudentId="tang"
          onClose={() => setOpen(false)}
          onConfirm={confirm}
        />
      )}
    </div>
  );
}
