// ===================== 店长端看板 =====================
import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { db, APP_ID } from '../firebase';
import { collection, updateDoc, doc, deleteDoc, setDoc, writeBatch, deleteField } from 'firebase/firestore';
import { STORES, getStore } from '../config';
import { calcLessonFee, calcUnlimitedHalfCommission, calcUpgradeForLessons, commissionRateText, getCurrentPeriodInfo, formatMoney, resolveTeacherCommission } from '../utils/commission';
import {
  PAYROLL_ADJUSTMENTS_COLLECTION,
  lessonCommissionWithAdjustment,
  listPeriodOptions,
  periodLabel,
  readPayrollAdjustment,
  roundMoney,
  selectPayrollAdjustments,
  teacherBasePay,
} from '../utils/payroll';
import { formalPackageSummary, lockedQuote, lockedRateText, nextFormalFee, packageUsage, studentMatchesCategory } from '../utils/enrollmentBalance';
import { applyRevocationWrites, linkedAdjustmentGuidance, planUndoRevocation, revocationBlockReason, type RevocationPlan, type RevocationWrites } from '../utils/lessonRevocation';
import { isRevokedLesson, lessonMatchesStatusFilter } from '../utils/lessonStatus';
import { useDashboardPreview } from '../preview/dashboardPreview';
import type { StudentCategory } from '../utils/enrollmentBalance';
import { countedStageLessonIds, lessonKindClass, lessonKindLabel, unlimitedPhase } from '../utils/unlimitedStage';
import { shortId, formatDate, formatDateDisplay } from '../utils/helpers';
import type { Teacher, Student, Enrollment, LessonRecord, ScheduleAppointment, LeaveRecord, PayrollAdjustment } from '../types';
import DataBoard from '../components/DataBoard';
import LessonRevocationDialog from '../components/LessonRevocationDialog';
import LessonStatusBadge from '../components/LessonStatusBadge';
import PayrollDeductionList from '../components/PayrollDeductionList';
import RestoreLessonButton from '../components/RestoreLessonButton';
import { ArchiveGap, LessonPackageNote, sortedEnrollments, studentComputedRemaining, StudentCategoryFilter } from '../components/PackageDisplay';
import ManagerLeavePanel from '../components/ManagerLeavePanel';
import { storeMatchesFilter } from '../utils/leave';
import { useManagerSchoolData, storesForFilter, readStoredStoreFilter, writeStoredStoreFilter } from '../data/useSchoolData';
import { currentPeriodDateBounds, lessonInCurrentView, scheduleInCurrentView } from '../data/queries';
import { writeCache, invalidateStoreCache, invalidatePayrollCache } from '../data/localCache';
import DashboardSkeleton, { ListSkeleton } from '../components/DashboardSkeleton';
import LoadMoreBar from '../components/LoadMoreBar';
import HistoryScopeBar from '../components/HistoryScopeBar';
import { usePagedList } from '../hooks/usePagedList';
import {
  Music, Users, BookOpen, DollarSign, LogOut, CheckCircle, XCircle, Plus, Trash2,
  Calendar, Clock, Search, Filter, Building2, ShieldCheck, Loader2, AlertCircle, Gift, Download, BarChart3, Umbrella
} from 'lucide-react';

type Tab = 'overview' | 'board' | 'teachers' | 'students' | 'schedule' | 'leave' | 'finance' | 'salary';

export default function ManagerDashboard() {
  const preview = useDashboardPreview();
  const { user, logout } = useAuth();
  const [storeFilter, setStoreFilter] = useState<string>(() => preview ? preview.storeId : readStoredStoreFilter());
  const [tab, setTab] = useState<Tab>(preview?.managerTab ?? 'overview');
  const [showLessonHistory, setShowLessonHistory] = useState(false);
  const [showScheduleHistory, setShowScheduleHistory] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<string | null>(preview?.selectedStudentId ?? null);
  const [showRevoke, setShowRevoke] = useState(false);
  const [periodFilter, setPeriodFilter] = useState<'current' | 'all'>('current');

  const periodBounds = currentPeriodDateBounds();
  const lessonStudentIds = selectedStudent ? [selectedStudent] : [];
  const live = useManagerSchoolData({
    enabled: !preview,
    storeIds: storesForFilter(storeFilter),
    // 工资、看板、学生剩余课时、撤回都要完整消课；日常总览只拉当期。
    fullLessons: Boolean(!preview && (showLessonHistory || tab === 'board' || tab === 'students' || tab === 'salary' || tab === 'finance' || showRevoke || periodFilter === 'all')),
    fullSchedules: Boolean(!preview && showScheduleHistory),
    lessonStudentIds,
  });

  // Data。本地预览直接用内存里的撤回结果，不订阅 Firestore。
  const [previewTeachers, setPreviewTeachers] = useState<Teacher[]>(() => preview?.teachers ?? []);
  const [previewStudents, setPreviewStudents] = useState<Student[]>(() => preview?.students ?? []);
  const [previewEnrollments, setPreviewEnrollments] = useState<Enrollment[]>(() => preview?.enrollments ?? []);
  const [previewLessons, setPreviewLessons] = useState<LessonRecord[]>(() => preview?.lessons ?? []);
  const [previewSchedules, setPreviewSchedules] = useState<ScheduleAppointment[]>(() => preview?.schedules ?? []);
  const [previewLeaves, setPreviewLeaves] = useState<LeaveRecord[]>(() => preview?.leaves ?? []);
  const [previewAdjustments, setPreviewAdjustments] = useState<PayrollAdjustment[]>(() => preview?.adjustments ?? []);

  const teachers = preview ? previewTeachers : live.teachers;
  const students = preview ? previewStudents : live.students;
  const enrollments = preview ? previewEnrollments : live.enrollments;
  const lessons = preview ? previewLessons : live.lessons;
  const schedules = preview ? previewSchedules : live.schedules;
  const leaves = preview ? previewLeaves : live.leaves;
  const adjustments = preview ? previewAdjustments : live.adjustments;
  const setTeachers = preview ? setPreviewTeachers : live.setTeachers;
  const setStudents = preview ? setPreviewStudents : live.setStudents;
  const setEnrollments = preview ? setPreviewEnrollments : live.setEnrollments;
  const setLessons = preview ? setPreviewLessons : live.setLessons;
  const setSchedules = preview ? setPreviewSchedules : live.setSchedules;
  const setLeaves = preview ? setPreviewLeaves : live.setLeaves;
  const setAdjustments = preview ? setPreviewAdjustments : live.setAdjustments;

  // Modals
  const [showAddTeacher, setShowAddTeacher] = useState(false);
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [showAddEnrollment, setShowAddEnrollment] = useState(false);
  const [showSalaryDetail, setShowSalaryDetail] = useState<string | null>(null);
  const [deleteConfirmStudent, setDeleteConfirmStudent] = useState<string | null>(null);
  const [deleteConfirmTeacher, setDeleteConfirmTeacher] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState('');
  useEffect(() => {
    if (toastMsg) {
      const t = setTimeout(() => setToastMsg(''), 8000);
      return () => clearTimeout(t);
    }
  }, [toastMsg]);
  const [teacherForm, setTeacherForm] = useState({ name: '', storeId: 'dongguan' as string, employmentType: 'fulltime' as 'fulltime' | 'parttime' });
  const [studentForm, setStudentForm] = useState({ name: '', phone: '', teacherId: '', storeId: 'dongguan' as string, note: '' });
  const [enrollmentForm, setEnrollmentForm] = useState({ studentId: '', studentName: '', course: '', courseType: 'fixed' as string, price: '', teacherId: '', storeId: 'dongguan' as string, formalLessons: '', giftedLessons: '0', isUnlimited: 'false' as string });
  const [searchTerm, setSearchTerm] = useState('');
  const [archiveCategory, setArchiveCategory] = useState<StudentCategory>('all');
  const [editEnrollment, setEditEnrollment] = useState<string | null>(null);
  const [editPrice, setEditPrice] = useState('');
  const [editFormal, setEditFormal] = useState('');
  const [editGifted, setEditGifted] = useState('');
  const [editUnlimited, setEditUnlimited] = useState('false');
  const [lessonFilter, setLessonFilter] = useState(preview?.lessonFilter ?? 'all');
  const [courseFilter, setCourseFilter] = useState('all'); // all | unlimited | regular

  // Period
  const period = getCurrentPeriodInfo();
  const [deductionForm, setDeductionForm] = useState({ teacherId: '', period: '', amount: '', note: '' });
  const [savingDeduction, setSavingDeduction] = useState(false);
  const [revokeSeed, setRevokeSeed] = useState<string[]>([]);

  useEffect(() => {
    if (!preview) writeStoredStoreFilter(storeFilter);
  }, [storeFilter, preview]);

  // 过滤
  const filteredData = <T extends { storeId?: string }>(arr: T[]) => {
    if (storeFilter === 'all') return arr;
    return arr.filter(x => x.storeId === storeFilter);
  };

  const blockPreviewWrite = () => {
    if (!preview) return false;
    setToastMsg('本地预览，不会写入云端');
    return true;
  };

  const applyLocalRevocation = (writes: RevocationWrites) => {
    // 补丁里的课时是计划时算出的绝对值，重复套用不会再加一节。
    setLessons(prev => applyRevocationWrites({ lessons: prev, students: [], enrollments: [], adjustments: [] }, writes).lessons);
    setStudents(prev => applyRevocationWrites({ lessons: [], students: prev, enrollments: [], adjustments: [] }, writes).students);
    setEnrollments(prev => applyRevocationWrites({ lessons: [], students: [], enrollments: prev, adjustments: [] }, writes).enrollments);
    setAdjustments(prev => applyRevocationWrites({ lessons: [], students: [], enrollments: [], adjustments: prev }, writes).adjustments);
    if (!preview) {
      for (const storeId of storesForFilter(storeFilter)) void invalidateStoreCache(storeId);
      void invalidatePayrollCache();
    }
  };

  // ---- 店长操作：审核消课 ----
  const handleApproveLesson = async (lessonId: string) => {
    if (blockPreviewWrite()) return;
    const lesson = lessons.find(l => l.id === lessonId);
    if (!lesson) { setToastMsg('未找到消课记录'); return; }
    const s = STORES.find(x => x.id === lesson.storeId);
    if (!s) { setToastMsg('门店信息错误'); return; }
    try {
      const colRef = collection(db, `lessons_${s.id}`);
      const isStage = lesson.type === 'half' || lesson.type === 'close';
      await updateDoc(doc(colRef, lessonId), {
        status: 'approved',
        approvedBy: 'manager',
        approvedAt: Date.now(),
        // 新的过半/结课记在审核当天所在周期。已经通过的旧记录不会再走这里。
        ...(isStage ? { date: formatDate(new Date()) } : {}),
      } as any);
      if (lesson.type === 'half') {
        // 过半只确认里程碑，课程继续。
        const enrollment = enrollments.find(e => e.id === lesson.enrollmentId);
        if (enrollment) {
          const enCol = collection(db, `enrollments_${enrollment.storeId}`);
          await updateDoc(doc(enCol, enrollment.id), {
            unlimitedHalfApproved: true,
            halfRequested: false,
          } as any);
        }
        setToastMsg(`${lesson.studentName} 过半提成已通过，已标记课时过半`);
        return;
      }
      if (lesson.type === 'close') {
        const enrollment = enrollments.find(e => e.id === lesson.enrollmentId);
        if (enrollment) {
          const enCol = collection(db, `enrollments_${enrollment.storeId}`);
          await updateDoc(doc(enCol, enrollment.id), {
            status: 'completed',
            closeRequested: false,
          } as any);
        }
        setToastMsg(`${lesson.studentName} 结课提成已通过，课程已结课`);
        return;
      }
      // 正常消课：扣学生课时
      const stu = students.find(st => st.id === lesson.studentId);
      if (stu) {
        const stuCol = collection(db, `students_${s.id}`);
        if (lesson.type === 'formal') {
          await updateDoc(doc(stuCol, lesson.studentId), { formalLessons: Math.max(0, stu.formalLessons - 1) } as any);
        } else {
          await updateDoc(doc(stuCol, lesson.studentId), { giftedLessons: Math.max(0, stu.giftedLessons - 1) } as any);
        }
      }
      setToastMsg(`${lesson.studentName} 消课审核通过！`);
    } catch (e: any) { setToastMsg('审核失败：' + e.message); }
  };

  const handleRejectLesson = async (lessonId: string) => {
    if (blockPreviewWrite()) return;
    const lesson = lessons.find(l => l.id === lessonId);
    if (!lesson) { setToastMsg('未找到消课记录'); return; }
    const s = STORES.find(x => x.id === lesson.storeId);
    if (!s) { setToastMsg('门店信息错误'); return; }
    try {
      const colRef = collection(db, `lessons_${s.id}`);
      await updateDoc(doc(colRef, lessonId), { status: 'rejected', approvedBy: 'manager', approvedAt: Date.now() } as any);
      if (lesson.type === 'half' || lesson.type === 'close') {
        // 拒绝后允许老师重新提交这一段，不改报名状态。
        const enrollment = enrollments.find(e => e.id === lesson.enrollmentId);
        if (enrollment) {
          const enCol = collection(db, `enrollments_${enrollment.storeId}`);
          const patch = lesson.type === 'half' ? { halfRequested: false } : { closeRequested: false };
          await updateDoc(doc(enCol, enrollment.id), patch as any);
        }
        setToastMsg(lesson.type === 'half'
          ? `已拒绝 ${lesson.studentName} 的过半提成申请`
          : `已拒绝 ${lesson.studentName} 的结课申请`);
        return;
      }
      setToastMsg(`已拒绝 ${lesson.studentName} 的消课记录`);
    } catch (e: any) { setToastMsg('拒绝失败：' + e.message); }
  };

  // ---- 添加老师 ----
  const handleAddTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (blockPreviewWrite()) return;
    if (!teacherForm.name.trim()) return;
    try {
      const t: Teacher = { id: shortId(), name: teacherForm.name.trim(), storeId: teacherForm.storeId as any, role: 'teacher' };
      if (teacherForm.employmentType === 'parttime') {
        t.employmentType = 'parttime';
        t.fixedCommissionRate = 0.4;
      }
      await setDoc(doc(db, 'teachers', t.id), t);
      setToastMsg(`已添加老师：${t.name}`);
      setShowAddTeacher(false);
      setTeacherForm({ name: '', storeId: 'dongguan', employmentType: 'fulltime' });
    } catch (e: any) {
      setToastMsg('添加失败: ' + (e.message || '未知错误'));
    }
  };

  // ---- 添加学生 ----
  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (blockPreviewWrite()) return;
    const stu: Student = {
      id: shortId(), name: studentForm.name, phone: studentForm.phone,
      storeId: studentForm.storeId as any, teacherId: studentForm.teacherId,
      formalLessons: 0, giftedLessons: 0, totalFormal: 0,
      note: studentForm.note, createdAt: Date.now(),
    };
    const colRef = collection(db, `students_${stu.storeId}`);
    await setDoc(doc(colRef, stu.id), stu);
    setToastMsg(`已添加学生：${stu.name}`);
    setShowAddStudent(false);
    setStudentForm({ name: '', phone: '', teacherId: '', storeId: 'dongguan', note: '' });
  };

  // ---- 添加报名 ----
  const handleAddEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (blockPreviewWrite()) return;
    const price = Number(enrollmentForm.price);
    const teacher = teachers.find(t => t.id === enrollmentForm.teacherId);
    if (!teacher) { setToastMsg("请先选择老师"); return; }
    const formalLessons = Number(enrollmentForm.formalLessons);
    const giftedLessons = Number(enrollmentForm.giftedLessons);
    const isUnlimited = enrollmentForm.isUnlimited === 'true';

    // 计算该老师当前周期营业额
    const teacherEnrollments = enrollments.filter(en =>
      en.teacherId === enrollmentForm.teacherId &&
      en.enrollmentDate >= period.start && en.enrollmentDate <= period.end
    );
    const currentPeriodRevenue = teacherEnrollments.reduce((s, e) => s + e.price, 0) + price;
    const tier = resolveTeacherCommission(teacher, currentPeriodRevenue);

    const enrollment: Enrollment = {
      id: shortId(),
      studentId: enrollmentForm.studentId,
      studentName: enrollmentForm.studentName,
      course: enrollmentForm.course,
      courseType: isUnlimited ? 'unlimited' : 'fixed',
      price,
      teacherId: enrollmentForm.teacherId,
      storeId: teacher.storeId,
      enrollmentDate: formatDate(new Date()),
      commissionPeriod: period.period,
      commissionRate: tier.rate,
      formalLessons,
      giftedLessons,
      lessonsPerSession: formalLessons > 0 ? (price * tier.rate) / formalLessons : 0,
      isUnlimited,
      unlimitedHalfApproved: false,
      status: 'active',
      createdAt: Date.now(),
    };

    const colRef = collection(db, `enrollments_${enrollment.storeId}`);
    await setDoc(doc(colRef, enrollment.id), enrollment);
    setToastMsg(`${enrollment.studentName} 报名成功！锁定${commissionRateText(tier)}`);

    // 同时更新学生课时
    const stored = storeFilter === 'all' ? enrollmentForm.storeId : storeFilter;
    const stuCol = collection(db, `students_${enrollment.storeId}`);
    const existingStu = students.find(s => s.id === enrollmentForm.studentId);
    if (existingStu) {
      await updateDoc(doc(stuCol, enrollmentForm.studentId), {
        formalLessons: existingStu.formalLessons + formalLessons,
        giftedLessons: existingStu.giftedLessons + giftedLessons,
        totalFormal: existingStu.totalFormal + formalLessons,
      } as any);
    }

    // 检查是否需要升级该老师该周期的消课记录（补差价）
    const currentTier = resolveTeacherCommission(teacher, teacherEnrollments.reduce((s, e) => s + e.price, 0) + price);
    const prevTier = resolveTeacherCommission(teacher, teacherEnrollments.reduce((s, e) => s + e.price, 0));
    // 兼职固定比例不升级，也不把已有报名的 commissionRate 改写成营业额档位
    if (!currentTier.fixed && currentTier.tier > prevTier.tier) {
      // 仅升级同周期内的已审核正式课
      const samePeriodEnrollIds = enrollments
        .filter(en => en.commissionPeriod === period.period)
        .map(en => en.id);
      const periodLessons = lessons.filter(l =>
        samePeriodEnrollIds.includes(l.enrollmentId) &&
        l.teacherId === enrollmentForm.teacherId &&
        l.status === 'approved' && l.type === 'formal'
      );
      const { upgrades } = calcUpgradeForLessons(periodLessons, prevTier.rate, currentTier.rate, enrollments);
      // 更新每条消课记录的课时费
      for (const up of upgrades) {
        const lesson = lessons.find(l => l.id === up.lessonId);
        if (!lesson) continue;
        try {
          const lessonCol = collection(db, `lessons_${lesson.storeId}`);
          await updateDoc(doc(lessonCol, up.lessonId), { commissionAmount: up.newAmount, upgradedFrom: up.oldAmount, upgradedAt: Date.now() } as any);
        } catch {}
      }
      // 同步更新该周期内已有 enrollment 的 commissionRate（显示档位随周期动态提升）
      for (const en of teacherEnrollments) {
        try {
          const enCol = collection(db, `enrollments_${en.storeId}`);
          await updateDoc(doc(enCol, en.id), { commissionRate: currentTier.rate } as any);
        } catch {}
      }
      if (upgrades.length > 0) {
        console.log(`档位升级 ${prevTier.label}→${currentTier.label}，补差价${upgrades.length}条`);
      }
    }

    setShowAddEnrollment(false);
    setEnrollmentForm({ studentId: '', studentName: '', course: '', courseType: 'fixed', price: '', teacherId: '', storeId: 'dongguan', formalLessons: '', giftedLessons: '0', isUnlimited: 'false' });
  };

  // ---- 删除老师 ----
  const handleDeleteTeacher = async (teacherId: string) => {
    if (blockPreviewWrite()) return;
    try {
      await deleteDoc(doc(db, 'teachers', teacherId));
      setToastMsg('老师已删除');
      setDeleteConfirmTeacher(null);
    } catch (e: any) { setToastMsg('删除失败：' + e.message); }
  };

  // ---- 删除学生 ----
  const handleDeleteStudent = async (studentId: string) => {
    if (blockPreviewWrite()) return;
    const stu = students.find(s => s.id === studentId);
    if (!stu) return;
    try {
      const stuCol = collection(db, `students_${stu.storeId}`);
      await deleteDoc(doc(stuCol, studentId));
      // 同时删除该学生的所有报名记录
      const stuEnrollments = enrollments.filter(e => e.studentId === studentId);
      for (const e of stuEnrollments) {
        try {
          const enrollCol = collection(db, `enrollments_${stu.storeId}`);
          await deleteDoc(doc(enrollCol, e.id));
        } catch {}
      }
      setToastMsg(`已删除 ${stu.name} 及其 ${stuEnrollments.length} 条报名记录`);
      setDeleteConfirmStudent(null);
    } catch {}
  };

  // ---- 无限课时过半审核 ----
  const handleApproveHalf = async (enrollmentId: string) => {
    if (blockPreviewWrite()) return;
    const enrollment = enrollments.find(e => e.id === enrollmentId);
    if (!enrollment) { setToastMsg('未找到该报名记录'); return; }
    try {
      const colRef = collection(db, `enrollments_${enrollment.storeId}`);
      await updateDoc(doc(colRef, enrollmentId), { unlimitedHalfApproved: true } as any);
      setToastMsg(`已确认 ${enrollment.studentName} 的${enrollment.course}过半`);
    } catch (e: any) { setToastMsg('操作失败: ' + e.message); }
  };

  const handleAddDeduction = async (event: React.FormEvent) => {
    event.preventDefault();
    if (blockPreviewWrite()) return;
    if (savingDeduction) return;
    const teacher = teachers.find(t => t.id === deductionForm.teacherId);
    const amount = roundMoney(Number(deductionForm.amount));
    const note = deductionForm.note.trim();
    const chosenPeriod = deductionForm.period || period.period;
    if (!teacher || (storeFilter !== 'all' && teacher.storeId !== storeFilter)) {
      setToastMsg('请选择老师');
      return;
    }
    if (!/^\d{4}-\d{2}$/.test(chosenPeriod)) {
      setToastMsg('请选择考核周期');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setToastMsg('扣款金额需要大于 0');
      return;
    }
    if (!note) {
      setToastMsg('请填写备注');
      return;
    }
    const id = shortId();
    const record: PayrollAdjustment = {
      id,
      teacherId: teacher.id,
      teacherName: teacher.name,
      storeId: teacher.storeId,
      period: chosenPeriod,
      amount: roundMoney(-amount),
      note,
      createdAt: Date.now(),
    };
    setSavingDeduction(true);
    try {
      await setDoc(doc(collection(db, PAYROLL_ADJUSTMENTS_COLLECTION), id), record);
      setDeductionForm(form => ({ ...form, amount: '', note: '' }));
      const visibleNow = periodFilter === 'all' || chosenPeriod === period.period;
      setToastMsg(visibleNow
        ? `已记录${teacher.name} ${chosenPeriod} 扣款 ${formatMoney(amount)}`
        : `已记录${teacher.name} ${chosenPeriod} 扣款 ${formatMoney(amount)}。当前只显示本周期，可在数据看板查看`);
    } catch (err: any) {
      setToastMsg(`扣款保存失败：${err?.message || '请检查权限'}`);
    } finally {
      setSavingDeduction(false);
    }
  };

  const handleDeleteDeduction = async (item: PayrollAdjustment) => {
    if (blockPreviewWrite()) return;
    const guidance = linkedAdjustmentGuidance(item);
    if (guidance) {
      setToastMsg(guidance);
      return;
    }
    if (!window.confirm('删除这条扣款？课时提成、总提成和应发会加回这笔金额。')) return;
    try {
      await deleteDoc(doc(collection(db, PAYROLL_ADJUSTMENTS_COLLECTION), item.id));
      setToastMsg('已删除扣款，工资已加回');
    } catch (err: any) {
      setToastMsg(`删除失败：${err?.message || '请检查权限'}`);
    }
  };

  const revocationContext = { lessons, enrollments, students, teachers, adjustments };

  const openRevoke = (ids: string[]) => {
    setRevokeSeed(ids);
    setShowRevoke(true);
  };

  const commitRevocation = async (writes: RevocationWrites) => {
    const ops = writes.lessonUpdates.length
      + writes.studentUpdates.length
      + writes.enrollmentUpdates.length
      + writes.adjustmentsToCreate.length
      + writes.adjustmentIdsToDelete.length;
    if (ops === 0) return;
    if (ops > 450) {
      throw new Error('一次撤回的课时太多，请分成几次操作');
    }
    if (preview) {
      applyLocalRevocation(writes);
      return;
    }
    const batch = writeBatch(db);
    const asFirestore = (patch: Record<string, unknown>) => {
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(patch)) out[key] = value === null ? deleteField() : value;
      return out;
    };
    for (const item of writes.lessonUpdates) {
      batch.update(doc(db, `lessons_${item.storeId}`, item.id), asFirestore(item.patch));
    }
    for (const item of writes.studentUpdates) {
      batch.update(doc(db, `students_${item.storeId}`, item.id), asFirestore(item.patch));
    }
    for (const item of writes.enrollmentUpdates) {
      batch.update(doc(db, `enrollments_${item.storeId}`, item.id), asFirestore(item.patch));
    }
    for (const item of writes.adjustmentsToCreate) {
      batch.set(doc(db, PAYROLL_ADJUSTMENTS_COLLECTION, item.id), item);
    }
    for (const id of writes.adjustmentIdsToDelete) {
      batch.delete(doc(db, PAYROLL_ADJUSTMENTS_COLLECTION, id));
    }
    await batch.commit();
    applyLocalRevocation(writes);
  };

  const handleConfirmRevocation = async (plan: RevocationPlan) => {
    if (!plan.ready) {
      const message = plan.summaryError || '请先勾选可以撤回的课时';
      setToastMsg(message);
      throw new Error(message);
    }
    try {
      await commitRevocation(plan);
    } catch (err: any) {
      const message = `撤回失败：${err?.message || '请检查权限'}`;
      setToastMsg(message);
      throw new Error(message);
    }
    const deducted = plan.totalDeduction > 0 ? `，本周期扣款 ${formatMoney(plan.totalDeduction)}` : '';
    const auto = plan.currentAutoAmount > 0 ? `，当前课时提成自动减少 ${formatMoney(plan.currentAutoAmount)}` : '';
    setToastMsg(`已撤回 ${plan.lines.length} 节，退回课时${deducted}${auto}`);
    setShowRevoke(false);
  };

  const handleUndoRevocation = async (revocationId: string) => {
    const plan = planUndoRevocation(revocationContext, { revocationId });
    if (!plan.ready) {
      setToastMsg(plan.error);
      return;
    }
    if (!window.confirm(`撤销这次撤回？将恢复 ${plan.lessonCount} 节为已通过，学生课时相应减回，并删除关联扣款。`)) return;
    try {
      await commitRevocation(plan);
      setToastMsg(`已撤销撤回，恢复 ${plan.lessonCount} 节`);
    } catch (err: any) {
      setToastMsg(`撤销失败：${err?.message || '请检查权限'}`);
    }
  };

  // ---- 统计数据 ----
  const storeCounts = STORES.map(s => {
    const storeStudents = students.filter(st => st.storeId === s.id);
    const storeEnroll = enrollments.filter(e => e.storeId === s.id);
    const storeEnrollInPeriod = periodFilter === 'current'
      ? storeEnroll.filter(e => e.enrollmentDate >= period.start && e.enrollmentDate <= period.end)
      : storeEnroll;
    const storeRevenue = storeEnrollInPeriod.reduce((sum, e) => sum + e.price, 0);
    const pendingLessons = lessons.filter(l => l.storeId === s.id && l.status === 'pending').length;
    const pendingHalf = lessons.filter(l => l.storeId === s.id && l.type === 'half' && l.status === 'pending').length;
    const pendingClose = lessons.filter(l => l.storeId === s.id && l.type === 'close' && l.status === 'pending').length;
    const pendingLeave = leaves.filter(l => l.storeId === s.id && l.kind === 'extra' && l.status === 'pending').length;
    return { ...s, students: storeStudents.length, enrollments: storeEnroll.length, revenue: storeRevenue, pendingLessons, pendingHalf, pendingClose, pendingLeave };
  });

  // 工资计算
  const countedHalfIds = countedStageLessonIds(lessons, 'half');
  const countedCloseIds = countedStageLessonIds(lessons, 'close');
  const salaryData = teachers.map(t => {
    const tEnrollments = enrollments.filter(e => e.teacherId === t.id);
    const tLessons = lessons.filter(l => l.teacherId === t.id && l.status === 'approved' && (periodFilter === 'all' || (l.date >= period.start && l.date <= period.end)));
    const store = getStore(t.storeId);
    const periodEnroll = tEnrollments.filter(e => e.enrollmentDate >= period.start && e.enrollmentDate <= period.end);
    const periodRev = periodEnroll.reduce((s, e) => s + e.price, 0);
    const tier = resolveTeacherCommission(t, periodRev);
    const grossLessonCommissions = tLessons.filter(l => l.type === 'formal').reduce((s, l) => {
      // 实时重新计算：基于 enrollment 所属周期的营收确定档位；兼职用固定比例
      const enroll = tEnrollments.find(e => e.id === l.enrollmentId);
      if (!enroll || enroll.formalLessons <= 0) return s;
      const ePeriodTotal = tEnrollments
        .filter(e => e.commissionPeriod === enroll.commissionPeriod)
        .reduce((sum, e) => sum + e.price, 0);
      const eTier = resolveTeacherCommission(t, ePeriodTotal);
      return s + calcLessonFee(enroll.price, eTier.rate, enroll.formalLessons);
    }, 0);
    const deductions = selectPayrollAdjustments(adjustments, {
      teacherId: t.id,
      storeId: t.storeId,
      ...(periodFilter === 'current' ? { period: period.period } : {}),
    });
    // 扣款只加进课时提成这一次。总提成和应发用这个结果，不再另减。
    const lessonCommissions = lessonCommissionWithAdjustment(grossLessonCommissions, deductions);
    const stagePay = (type: 'half' | 'close') => tLessons.filter(l => l.type === type && (type === 'half' ? countedHalfIds : countedCloseIds).has(l.id)).reduce((s, l) => {
      if (tier.fixed) {
        const enroll = tEnrollments.find(e => e.id === l.enrollmentId);
        if (enroll) return s + calcUnlimitedHalfCommission(enroll.price, tier.rate);
      }
      return s + (l.commissionAmount || 0);
    }, 0);
    const halfCommissions = stagePay('half');
    const closeCommissions = stagePay('close');
    const totalCommission = lessonCommissions + halfCommissions + closeCommissions;
    const { baseSalary, socialInsurance } = teacherBasePay(t, store);
    const totalPayable = baseSalary + totalCommission - socialInsurance;
    return { ...t, lessonCommissions, halfCommissions, closeCommissions, totalCommission, baseSalary, socialInsurance, totalPayable, periodRevenue: periodRev, tier: commissionRateText(tier), tierFixed: tier.fixed, storeName: store.name, deductions };
  });
  const visibleSalary = salaryData.filter(t => storeFilter === 'all' || t.storeId === storeFilter);

  const navItems: { key: Tab; label: string; icon: any }[] = [
    { key: 'overview', label: '总览', icon: ShieldCheck },
    { key: 'board', label: '数据看板', icon: BarChart3 },
    { key: 'teachers', label: '老师管理', icon: Users },
    { key: 'students', label: '学生档案', icon: BookOpen },
    { key: 'schedule', label: '排课总览', icon: Calendar },
    { key: 'leave', label: '休假审批', icon: Umbrella },
    { key: 'finance', label: '财务审核', icon: DollarSign },
    { key: 'salary', label: '薪资结算', icon: DollarSign },
  ];

  const allPending = lessons.filter(l => l.status === 'pending');
  const pendingHalfCount = lessons.filter(l => l.type === 'half' && l.status === 'pending' && (storeFilter === 'all' || l.storeId === storeFilter)).length;
  const pendingLeaveCount = leaves.filter(l => l.kind === 'extra' && l.status === 'pending' && storeMatchesFilter(l.storeId, storeFilter)).length;

  const filteredStudents = students.filter(s => (storeFilter === 'all' || s.storeId === storeFilter) && s.name.includes(searchTerm) && studentMatchesCategory(enrollments, s.id, archiveCategory));
  const studentPage = usePagedList(filteredStudents, `${storeFilter}|${searchTerm}|${archiveCategory}`);
  const visibleLessons = lessons.filter(l => {
    const matchStore = storeFilter === 'all' || l.storeId === storeFilter;
    const matchStatus = lessonMatchesStatusFilter(l, lessonFilter);
    const en = enrollments.find(e => e.id === l.enrollmentId);
    const isUnlimitedCourse = en ? en.isUnlimited === true : (l.course?.includes('钢琴') || false);
    const matchCourse = courseFilter === 'all' || (courseFilter === 'unlimited' ? isUnlimitedCourse : !isUnlimitedCourse);
    const matchPeriod = lessonInCurrentView(l, periodBounds.start, periodBounds.end, showLessonHistory || periodFilter === 'all');
    return matchStore && matchStatus && matchCourse && matchPeriod;
  }).sort((a, b) => b.createdAt - a.createdAt);
  const lessonPage = usePagedList(visibleLessons, `${storeFilter}|${lessonFilter}|${courseFilter}|${showLessonHistory}|${periodFilter}`);
  const visibleSchedules = schedules
    .filter(s => (storeFilter === 'all' || s.storeId === storeFilter) && scheduleInCurrentView(s, periodBounds.start, periodBounds.end, showScheduleHistory))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.startTime.localeCompare(b.startTime));
  const loadedStoreIds = new Set(preview ? [preview.storeId, storeFilter === 'all' ? preview.storeId : storeFilter] : live.loadedStores);

  if (!preview && live.bootstrapping) {
    return <DashboardSkeleton title="正在加载店长看板" hint="无缓存时先显示页面轮廓，避免空白等待" />;
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4">
          <div className="flex items-center justify-between h-14">
            <div className="flex items-center gap-2">
              <ShieldCheck size={20} className="text-indigo-600" />
              <span className="font-bold text-sm">店长管理端</span>
              <span className="text-xs text-slate-400 bg-slate-100 px-2 py-0.5 rounded">{period.label}</span>
              {tab !== 'board' && (
                <button
                  onClick={() => setPeriodFilter(periodFilter === 'current' ? 'all' : 'current')}
                  className={`text-xs px-2 py-0.5 rounded font-medium ${periodFilter === 'current' ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-200 text-slate-600'}`}
                >
                  {periodFilter === 'current' ? '当前周期' : '全部数据'}
                </button>
              )}
            </div>
            <div className="flex items-center gap-3">
              {/* 门店筛选 */}
              <select className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 outline-none"
                value={storeFilter} onChange={e => setStoreFilter(e.target.value)}>
                <option value="all">全部门店</option>
                {STORES.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <button onClick={logout} className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600">
                <LogOut size={14} /> 退出
              </button>
            </div>
          </div>
          {/* Tabs */}
          <div className="flex gap-1 -mb-px overflow-x-auto">
            {navItems.map(n => (
              <button key={n.key} onClick={() => setTab(n.key)}
                className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap
                  ${tab === n.key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
                <n.icon size={14} />
                {n.label}
                {n.key === 'finance' && (allPending.length > 0 || pendingHalfCount > 0) && (
                  <span className="bg-red-500 text-white text-[10px] px-1.5 rounded-full">{allPending.length + pendingHalfCount}</span>
                )}
                {n.key === 'leave' && pendingLeaveCount > 0 && (
                  <span className="bg-amber-500 text-white text-[10px] px-1.5 rounded-full">{pendingLeaveCount}</span>
                )}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-4">

        {/* Toast - 用 inline style 确保显示 */}
        {toastMsg && (
          <div style={{
            position: 'fixed', top: '12px', left: '50%', transform: 'translateX(-50%)',
            zIndex: 9999, background: '#16a34a', color: '#fff', padding: '10px 20px',
            borderRadius: '12px', fontSize: '14px', fontWeight: 500, boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
          }}>
            ✅ {toastMsg}
          </div>
        )}
        {!preview && live.refreshing && (
          <div className="mb-3 rounded-xl border border-indigo-100 bg-indigo-50 px-3 py-2 text-xs text-indigo-700" data-testid="cache-refresh-banner">
            已显示上次缓存的数据，正在后台刷新最新记录…
          </div>
        )}
        {/* ========== 总览 ========== */}
        {tab === 'overview' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {storeCounts.map(s => (
                !loadedStoreIds.has(s.id) ? (
                  <div key={s.id} className={`bg-white rounded-2xl p-5 border shadow-sm ${s.id === 'dongguan' ? 'border-indigo-200' : 'border-emerald-200'}`} data-testid={`store-unloaded-${s.id}`}>
                    <h3 className="font-bold text-sm flex items-center gap-1 mb-2"><Building2 size={14} /> {s.name}</h3>
                    <p className="text-xs text-slate-500 mb-3">该门店数据尚未加载。进入该门店后才读取，避免两个店一起搬。</p>
                    <button type="button" onClick={() => setStoreFilter(s.id)} className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-medium">
                      加载{s.shortName}店
                    </button>
                  </div>
                ) : (
                <div key={s.id} className={`bg-white rounded-2xl p-5 border shadow-sm ${s.id === 'dongguan' ? 'border-indigo-200' : 'border-emerald-200'}`}>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="font-bold text-sm flex items-center gap-1"><Building2 size={14} /> {s.name}</h3>
                    <span className={`text-xs font-medium px-2 py-0.5 rounded ${s.id === 'dongguan' ? 'bg-indigo-50 text-indigo-600' : 'bg-emerald-50 text-emerald-600'}`}>
                      {s.baseSalary > 0 ? `底薪${formatMoney(s.baseSalary)}` : '无底薪'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div><div className="text-lg font-bold text-slate-800">{s.students}</div><div className="text-xs text-slate-400">学生</div></div>
                    <div><div className="text-lg font-bold text-slate-800">{s.enrollments}</div><div className="text-xs text-slate-400">报名</div></div>
                    <div><div className="text-lg font-bold text-indigo-600">{formatMoney(s.revenue)}</div><div className="text-xs text-slate-400">总营收</div></div>
                  </div>
                  {s.pendingLessons > 0 && (
                    <div className="mt-3 bg-amber-50 rounded-xl p-2 flex items-center justify-between">
                      <span className="text-xs text-amber-700">待审核消课 <strong>{s.pendingLessons}</strong> 条</span>
                      <button onClick={() => setTab('finance')} className="text-xs text-amber-700 underline">去审核</button>
                    </div>
                  )}
                  {s.pendingHalf > 0 && (
                    <div className="mt-3 bg-rose-50 rounded-xl p-2 flex items-center justify-between">
                      <span className="text-xs text-rose-700">待审核过半申请 <strong>{s.pendingHalf}</strong> 条</span>
                      <button onClick={() => setTab('finance')} className="text-xs text-rose-700 underline">去审核</button>
                    </div>
                  )}
                  {s.pendingClose > 0 && (
                    <div className="mt-3 bg-rose-50 rounded-xl p-2 flex items-center justify-between">
                      <span className="text-xs text-rose-700">待审核结课申请 <strong>{s.pendingClose}</strong> 条</span>
                      <button onClick={() => setTab('finance')} className="text-xs text-rose-700 underline">去审核</button>
                    </div>
                  )}
                  {s.pendingLeave > 0 && (
                    <div className="mt-3 bg-emerald-50 rounded-xl p-2 flex items-center justify-between">
                      <span className="text-xs text-emerald-700">待审批休假 <strong>{s.pendingLeave}</strong> 条</span>
                      <button onClick={() => setTab('leave')} className="text-xs text-emerald-700 underline">去审批</button>
                    </div>
                  )}
                </div>
                )
              ))}
            </div>

            {/* 快捷操作 */}
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
              <h3 className="text-sm font-bold mb-3">快捷操作</h3>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => setShowAddTeacher(true)} className="px-4 py-2 bg-indigo-50 text-indigo-700 rounded-xl text-xs font-medium hover:bg-indigo-100">
                  <Plus size={14} className="inline mr-1" />添加老师
                </button>
                <button onClick={() => setShowAddStudent(true)} className="px-4 py-2 bg-emerald-50 text-emerald-700 rounded-xl text-xs font-medium hover:bg-emerald-100">
                  <Plus size={14} className="inline mr-1" />添加学生
                </button>
                <button onClick={() => setShowAddEnrollment(true)} className="px-4 py-2 bg-purple-50 text-purple-700 rounded-xl text-xs font-medium hover:bg-purple-100">
                  <Plus size={14} className="inline mr-1" />新建报名
                </button>
              </div>
            </div>

            {/* 危险操作 */}
            {storeFilter !== 'all' && (
              <div className="bg-red-50 rounded-2xl p-4 border border-red-100">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-bold text-red-700">⚠️ 危险操作区</h4>
                    <p className="text-xs text-red-500 mt-0.5">清空当前门店下所有报名记录（营收归零）</p>
                  </div>
                  <button onClick={() => {
                    const s = STORES.find(x => x.id === storeFilter);
                    if (blockPreviewWrite()) return;
                    if (!s || !confirm(`确定清空 ${s.name} 的所有报名数据？此操作不可撤销！`)) return;
                    const toDelete = enrollments.filter(e => e.storeId === s.id);
                    (async () => {
                      for (const e of toDelete) {
                        try {
                          const colRef = collection(db, `enrollments_${s.id}`);
                          await deleteDoc(doc(colRef, e.id));
                        } catch {}
                      }
                      setToastMsg(`已清空 ${s.name} 的 ${toDelete.length} 条报名记录`);
                    })();
                  }} className="px-4 py-2 bg-red-600 text-white rounded-xl text-xs font-medium hover:bg-red-700">
                    清空报名
                  </button>
                </div>
              </div>
            )}

            {/* 提成规则说明 */}
            <div className="bg-blue-50 rounded-2xl p-4 border border-blue-100">
              <h4 className="text-xs font-bold text-blue-700 mb-2">📋 当前提成规则（广州车陂店）</h4>
              <div className="text-xs text-blue-600 space-y-0.5">
                <p>• 月营业额 0 ~ 40,000 → 20% 提成</p>
                <p>• 月营业额 40,000 ~ 50,000 → 30% 提成</p>
                <p>• 月营业额 50,000+ → 40% 提成</p>
                <p className="mt-1">• 考核周期：每月15号 ~ 次月15号</p>
                <p>• 东莞总店：无底薪、无社保</p>
                <p>• 兼职老师：固定提成（如 40%），不随营业额分档；底薪和社保都是 0，不跟门店底薪</p>
                <p>• 🔄 全职提成在周期内动态浮动，突破阈值自动补差价（之前消过的课也自动升级）</p>
                <p>• 🔒 结算日（15号）后比例锁死，之后消课不再变化</p>
              </div>
            </div>
          </div>
        )}

        {/* ========== 老师管理 ========== */}
        {tab === 'teachers' && (
          <div>
            <div className="flex justify-between items-center mb-4">
              <h2 className="font-bold text-sm">老师列表</h2>
              <button onClick={() => setShowAddTeacher(true)}
                className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-medium">
                <Plus size={14} /> 添加老师
              </button>
            </div>
            <div className="space-y-2">
              {teachers.filter(t => storeFilter === 'all' || t.storeId === storeFilter).map(t => (
                <div key={t.id} className="bg-white rounded-xl p-4 border border-slate-200 flex items-center justify-between">
                  <div>
                    <span className="font-medium text-sm">{t.name}</span>
                    <span className={`ml-2 text-xs px-2 py-0.5 rounded ${t.storeId === 'dongguan' ? 'bg-indigo-50 text-indigo-600' : 'bg-emerald-50 text-emerald-600'}`}>
                      {getStore(t.storeId).name}
                    </span>
                    {t.employmentType === 'parttime' && (
                      <span className="ml-2 text-xs px-2 py-0.5 rounded bg-amber-50 text-amber-700">
                        兼职 · {Math.round(Number(t.fixedCommissionRate || 0) * 100)}%
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-xs text-slate-400">
                      {students.filter(s => s.teacherId === t.id).length} 个学生
                    </div>
                    <button onClick={() => setDeleteConfirmTeacher(t.id)}
                      className="text-xs bg-red-50 text-red-500 px-2 py-1 rounded hover:bg-red-100">
                      <Trash2 size={10} className="inline mr-0.5" />删除
                    </button>
                  </div>
                </div>
              ))}
              {teachers.length === 0 && <p className="text-center text-sm text-slate-400 py-8">暂无老师，请添加</p>}
            </div>
          </div>
        )}

        {/* ========== 学生档案 ========== */}
        {tab === 'students' && (
          <div>
            <div className="flex justify-between items-center mb-3 gap-2">
              <div className="flex items-center gap-2">
                <h2 className="font-bold text-sm">学生档案</h2>
                <div className="relative">
                  <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input className="pl-7 pr-2 py-1.5 bg-slate-50 border rounded-lg text-xs outline-none w-40"
                    placeholder="搜索学生..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
                </div>
              </div>
              <button onClick={() => setShowAddStudent(true)}
                className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-medium">
                <Plus size={14} /> 添加学生
              </button>
            </div>
            <div className="mb-3">
              <StudentCategoryFilter value={archiveCategory} onChange={setArchiveCategory} />
            </div>
            {!preview && !live.historyLessonsReady ? <ListSkeleton rows={5} /> : (
            <div className="space-y-2">
              {studentPage.shown.map(stu => (
                <div key={stu.id} onClick={() => setSelectedStudent(stu.id)} className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm cursor-pointer hover:border-indigo-300 transition-colors">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm">{stu.name}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded ${stu.storeId === 'dongguan' ? 'bg-indigo-50 text-indigo-600' : 'bg-emerald-50 text-emerald-600'}`}>
                          {getStore(stu.storeId).shortName}
                        </span>
                        <span className="text-xs text-slate-400">{teachers.find(t => t.id === stu.teacherId)?.name}老师</span>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        <ArchiveGap stored={stu.formalLessons} computed={studentComputedRemaining(enrollments, lessons, stu.id)} />
                        <span> · 赠送档案 {stu.giftedLessons} 节</span>
                        {stu.phone && <span> · 📞 {stu.phone}</span>}
                      </div>
                      <div className="mt-2 space-y-1">
                        {(() => {
                          const enrolled = sortedEnrollments(enrollments.filter(e => e.studentId === stu.id));
                          if (enrolled.length === 0) return <span className="text-[10px] bg-slate-100 text-slate-400 px-1.5 py-0.5 rounded">未报名</span>;
                          return enrolled.map(e => {
                            const teacher = teachers.find(t => t.id === e.teacherId);
                            const usage = packageUsage(e, lessons);
                            const quote = lockedQuote(e, enrollments, teacher);
                            const phase = e.isUnlimited ? unlimitedPhase(e, lessons) : null;
                            const summary = e.isUnlimited
                              ? `${e.course} · 无限课时 · 锁定 ${lockedRateText(e, enrollments, teacher)}`
                              : formalPackageSummary({
                                enrollmentDate: e.enrollmentDate,
                                course: e.course,
                                rateText: lockedRateText(e, enrollments, teacher),
                                remaining: usage.formalRemaining,
                                pack: usage.formalPack,
                                feeText: formatMoney(nextFormalFee(Number(e.price) || 0, quote.rate, Number(e.formalLessons) || 0)),
                              });
                            return (
                              <div key={e.id} className="text-[11px] text-slate-600">
                                {summary}
                                {(phase === 'half-done' || phase === 'close-pending') && <span className="ml-1 text-emerald-700">课时过半</span>}
                                {(phase === 'closed' || (!e.isUnlimited && e.status === 'completed')) && <span className="ml-1">已结课</span>}
                              </div>
                            );
                          });
                        })()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button onClick={() => setShowAddEnrollment(true)}
                        className="text-xs bg-purple-50 text-purple-600 px-2 py-1 rounded hover:bg-purple-100">报名</button>
                      <button onClick={() => setDeleteConfirmStudent(stu.id)}
                        className="text-xs bg-red-50 text-red-500 px-2 py-1 rounded hover:bg-red-100">
                        <Trash2 size={10} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              <LoadMoreBar shown={studentPage.shown.length} total={studentPage.total} onMore={studentPage.loadMore} noun="名学生" />
            </div>
            )}
          </div>
        )}

        {/* ========== 排课总览 ========== */}
        {tab === 'schedule' && (
          <div>
            <h2 className="font-bold text-sm mb-4">排课总览</h2>
            <HistoryScopeBar
              showHistory={showScheduleHistory}
              onToggle={() => setShowScheduleHistory(value => !value)}
              historyLabel="查看历史排课"
              currentLabel="只看当期排课"
              hint={showScheduleHistory ? '已加载更早周期的排课' : '默认只拉当前考核周期的排课'}
              loading={!preview && showScheduleHistory && !live.historySchedulesReady}
            />
            {visibleSchedules.length === 0 && <p className="text-xs text-slate-400 py-8 text-center">暂无排课数据</p>}
            <div className="space-y-2">
              {visibleSchedules.slice(0, 20).map(s => (
                <div key={s.id} className={`bg-white rounded-xl p-3 border shadow-sm ${s.checkedIn ? 'border-green-200' : 'border-slate-200'}`}>
                  <div className="flex items-center justify-between">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">{s.startTime}-{s.endTime}</span>
                        <span className="font-medium text-sm">{s.studentName}</span>
                        <span className="text-xs text-slate-400">{s.course}</span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-slate-500">
                        <span>👤 {(teachers.find(t => t.id === s.teacherId)?.name) || '未知老师'}</span>
                        <span>📅 {s.date || '未设置日期'}</span>
                        <span>🏫 {s.room || '未指定教室'}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded ${s.storeId === 'dongguan' ? 'bg-indigo-50 text-indigo-600' : 'bg-emerald-50 text-emerald-600'}`}>
                          {getStore(s.storeId).shortName}
                        </span>
                      </div>
                    </div>
                    {s.checkedIn ? <CheckCircle size={14} className="text-green-500 shrink-0" /> : <span className="text-xs text-amber-500 shrink-0">未签到</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'leave' ? (
          <ManagerLeavePanel
            teachers={teachers}
            leaves={leaves}
            storeFilter={storeFilter}
            onNotify={setToastMsg}
          />
        ) : null}

        {/* ========== 财务审核 ========== */}
        {tab === 'finance' && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-4">
              <h2 className="font-bold text-sm">
                消课审核
                {allPending.length > 0 && <span className="ml-2 text-xs bg-red-100 text-red-600 px-2 py-0.5 rounded">{allPending.length} 条待审核</span>}
              </h2>
              <button
                type="button"
                onClick={() => openRevoke([])}
                className="px-3 py-1.5 bg-rose-50 text-rose-700 border border-rose-100 rounded-lg text-xs font-medium"
              >
                撤回课时
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <select className="px-2 py-1 bg-slate-50 border rounded-lg text-xs outline-none" value={courseFilter} onChange={e => setCourseFilter(e.target.value)}>
                <option value="all">全部课程</option>
                <option value="unlimited">♾️ 无限课时（钢琴）</option>
                <option value="regular">🎤 普通课程（声乐等）</option>
              </select>
              <select className="px-2 py-1 bg-slate-50 border rounded-lg text-xs outline-none" value={lessonFilter} onChange={e => setLessonFilter(e.target.value)}>
                <option value="all">全部状态</option>
                <option value="pending">待审核</option>
                <option value="approved">已通过</option>
                <option value="revoked">已撤回</option>
                <option value="rejected">已拒绝</option>
              </select>
              <span className="text-xs text-slate-400">{visibleLessons.length} 条</span>
            </div>
            <HistoryScopeBar
              showHistory={showLessonHistory || periodFilter === 'all'}
              onToggle={() => setShowLessonHistory(value => !value)}
              loading={!preview && (showLessonHistory || periodFilter === 'all') && !live.historyLessonsReady}
            />
            <div className="space-y-2">
              {lessons.some(l => (storeFilter === 'all' || l.storeId === storeFilter) && isRevokedLesson(l)) && (
                <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 leading-5">
                  已撤回的课在列表里单独标出。点该条上的「恢复课时」，就会撤销撤回，学生剩余课时随即减回。筛选里选「已撤回」可以只看这些记录。
                </div>
              )}
              {preview && (
                <div data-testid="preview-banner" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 leading-5">
                  本地预览，不会写入云端。按已通过消课，{preview.studentName} 剩余正式课时 {studentComputedRemaining(enrollments, lessons, preview.studentId)} 节（撤回前是 {preview.beforeRemaining} 节）。
                </div>
              )}
              {lessonPage.shown.map(l => {
                // 实时重算课时费（不依赖 Firestore 存储的旧数据）
                const lessonTeacher = teachers.find(t => t.id === l.teacherId);
                const en = enrollments.find(e => e.id === l.enrollmentId);
                const correctAmount = (() => {
                  if (l.type === 'half' || l.type === 'close') {
                    const quote = resolveTeacherCommission(lessonTeacher, 0);
                    if (quote.fixed && en) return calcUnlimitedHalfCommission(en.price, quote.rate);
                    return l.commissionAmount || 0;
                  }
                  if (l.type !== 'formal') return 0;
                  if (!en || en.formalLessons <= 0) return 0;
                  const eTotal = enrollments
                    .filter(e => e.commissionPeriod === en.commissionPeriod && e.teacherId === l.teacherId)
                    .reduce((s, e) => s + e.price, 0);
                  return calcLessonFee(en.price, resolveTeacherCommission(lessonTeacher, eTotal).rate, en.formalLessons);
                })();
                const shownCommission = correctAmount > 0 ? correctAmount : (l.commissionAmount || 0);
                const revoked = isRevokedLesson(l);
                return (
                <div key={l.id} data-testid={revoked ? 'manager-revoked-lesson' : undefined} className={`rounded-xl p-3 border flex items-start justify-between gap-2 ${l.status === 'pending' ? 'bg-white border-amber-300' : revoked ? 'bg-rose-50/70 border-rose-300' : 'bg-white border-slate-200'}`}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm">{l.studentName}</span>
                      <span className="text-xs text-slate-400">{l.course}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded ${lessonKindClass(l.type)}`}>
                        {lessonKindLabel(l.type)}
                      </span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded ${l.storeId === 'dongguan' ? 'bg-indigo-50 text-indigo-600' : 'bg-emerald-50 text-emerald-600'}`}>
                        {getStore(l.storeId).shortName}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {lessonTeacher?.name}老师 · {l.date}
                      {revoked ? ' · 已退回，不计入提成' : shownCommission > 0 ? ` · 提成${formatMoney(shownCommission)}` : ''}
                    </div>
                    {revoked && (
                      <div className="text-xs text-rose-700 mt-1 leading-5" data-testid="revoked-remaining">
                        已退回 1 节{l.type === 'gifted' ? '赠送课' : '正式课'} · {l.studentName}剩余正式课时 {studentComputedRemaining(enrollments, lessons, l.studentId)} 节
                      </div>
                    )}
                    <LessonPackageNote
                      lesson={l}
                      enrollment={en}
                      enrollments={enrollments}
                      lessons={lessons}
                      teacher={lessonTeacher}
                      formulaFee={revoked ? 0 : correctAmount}
                    />
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {l.status === 'pending' && (
                      <>
                        <button onClick={() => handleApproveLesson(l.id)}
                          className="p-1.5 bg-green-50 text-green-600 rounded-lg hover:bg-green-100"><CheckCircle size={16} /></button>
                        <button onClick={() => handleRejectLesson(l.id)}
                          className="p-1.5 bg-red-50 text-red-600 rounded-lg hover:bg-red-100"><XCircle size={16} /></button>
                      </>
                    )}
                    {l.status === 'approved' && !revocationBlockReason(l, revocationContext) && (
                      <button type="button" onClick={() => openRevoke([l.id])} className="text-[10px] bg-rose-50 text-rose-600 px-2 py-0.5 rounded">撤回</button>
                    )}
                    {l.status === 'approved' && revocationBlockReason(l, revocationContext) && (
                      <span className="text-[10px] text-slate-400">不支持单节撤回</span>
                    )}
                    <LessonStatusBadge lesson={l} />
                    {revoked && l.revocationId && (
                      <RestoreLessonButton onClick={() => { void handleUndoRevocation(l.revocationId!); }} />
                    )}
                  </div>
                </div>
              )})}
              <LoadMoreBar shown={lessonPage.shown.length} total={lessonPage.total} onMore={lessonPage.loadMore} noun="条消课" />
            </div>
          </div>
        )}

        {/* ========== 数据看板（只读） ========== */}
        {tab === 'board' && (!preview && !live.historyLessonsReady ? <ListSkeleton rows={6} /> : (
          <DataBoard
            teachers={teachers}
            enrollments={enrollments}
            lessons={lessons}
            adjustments={adjustments}
            storeFilter={storeFilter}
            onStoreFilter={setStoreFilter}
          />
        ))}

        {/* ========== 薪资结算 ========== */}
        {tab === 'salary' && (!preview && !live.historyLessonsReady ? <ListSkeleton rows={6} /> : (
          <div>
            {preview && (
              <div data-testid="preview-banner" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 leading-5">
                本地预览，不会写入云端。按已通过消课，{preview.studentName} 剩余正式课时 {studentComputedRemaining(enrollments, lessons, preview.studentId)} 节（撤回前是 {preview.beforeRemaining} 节）。往期已发放的撤回会记在下面的扣款里，点「恢复课时」即可撤销。
              </div>
            )}
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-bold text-sm">薪资结算</h2>
                <p className="text-xs text-slate-400 mt-0.5">考核周期：{period.label}</p>
                <button
                  onClick={() => setPeriodFilter(periodFilter === 'current' ? 'all' : 'current')}
                  className={`text-xs px-2 py-0.5 rounded font-medium ml-auto ${periodFilter === 'current' ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-200 text-slate-600'}`}
                >
                  {periodFilter === 'current' ? '仅当前周期' : '全部数据'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openRevoke([])}
                  className="px-3 py-1.5 bg-rose-50 text-rose-700 border border-rose-100 rounded-lg text-xs font-medium"
                >
                  撤回课时
                </button>
                <button type="button" className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-medium">
                  <Download size={14} /> 导出报表
                </button>
              </div>
            </div>

            <form onSubmit={handleAddDeduction} className="bg-white rounded-xl border border-slate-200 p-4 mb-4 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-800">添加扣款</h3>
                <p className="text-[11px] text-slate-400 mt-0.5">从所选周期的课时提成中扣除，总提成和应发一起减少。删除记录后金额加回，不改消课。已通过的课时请用「撤回课时」，会退回学生课时并按锁定比例自动扣款；这里仍可手工填写金额。</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <label className="text-xs text-slate-500">
                  <span className="block mb-1">老师</span>
                  <select
                    className="w-full px-2 py-1.5 bg-slate-50 border rounded-lg text-sm"
                    value={deductionForm.teacherId}
                    onChange={event => setDeductionForm(form => ({ ...form, teacherId: event.target.value }))}
                  >
                    <option value="">选择老师</option>
                    {teachers
                      .filter(t => storeFilter === 'all' || t.storeId === storeFilter)
                      .map(t => <option key={t.id} value={t.id}>{t.name} · {getStore(t.storeId).shortName}</option>)}
                  </select>
                </label>
                <label className="text-xs text-slate-500">
                  <span className="block mb-1">周期</span>
                  <select
                    className="w-full px-2 py-1.5 bg-slate-50 border rounded-lg text-sm"
                    value={deductionForm.period || period.period}
                    onChange={event => setDeductionForm(form => ({ ...form, period: event.target.value }))}
                  >
                    {listPeriodOptions(enrollments, lessons, adjustments).map(item => (
                      <option key={item} value={item}>{item}（{periodLabel(item)}）</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-500">
                  <span className="block mb-1">扣款金额</span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    placeholder="79.00"
                    className="w-full px-2 py-1.5 bg-slate-50 border rounded-lg text-sm"
                    value={deductionForm.amount}
                    onChange={event => setDeductionForm(form => ({ ...form, amount: event.target.value }))}
                  />
                </label>
              </div>
              <label className="block text-xs text-slate-500">
                <span className="block mb-1">备注</span>
                <input
                  type="text"
                  placeholder="说明这笔扣款的原因"
                  className="w-full px-2 py-1.5 bg-slate-50 border rounded-lg text-sm"
                  value={deductionForm.note}
                  onChange={event => setDeductionForm(form => ({ ...form, note: event.target.value }))}
                />
              </label>
              <button
                type="submit"
                disabled={savingDeduction}
                className="px-3 py-1.5 bg-rose-600 text-white rounded-lg text-xs font-medium disabled:opacity-50"
              >
                {savingDeduction ? '保存中…' : '保存扣款'}
              </button>
            </form>

            {/* 汇总卡片 */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <div className="bg-white rounded-xl p-3 border border-slate-200">
                <div className="text-xs text-slate-500">老师人数</div>
                <div className="text-lg font-bold text-slate-800">{visibleSalary.length}</div>
              </div>
              <div className="bg-white rounded-xl p-3 border border-slate-200">
                <div className="text-xs text-slate-500">总底薪</div>
                <div className="text-lg font-bold text-slate-800">{formatMoney(visibleSalary.reduce((s, t) => s + t.baseSalary, 0))}</div>
              </div>
              <div className="bg-white rounded-xl p-3 border border-slate-200">
                <div className="text-xs text-slate-500">总提成</div>
                <div className="text-lg font-bold text-indigo-600">{formatMoney(visibleSalary.reduce((s, t) => s + t.totalCommission, 0))}</div>
              </div>
              <div className="bg-rose-50 rounded-xl p-3 border border-rose-100">
                <div className="text-xs text-rose-600">应发总额</div>
                <div className="text-lg font-bold text-rose-700">{formatMoney(visibleSalary.reduce((s, t) => s + t.totalPayable, 0))}</div>
              </div>
            </div>

            {/* 老师工资明细 */}
            <div className="space-y-2">
              {visibleSalary.map(t => (
                <div key={t.id} className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm">{t.name}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded ${t.storeId === 'dongguan' ? 'bg-indigo-50 text-indigo-600' : 'bg-emerald-50 text-emerald-600'}`}>
                        {t.storeName}
                      </span>
                      <span className="text-xs text-slate-400">周期营业额 {formatMoney(t.periodRevenue)} · {t.tierFixed ? '提成' : '档位'} {t.tier}</span>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-bold text-indigo-700">{formatMoney(t.totalPayable)}</div>
                      <div className="text-[10px] text-slate-400">应发</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-center text-xs">
                    <div className="bg-slate-50 rounded-lg py-2">
                      <div className="text-slate-500">底薪</div>
                      <div className="font-medium">{formatMoney(t.baseSalary)}</div>
                    </div>
                    <div className="bg-slate-50 rounded-lg py-2">
                      <div className="text-slate-500">课时提成</div>
                      <div className="font-medium text-indigo-600">{formatMoney(t.lessonCommissions)}</div>
                    </div>
                    <div className="bg-slate-50 rounded-lg py-2">
                      <div className="text-slate-500">过半提成</div>
                      <div className="font-medium text-amber-600">{formatMoney(t.halfCommissions)}</div>
                    </div>
                    <div className="bg-slate-50 rounded-lg py-2">
                      <div className="text-slate-500">结课提成</div>
                      <div className="font-medium text-rose-600">{formatMoney(t.closeCommissions)}</div>
                    </div>
                    <div className="bg-rose-50 rounded-lg py-2">
                      <div className="text-rose-500">社保（自付）</div>
                      <div className="font-medium text-rose-600">-{formatMoney(t.socialInsurance)}</div>
                    </div>
                  </div>
                  <PayrollDeductionList
                    items={t.deductions}
                    showPeriod={periodFilter === 'all'}
                    onDelete={handleDeleteDeduction}
                    onUndo={item => {
                      if (item.revocationId) void handleUndoRevocation(item.revocationId);
                      else setToastMsg(linkedAdjustmentGuidance(item) || '找不到这次撤回');
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        ))}
      </main>

      {/* ========== 添加老师弹窗 ========== */}
      {showAddTeacher && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl">
            <h3 className="font-bold text-slate-800 mb-4">添加老师</h3>
            <form onSubmit={handleAddTeacher} className="space-y-3">
              <input className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="老师姓名" required
                value={teacherForm.name} onChange={e => setTeacherForm({ ...teacherForm, name: e.target.value })} />
              <select className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm"
                value={teacherForm.storeId} onChange={e => setTeacherForm({ ...teacherForm, storeId: e.target.value })}>
                {STORES.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <select aria-label="用工类型" className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm"
                value={teacherForm.employmentType}
                onChange={e => setTeacherForm({ ...teacherForm, employmentType: e.target.value === 'parttime' ? 'parttime' : 'fulltime' })}>
                <option value="fulltime">全职（按营业额分档）</option>
                <option value="parttime">兼职（固定提成 40%，无底薪无社保）</option>
              </select>
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setShowAddTeacher(false)} className="flex-1 py-2 bg-slate-100 rounded-lg text-sm">取消</button>
                <button type="submit" className="flex-1 py-2 bg-indigo-600 text-white rounded-lg text-sm">添加</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========== 添加学生弹窗 ========== */}
      {showAddStudent && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl">
            <h3 className="font-bold text-slate-800 mb-4">添加学生</h3>
            <form onSubmit={handleAddStudent} className="space-y-3">
              <input className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="学生姓名" required
                value={studentForm.name} onChange={e => setStudentForm({ ...studentForm, name: e.target.value })} />
              <input className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="手机号（选填）"
                value={studentForm.phone} onChange={e => setStudentForm({ ...studentForm, phone: e.target.value })} />
              <select className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm" required
                value={studentForm.teacherId} onChange={e => setStudentForm({ ...studentForm, teacherId: e.target.value })}>
                <option value="">选择负责老师</option>
                {teachers.filter(t => storeFilter === 'all' || t.storeId === storeFilter).map(t => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              <select className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm"
                value={studentForm.storeId} onChange={e => setStudentForm({ ...studentForm, storeId: e.target.value })}>
                {STORES.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <input className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="备注（选填）"
                value={studentForm.note} onChange={e => setStudentForm({ ...studentForm, note: e.target.value })} />
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setShowAddStudent(false)} className="flex-1 py-2 bg-slate-100 rounded-lg text-sm">取消</button>
                <button type="submit" className="flex-1 py-2 bg-indigo-600 text-white rounded-lg text-sm">添加</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========== 新建报名弹窗 ========== */}
      {showAddEnrollment && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-slate-800">新建报名</h3>
              <button onClick={() => setShowAddEnrollment(false)} className="text-slate-400 hover:text-slate-600">✕</button>
            </div>
            <form onSubmit={handleAddEnrollment} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <select className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" required
                  value={enrollmentForm.studentId}
                  onChange={e => {
                    const stu = students.find(s => s.id === e.target.value);
                    setEnrollmentForm({ ...enrollmentForm, studentId: e.target.value, studentName: stu?.name || '' });
                  }}>
                  <option value="">选择学生</option>
                  {students.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <input className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="课程名称" required
                  value={enrollmentForm.course} onChange={e => setEnrollmentForm({ ...enrollmentForm, course: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" required
                  value={enrollmentForm.teacherId} onChange={e => setEnrollmentForm({ ...enrollmentForm, teacherId: e.target.value })}>
                  <option value="">选择老师</option>
                  {teachers.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <input type="number" className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="实收金额" required
                  value={enrollmentForm.price} onChange={e => setEnrollmentForm({ ...enrollmentForm, price: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="number" className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="正式课时数" required
                  value={enrollmentForm.formalLessons} onChange={e => setEnrollmentForm({ ...enrollmentForm, formalLessons: e.target.value })} />
                <input type="number" className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="赠送课时数" required
                  value={enrollmentForm.giftedLessons} onChange={e => setEnrollmentForm({ ...enrollmentForm, giftedLessons: e.target.value })} />
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-slate-600">
                  <input type="checkbox" checked={enrollmentForm.isUnlimited === 'true'}
                    onChange={e => setEnrollmentForm({ ...enrollmentForm, isUnlimited: e.target.checked ? 'true' : 'false' })} />
                  无限课时（钢琴等）
                </label>
                <select className="px-3 py-2 bg-slate-50 border rounded-lg text-sm flex-1"
                  value={enrollmentForm.storeId} onChange={e => setEnrollmentForm({ ...enrollmentForm, storeId: e.target.value })}>
                  {STORES.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>

              {/* 自动计算提示 */}
              {enrollmentForm.price && enrollmentForm.teacherId && (
                <div className="bg-indigo-50 rounded-xl p-3 text-xs text-indigo-700">
                  {(() => {
                    const price = Number(enrollmentForm.price);
                    const teacherEnroll = enrollments.filter(e =>
                      e.teacherId === enrollmentForm.teacherId &&
                      e.enrollmentDate >= period.start && e.enrollmentDate <= period.end
                    );
                    const totalRev = teacherEnroll.reduce((s, e) => s + e.price, 0) + price;
                    const teacher = teachers.find(t => t.id === enrollmentForm.teacherId);
                    const tier = resolveTeacherCommission(teacher, totalRev);
                    return (
                      <>
                        该老师本轮已有营业额 {formatMoney(totalRev - price)} + 本次 {formatMoney(price)}
                        <br />累计 <strong>{formatMoney(totalRev)}</strong> → {tier.fixed ? '兼职固定' : '锁定'}提成 <strong>{tier.label}</strong>
                        {enrollmentForm.formalLessons && Number(enrollmentForm.formalLessons) > 0 && (
                          <> → 每节课时费 <strong>{formatMoney((price * tier.rate) / Number(enrollmentForm.formalLessons))}</strong></>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setShowAddEnrollment(false)} className="flex-1 py-2 bg-slate-100 rounded-lg text-sm">取消</button>
                <button type="submit" className="flex-1 py-2 bg-indigo-600 text-white rounded-lg text-sm">确认报名</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* ========== 学生详情弹窗 ========== */}
      {selectedStudent && (() => {
        const stu = students.find(s => s.id === selectedStudent);
        if (!stu) return null;
        const stuEnroll = sortedEnrollments(enrollments.filter(e => e.studentId === stu.id));
        const stuLessons = lessons.filter(l => l.studentId === stu.id);
        const totalFormal = stuEnroll.reduce((s, e) => s + e.formalLessons, 0);
        const usedLessons = stuLessons.filter(l => l.status === 'approved' && l.type === 'formal').length;
        const computedRemaining = studentComputedRemaining(enrollments, lessons, stu.id);
        const revokedCount = stuLessons.filter(isRevokedLesson).length;
        return (
          <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4" onClick={() => setSelectedStudent(null)}>
            <div className="bg-white rounded-2xl p-5 w-full max-w-lg shadow-xl max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-lg">{stu.name}</h3>
                <button onClick={() => setSelectedStudent(null)} className="text-slate-400 hover:text-slate-600">✕</button>
              </div>
              <div className="text-xs text-slate-500 mb-4">
                {teachers.find(t => t.id === stu.teacherId)?.name}老师 · {getStore(stu.storeId).name}
              </div>
              <div className="grid grid-cols-2 gap-2 mb-4 text-center text-xs">
                <div className="bg-indigo-50 rounded-xl py-3"><div className="text-lg font-bold text-indigo-700">{totalFormal}</div><div className="text-indigo-500">总课时</div></div>
                <div className="bg-green-50 rounded-xl py-3" data-testid="remaining-hours">
                  <div className="text-lg font-bold text-green-700">{computedRemaining}</div>
                  <div className="text-green-600 font-medium">剩余课时</div>
                </div>
                <div className="bg-amber-50 rounded-xl py-3">
                  <div className="text-lg font-bold text-amber-700">{usedLessons}</div>
                  <div className="text-amber-500">已上课</div>
                  {revokedCount > 0 && <div className="text-[10px] text-rose-600">不含已撤回</div>}
                </div>
                <div className="bg-purple-50 rounded-xl py-3"><div className="text-lg font-bold text-purple-700">{stu.giftedLessons}</div><div className="text-purple-500">赠送剩余</div></div>
              </div>
              {revokedCount > 0 && (
                <p className="text-[11px] text-rose-700 mb-3">已撤回 {revokedCount} 节，课时已退回，不计入剩余课时和已上课。要改回去，在下面的消课历史里点「恢复课时」。</p>
              )}
              {preview && preview.studentId === stu.id && (
                <p data-testid="preview-banner" className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 mb-3">
                  本地预览，不会写入云端。剩余课时现为 {computedRemaining} 节（撤回前是 {preview.beforeRemaining} 节）。
                </p>
              )}
              {stu.formalLessons !== computedRemaining && (
                <p className="text-[11px] text-amber-700 mb-3">档案记录剩余 {stu.formalLessons} 节，按各报名已通过消课计算为 {computedRemaining} 节。未改档案。</p>
              )}
              <h4 className="font-bold text-sm mb-2">📋 报名记录</h4>
              <div className="space-y-2">
                {stuEnroll.map(e => {
                  const teacher = teachers.find(t => t.id === e.teacherId);
                  const usage = packageUsage(e, lessons);
                  const quote = lockedQuote(e, enrollments, teacher);
                  const summary = formalPackageSummary({
                    enrollmentDate: e.enrollmentDate,
                    course: e.course,
                    rateText: lockedRateText(e, enrollments, teacher),
                    remaining: usage.formalRemaining,
                    pack: usage.formalPack,
                    feeText: formatMoney(nextFormalFee(Number(e.price) || 0, quote.rate, Number(e.formalLessons) || 0)),
                  });
                  return (
                  <div key={e.id} className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-sm">{e.course}</span>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded ${e.isUnlimited ? 'bg-amber-50 text-amber-600' : 'bg-blue-50 text-blue-600'}`}>{e.isUnlimited ? '无限课时' : '固定课时'}</span>
                          {e.isUnlimited && (unlimitedPhase(e, lessons) === 'half-done' || unlimitedPhase(e, lessons) === 'close-pending') && <span className="text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded">课时过半</span>}
                          {e.isUnlimited && unlimitedPhase(e, lessons) === 'closed' && <span className="text-[10px] bg-slate-200 px-1.5 py-0.5 rounded">已结课</span>}
                          {!e.isUnlimited && e.status === 'completed' && <span className="text-[10px] bg-slate-200 px-1.5 py-0.5 rounded">已结课</span>}
                        </div>
                        <div className="text-xs text-slate-600 mt-1 leading-5">{summary}{usage.giftedPack > 0 ? ` · 赠送剩余 ${usage.giftedRemaining}/${usage.giftedPack}` : ''} · {teachers.find(t => t.id === e.teacherId)?.name}老师</div>
                        {editEnrollment === e.id ? (
                          <div className="flex flex-wrap items-center gap-1 mt-1">
                            <input className="w-16 px-1.5 py-0.5 text-xs border rounded" value={editPrice} onChange={e2=>setEditPrice(e2.target.value)} placeholder="金额" />
                            <input className="w-12 px-1.5 py-0.5 text-xs border rounded" type="number" value={editFormal} onChange={e2=>setEditFormal(e2.target.value)} placeholder="正式课" />
                            <input className="w-12 px-1.5 py-0.5 text-xs border rounded" type="number" value={editGifted} onChange={e2=>setEditGifted(e2.target.value)} placeholder="赠送" />
                            <button onClick={async()=>{
                              if (blockPreviewWrite()) return;
                              const colRef=collection(db,`enrollments_${e.storeId}`);
                              await updateDoc(doc(colRef,e.id),{price:Number(editPrice),formalLessons:Number(editFormal),giftedLessons:Number(editGifted)} as any);
                              setToastMsg('已更新');setEditEnrollment(null);
                            }} className="px-2 py-0.5 bg-indigo-600 text-white rounded text-xs">保存</button>
                            <button onClick={()=>setEditEnrollment(null)} className="px-2 py-0.5 bg-slate-200 rounded text-xs">取消</button>
                            <button onClick={async()=>{
                              if (blockPreviewWrite()) return;
                              if(!confirm('确定删除？'))return;
                              const colRef=collection(db,`enrollments_${e.storeId}`);
                              await deleteDoc(doc(colRef,e.id));
                              setToastMsg('已删除');setSelectedStudent(null);
                            }} className="px-2 py-0.5 bg-red-500 text-white rounded text-xs">删除</button>
                          </div>
                        ) : (
                          <button onClick={()=>{setEditEnrollment(e.id);setEditPrice(String(e.price));setEditFormal(String(e.formalLessons));setEditGifted(String(e.giftedLessons));setEditUnlimited(String(e.isUnlimited))}} className="text-xs text-indigo-600 mt-1 underline">编辑报名</button>
                        )}
                      </div>
                    </div>
                  </div>
                );
                })}
                {stuEnroll.length === 0 && <p className="text-xs text-slate-400 py-4 text-center">暂无报名记录</p>}
              </div><h4 className="font-bold text-sm mt-4 mb-2">📖 消课历史</h4>
              <div className="space-y-1 max-h-80 overflow-y-auto">
                {[...stuLessons].sort((a,b) => b.createdAt - a.createdAt).map(l => {
                  const enrollment = enrollments.find(e => e.id === l.enrollmentId);
                  const lessonTeacher = teachers.find(t => t.id === l.teacherId);
                  const formulaFee = (() => {
                    if (l.type === 'half' || l.type === 'close') {
                      const quote = resolveTeacherCommission(lessonTeacher, 0);
                      if (quote.fixed && enrollment) return calcUnlimitedHalfCommission(enrollment.price, quote.rate);
                      return l.commissionAmount || 0;
                    }
                    if (l.type !== 'formal' || !enrollment || enrollment.formalLessons <= 0) return 0;
                    const quote = lockedQuote(enrollment, enrollments, lessonTeacher);
                    return calcLessonFee(enrollment.price, quote.rate, enrollment.formalLessons);
                  })();
                  const revoked = isRevokedLesson(l);
                  return (
                  <div key={l.id} data-testid={revoked ? 'manager-history-revoked' : undefined} className={`text-xs py-1.5 px-2 rounded ${revoked ? 'bg-rose-50 border border-rose-200' : 'bg-slate-50'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span>{l.date} · {l.course}</span>
                      <span className={`px-1.5 py-0.5 rounded ${lessonKindClass(l.type)}`}>{lessonKindLabel(l.type)}</span>
                      <LessonStatusBadge lesson={l} />
                    </div>
                    {revoked && (
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="text-rose-700">已退回 1 节，剩余正式课时 {computedRemaining} 节</span>
                        {l.revocationId && (
                          <RestoreLessonButton onClick={() => { void handleUndoRevocation(l.revocationId!); }} />
                        )}
                      </div>
                    )}
                    <LessonPackageNote lesson={l} enrollment={enrollment} enrollments={enrollments} lessons={lessons} teacher={lessonTeacher} formulaFee={revoked ? 0 : formulaFee} />
                  </div>
                );})}
                {stuLessons.length === 0 && <p className="text-xs text-slate-400 text-center py-2">暂无消课记录</p>}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========== 删除老师确认弹窗 ========== */}
      {deleteConfirmTeacher && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl text-center">
            <div className="mx-auto flex items-center justify-center h-12 w-12 rounded-full bg-red-100 mb-4">
              <Trash2 className="h-6 w-6 text-red-600" />
            </div>
            <h3 className="text-lg font-bold text-slate-800 mb-2">确认删除老师？</h3>
            <p className="text-sm text-slate-500 mb-6">
              将删除「{teachers.find(t => t.id === deleteConfirmTeacher)?.name}」老师账号
            </p>
            <div className="flex gap-3">
              <button onClick={() => setDeleteConfirmTeacher(null)} className="flex-1 px-4 py-2 bg-slate-100 text-slate-700 rounded-lg text-sm">取消</button>
              <button onClick={() => handleDeleteTeacher(deleteConfirmTeacher!)} className="flex-1 px-4 py-2 bg-red-600 text-white rounded-lg text-sm">确认删除</button>
            </div>
          </div>
        </div>
      )}

      {showRevoke && (
        <LessonRevocationDialog
          key={revokeSeed.join(',') || 'none'}
          lessons={lessons}
          enrollments={enrollments}
          students={students}
          teachers={teachers}
          adjustments={adjustments}
          storeFilter={storeFilter}
          initialSelectedIds={revokeSeed}
          onClose={() => setShowRevoke(false)}
          onConfirm={handleConfirmRevocation}
        />
      )}

      {/* ========== 删除学生确认弹窗 ========== */}
      {deleteConfirmStudent && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl text-center">
            <div className="mx-auto flex items-center justify-center h-12 w-12 rounded-full bg-red-100 mb-4">
              <Trash2 className="h-6 w-6 text-red-600" />
            </div>
            <h3 className="text-lg font-bold text-slate-800 mb-2">确认删除学生？</h3>
            <p className="text-sm text-slate-500 mb-6">
              将删除「{students.find(s => s.id === deleteConfirmStudent)?.name}」的档案及相关报名记录
            </p>
            <div className="flex gap-3">
              <button onClick={() => setDeleteConfirmStudent(null)} className="flex-1 px-4 py-2 bg-slate-100 text-slate-700 rounded-lg text-sm">取消</button>
              <button onClick={() => handleDeleteStudent(deleteConfirmStudent!)} className="flex-1 px-4 py-2 bg-red-600 text-white rounded-lg text-sm">确认删除</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
