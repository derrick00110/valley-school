// ===================== 老师端看板 =====================
import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { db, APP_ID } from '../firebase';
import { collection, onSnapshot, updateDoc, doc, setDoc, deleteDoc, query, where } from 'firebase/firestore';
import { STORES } from '../config';
import { calcLessonFee, calcUnlimitedHalfCommission, calcUpgradeForLessons, commissionRateText, formatMoney, getCurrentPeriodInfo, resolveTeacherCommission } from '../utils/commission';
import {
  PAYROLL_ADJUSTMENTS_COLLECTION,
  lessonCommissionWithAdjustment,
  readPayrollAdjustment,
  selectPayrollAdjustments,
  teacherBasePay,
} from '../utils/payroll';
import { chooseFifoEnrollment, enrollmentDateLabel, instrumentOf, packageUsage, studentMatchesCategory } from '../utils/enrollmentBalance';
import { canonicalStageLesson, countedStageLessonIds, lessonKindClass, lessonKindLabel, unlimitedPhase, unlimitedStageAmount } from '../utils/unlimitedStage';
import { shortId, formatDate, formatDateDisplay } from '../utils/helpers';
import type { Student, Enrollment, LessonRecord, ScheduleAppointment, LessonType, LeaveRecord, StoreId, PayrollAdjustment } from '../types';
import TeacherLeavePanel from '../components/TeacherLeavePanel';
import PayrollDeductionList from '../components/PayrollDeductionList';
import { ArchiveGap, FormalPackageRow, LessonPackageNote, sortedEnrollments, studentComputedRemaining, StudentCategoryFilter } from '../components/PackageDisplay';
import LessonStatusBadge from '../components/LessonStatusBadge';
import type { StudentCategory } from '../utils/enrollmentBalance';
import { isRevokedLesson } from '../utils/lessonStatus';
import { useDashboardPreview } from '../preview/dashboardPreview';
import { isConfirmedLeaveDay, leaveCollection, leaveEnabledFor } from '../utils/leave';
import {
  Calendar, Users, BookOpen, DollarSign, LogOut, Clock, CheckCircle,
  Plus, Music, ChevronLeft, ChevronRight, AlertCircle, Loader2, Building2, Trash2, Umbrella
} from 'lucide-react';

type Tab = 'schedule' | 'students' | 'lessons' | 'salary' | 'leave';

export default function TeacherDashboard() {
  const preview = useDashboardPreview();
  const { user, logout, teachers: authTeachers } = useAuth();
  const teachers = preview?.teachers ?? authTeachers;
  const teacherId = preview?.teacherId || user?.teacherId || '';
  const teacherName = preview?.teacherName || user?.teacherName || '';
  const storeId = preview?.storeId || user?.storeId || 'dongguan';
  const store = STORES.find(s => s.id === storeId)!;
  const teacherProfile = teachers.find(t => t.id === teacherId);
  const commissionFor = (revenue: number) => resolveTeacherCommission(teacherProfile, revenue);

  const [tab, setTab] = useState<Tab>(preview?.teacherTab ?? 'schedule');

  // Data。本地预览直接用内存里的撤回结果，不订阅 Firestore。
  const [students, setStudents] = useState<Student[]>(() => preview?.students ?? []);
  const [enrollments, setEnrollments] = useState<Enrollment[]>(() => preview?.enrollments ?? []);
  const [lessons, setLessons] = useState<LessonRecord[]>(() => preview?.lessons ?? []);
  const [schedules, setSchedules] = useState<ScheduleAppointment[]>(() => preview?.schedules ?? []);
  const [leaves, setLeaves] = useState<LeaveRecord[]>(() => preview?.leaves ?? []);
  const [adjustments, setAdjustments] = useState<PayrollAdjustment[]>(() => preview?.adjustments ?? []);
  const showLeave = leaveEnabledFor({ id: teacherId, storeId });

  // Schedule state
  const [currentDate, setCurrentDate] = useState(new Date());
  const [showAddSchedule, setShowAddSchedule] = useState(false);
  const [scheduleForm, setScheduleForm] = useState({ studentId: '', studentName: '', course: '', startTime: '10:00', endTime: '11:00', room: '', note: '' });

  // Lesson state
  const [showDeduct, setShowDeduct] = useState<{ studentId: string; enrollmentId: string; studentName: string; course: string; type: LessonType } | null>(null);
  const [isFixing, setIsFixing] = useState(false);

  // Alert
  const [alertMsg, setAlertMsg] = useState('');
  useEffect(() => {
    if (alertMsg) {
      const t = setTimeout(() => setAlertMsg(''), 8000);
      return () => clearTimeout(t);
    }
  }, [alertMsg]);

  // Student creation
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [studentForm, setStudentForm] = useState({ name: '', phone: '', note: '' });

  const blockPreviewWrite = () => {
    if (!preview) return false;
    setAlertMsg('本地预览，不会写入云端');
    return true;
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (blockPreviewWrite()) return;
    const colRef = collection(db, `students_${storeId}`);
    const stu: Student = {
      id: shortId(), name: studentForm.name, phone: studentForm.phone,
      storeId, teacherId, formalLessons: 0, giftedLessons: 0, totalFormal: 0,
      note: studentForm.note, createdAt: Date.now(),
    };
    await setDoc(doc(colRef, stu.id), stu);
    setAlertMsg(`已添加学生：${stu.name}`);
    setShowAddStudent(false);
    setStudentForm({ name: '', phone: '', note: '' });
  };

  // Enrollment creation (teacher side)
  const [showAddEnrollment, setShowAddEnrollment] = useState(false);
  const [enrollForm, setEnrollForm] = useState({ studentId: '', studentName: '', course: '', price: '', formalLessons: '1', giftedLessons: '0', isUnlimited: false });

  const handleAddEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (blockPreviewWrite()) return;
    if (!teacherProfile) {
      setAlertMsg('老师资料未加载，请稍后重试');
      return;
    }
    const price = Number(enrollForm.price);
    const formalLessons = Number(enrollForm.formalLessons);
    const giftedLessons = Number(enrollForm.giftedLessons);
    const isUnlimited = enrollForm.isUnlimited;

    // 计算老师周期营业额→锁定档位
    const periodEnroll = enrollments.filter(en =>
      en.teacherId === teacherId && en.enrollmentDate >= period.start && en.enrollmentDate <= period.end
    );
    const totalRev = periodEnroll.reduce((s, e) => s + e.price, 0) + price;
    const tier = commissionFor(totalRev);

    const enrollment: Enrollment = {
      id: shortId(), studentId: enrollForm.studentId, studentName: enrollForm.studentName,
      course: enrollForm.course, courseType: isUnlimited ? 'unlimited' : 'fixed',
      price, teacherId, storeId,
      enrollmentDate: formatDate(new Date()),
      commissionPeriod: period.period,
      commissionRate: tier.rate,
      formalLessons, giftedLessons,
      lessonsPerSession: formalLessons > 0 ? (price * tier.rate) / formalLessons : 0,
      isUnlimited, unlimitedHalfApproved: false,
      status: 'active', createdAt: Date.now(),
    };

    const colRef = collection(db, `enrollments_${storeId}`);
    await setDoc(doc(colRef, enrollment.id), enrollment);

    // 更新学生课时
    const stuCol = collection(db, `students_${storeId}`);
    const existingStu = students.find(s => s.id === enrollForm.studentId);
    if (existingStu) {
      await updateDoc(doc(stuCol, enrollForm.studentId), {
        formalLessons: existingStu.formalLessons + formalLessons,
        giftedLessons: existingStu.giftedLessons + giftedLessons,
      } as any);
    }
    // 检查档位是否提升 → 自动补差价升级已有消课记录
    const prevTier = commissionFor(periodEnroll.reduce((s, e) => s + e.price, 0));
    // 兼职固定比例不随营业额升级，也不能把已有报名的 commissionRate 改成档位
    if (!tier.fixed && tier.tier > prevTier.tier) {
      // 仅升级同周期内的已审核正式课
      const samePeriodEnrollIds = enrollments
        .filter(en => en.commissionPeriod === period.period)
        .map(en => en.id);
      const periodLessons = lessons.filter(l =>
        samePeriodEnrollIds.includes(l.enrollmentId) &&
        l.teacherId === teacherId &&
        l.status === 'approved' && l.type === 'formal'
      );
      const { upgrades } = calcUpgradeForLessons(periodLessons, prevTier.rate, tier.rate, enrollments);
      for (const up of upgrades) {
        try {
          const upgradeCol = collection(db, `lessons_${storeId}`);
          await updateDoc(doc(upgradeCol, up.lessonId), {
            commissionAmount: up.newAmount,
            upgradedFrom: up.oldAmount,
            upgradedAt: Date.now(),
          } as any);
        } catch {}
      }
      // 同步更新该周期内已有 enrollment 的 commissionRate（显示档位随周期动态提升）
      for (const en of periodEnroll) {
        try {
          const enCol = collection(db, `enrollments_${storeId}`);
          await updateDoc(doc(enCol, en.id), { commissionRate: tier.rate } as any);
        } catch {}
      }
      if (upgrades.length > 0) {
        console.log(`档位升级 ${prevTier.label}→${tier.label}，补差价${upgrades.length}条`);
      }
    }

    setAlertMsg(`${enrollForm.studentName} 报名成功！锁定${commissionRateText(tier)}`);
    setShowAddEnrollment(false);
    setEnrollForm({ studentId: '', studentName: '', course: '', price: '', formalLessons: '1', giftedLessons: '0', isUnlimited: false });
  };

  // 监听数据
  useEffect(() => {
    if (preview || !teacherId) return;
    const col = (name: string) => collection(db, `${name}_${storeId}`);

    const unsubStudents = onSnapshot(col('students'), snap => {
      const map = new Map<string, Student>();
      snap.forEach(d => { const data = d.data() as Student; if (data.teacherId === teacherId) map.set(d.id, { id: d.id, ...data }); });
      setStudents(Array.from(map.values()));
    });
    const unsubEnroll = onSnapshot(col('enrollments'), snap => {
      const map = new Map<string, Enrollment>();
      snap.forEach(d => { const data = d.data() as Enrollment; if (data.teacherId === teacherId) map.set(d.id, { id: d.id, ...data }); });
      setEnrollments(Array.from(map.values()));
    });
    const unsubLessons = onSnapshot(col('lessons'), snap => {
      const list: LessonRecord[] = [];
      snap.forEach(d => { const data = d.data(); if (data.teacherId === teacherId) list.push({ id: d.id, ...data } as LessonRecord); });
      setLessons(list);
    });
    const unsubSched = onSnapshot(col('schedules'), snap => {
      const list: ScheduleAppointment[] = [];
      snap.forEach(d => { const data = d.data(); if (data.teacherId === teacherId || !data.teacherId) list.push({ id: d.id, ...data } as ScheduleAppointment); });
      setSchedules(list);
    });

    return () => { unsubStudents(); unsubEnroll(); unsubLessons(); unsubSched(); };
  }, [teacherId, storeId, preview]);

  useEffect(() => {
    if (preview || !teacherId) return;
    const adjustmentsQuery = query(
      collection(db, PAYROLL_ADJUSTMENTS_COLLECTION),
      where('teacherId', '==', teacherId),
    );
    const unsub = onSnapshot(adjustmentsQuery, snap => {
      const list: PayrollAdjustment[] = [];
      snap.forEach(d => {
        const item = readPayrollAdjustment(d.id, d.data() as Record<string, unknown>);
        if (item && item.storeId === storeId) list.push(item);
      });
      setAdjustments(list);
    }, err => {
      console.warn('payroll adjustments listener failed', err);
      setAdjustments([]);
    });
    return () => unsub();
  }, [teacherId, storeId, preview]);

  useEffect(() => {
    if (preview || !showLeave || !teacherId) return;
    const unsub = onSnapshot(collection(db, leaveCollection(storeId)), snap => {
      const list: LeaveRecord[] = [];
      snap.forEach(d => {
        const data = d.data();
        if (data.teacherId === teacherId) list.push({ id: d.id, ...data } as LeaveRecord);
      });
      setLeaves(list);
    }, err => console.warn('leaves listener failed', err));
    return () => unsub();
  }, [showLeave, teacherId, storeId]);

  // 排课日期导航
  const today = formatDate(currentDate);
  const weekDates = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(currentDate);
    d.setDate(d.getDate() - d.getDay() + i);
    return formatDate(d);
  });
  const [showAllSchedules, setShowAllSchedules] = useState(false);
const [filterCourseType, setFilterCourseType] = useState('all');
const [studentSearch, setStudentSearch] = useState('');
const [studentCategory, setStudentCategory] = useState<StudentCategory>('all');

const displaySchedules = showAllSchedules
  ? schedules
  : schedules.filter(s => s.date === today);
const filteredSchedules = filterCourseType === 'all'
  ? displaySchedules
  : displaySchedules.filter(s => s.course.includes(filterCourseType));
const daySchedules = schedules.filter(s => s.date === today);

  // ---- 消课处理 ----
  const handleDeductLesson = async () => {
    if (blockPreviewWrite()) return;
    if (!showDeduct) return;
    if (!teacherProfile) {
      setAlertMsg('老师资料未加载，请稍后重试');
      return;
    }
    const enrollment = enrollments.find(e => e.id === showDeduct.enrollmentId);
    if (!enrollment) return;

    const isFormal = showDeduct.type === 'formal';
    const usage = packageUsage(enrollment, lessons);
    if (isFormal && usage.formalOpen <= 0) {
      alert('该报名没有可再消的正式课时');
      return;
    }
    if (!isFormal && usage.giftedOpen <= 0) {
      alert('该报名没有可再消的赠送课时');
      return;
    }
    if (isFormal && !enrollment.isUnlimited && enrollment.courseType !== 'unlimited') {
      const choice = chooseFifoEnrollment(enrollments, lessons, enrollment.studentId, enrollment.course);
      if (choice.enrollment?.id !== enrollment.id) {
        alert('还有更早的同课程套餐未用完，请先消旧套餐');
        return;
      }
    }

    // 根据该报名所在考核周期的总营收计算实际档位（周期内动态升级，跨周期后锁定）
    const periodKey = enrollment.commissionPeriod;
    const periodEnroll = enrollments.filter(en =>
      en.teacherId === teacherId && en.commissionPeriod === periodKey
    );
    const periodTotalRev = periodEnroll.reduce((s, e) => s + e.price, 0);
    const periodTier = commissionFor(periodTotalRev);
    const lessonFee = isFormal ? calcLessonFee(enrollment.price, periodTier.rate, enrollment.formalLessons) : 0;

    const lessonData: LessonRecord = {
      id: shortId(),
      studentId: showDeduct.studentId,
      studentName: showDeduct.studentName,
      enrollmentId: showDeduct.enrollmentId,
      course: showDeduct.course,
      teacherId,
      storeId,
      date: formatDate(new Date()),
      type: showDeduct.type,
      commissionAmount: lessonFee,
      status: 'pending',
      createdAt: Date.now(),
    };

    const colRef = collection(db, `lessons_${storeId}`);
    await setDoc(doc(colRef, lessonData.id), lessonData);
    setAlertMsg(`已提交消课记录，待店长审核`);
    setShowDeduct(null);
  };

  // ---- 添加排课 ----
  const handleAddSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (blockPreviewWrite()) return;
    const sched: ScheduleAppointment = {
      id: shortId(),
      studentId: scheduleForm.studentId,
      studentName: scheduleForm.studentName,
      course: scheduleForm.course,
      teacherId,
      teacherName,
      storeId,
      date: today,
      startTime: scheduleForm.startTime,
      endTime: scheduleForm.endTime,
      room: scheduleForm.room,
      note: scheduleForm.note,
      checkedIn: false,
      createdAt: Date.now(),
    };
    const colRef = collection(db, `schedules_${storeId}`);
    await setDoc(doc(colRef, sched.id), sched);
    setAlertMsg('排课已添加');
    setScheduleForm({ studentId: '', studentName: '', course: '', startTime: '10:00', endTime: '11:00', room: '', note: '' });
    setShowAddSchedule(false);
  };

  // ---- 签到（上课打卡） ----
  const handleCheckIn = async (scheduleId: string) => {
    if (blockPreviewWrite()) return;
    const s = schedules.find(s => s.id === scheduleId);
    if (!s) return;
    if (!teacherProfile) {
      setAlertMsg('老师资料未加载，请稍后重试');
      return;
    }
    // 同一学生、同一课程，签到只消最早且仍有剩余的套餐。
    const choice = chooseFifoEnrollment(enrollments, lessons, s.studentId, s.course);
    const colRef = collection(db, `schedules_${storeId}`);
    await updateDoc(doc(colRef, scheduleId), { checkedIn: true } as any);

    const enrollment = choice.enrollment;
    if (!enrollment) {
      const family = instrumentOf(s.course) || '该课程';
      setAlertMsg(choice.ambiguousCourses.length > 0
        ? `已签到。${family}还有多门报名有剩余（${choice.ambiguousCourses.join('、')}），请在我的学生里点对应的消正式课，未自动消课。`
        : '已签到。没有仍剩正式课时的同课程报名，未自动消课。');
      return;
    }
    if (enrollment) {
      // 根据该报名所在考核周期的总营收计算实际档位
      const periodKey = enrollment.commissionPeriod;
      const periodEnroll = enrollments.filter(en =>
        en.teacherId === teacherId && en.commissionPeriod === periodKey
      );
      const periodTotalRev = periodEnroll.reduce((s, e) => s + e.price, 0);
      const periodTier = commissionFor(periodTotalRev);
      const lessonFee = enrollment.formalLessons > 0
        ? calcLessonFee(enrollment.price, periodTier.rate, enrollment.formalLessons) : 0;
      const lessonData: LessonRecord = {
        id: shortId(),
        studentId: s.studentId,
        studentName: s.studentName,
        enrollmentId: enrollment.id,
        course: s.course,
        teacherId,
        storeId,
        date: s.date,
        type: 'formal',
        commissionAmount: lessonFee,
        status: 'pending',
        createdAt: Date.now(),
      };
      const lessonCol = collection(db, `lessons_${storeId}`);
      await setDoc(doc(lessonCol, lessonData.id), lessonData);
      const usage = packageUsage(enrollment, lessons);
      setAlertMsg(`已签到，消课记在${enrollmentDateLabel(enrollment.enrollmentDate)} · ${enrollment.course}（锁定${commissionRateText(periodTier)}，剩余${usage.formalRemaining}/${usage.formalPack}节，${formatMoney(lessonFee)}/节）`);
    }
  };


  // ---- 修复历史课时费（将 Firestore 中旧数据更新为正确档位） ----
  const fixHistoricalFees = async () => {
    if (blockPreviewWrite()) return;
    if (isFixing) return;
    if (!teacherProfile) {
      setAlertMsg('老师资料未加载，请稍后重试');
      return;
    }
    setIsFixing(true);
    let fixed = 0;
    try {
      const allLessons = lessons.filter(l => l.teacherId === teacherId && l.type === 'formal' && l.status !== 'rejected');
      for (const lesson of allLessons) {
        const enrollment = enrollments.find(e => e.id === lesson.enrollmentId);
        if (!enrollment || enrollment.formalLessons <= 0) continue;
        const ePeriodTotal = enrollments
          .filter(e => e.commissionPeriod === enrollment.commissionPeriod && e.teacherId === teacherId)
          .reduce((s, e) => s + e.price, 0);
        const eTier = commissionFor(ePeriodTotal);
        const correctFee = calcLessonFee(enrollment.price, eTier.rate, enrollment.formalLessons);
        if (Math.abs(correctFee - lesson.commissionAmount) > 0.01) {
          const colRef = collection(db, `lessons_${storeId}`);
          await updateDoc(doc(colRef, lesson.id), {
            commissionAmount: correctFee,
            upgradedFrom: lesson.commissionAmount,
            upgradedAt: Date.now(),
          } as any);
          fixed++;
        }
      }
      const locked = commissionFor(0);
      if (locked.fixed) {
        const halfLessons = lessons.filter(l => l.teacherId === teacherId && (l.type === 'half' || l.type === 'close') && l.status !== 'rejected');
        for (const lesson of halfLessons) {
          const enrollment = enrollments.find(e => e.id === lesson.enrollmentId);
          if (!enrollment) continue;
          const correctFee = calcUnlimitedHalfCommission(enrollment.price, locked.rate);
          if (Math.abs(correctFee - (lesson.commissionAmount || 0)) > 0.01) {
            const colRef = collection(db, `lessons_${storeId}`);
            await updateDoc(doc(colRef, lesson.id), {
              commissionAmount: correctFee,
              upgradedFrom: lesson.commissionAmount,
              upgradedAt: Date.now(),
            } as any);
            fixed++;
          }
        }
      }
      // 再修复 enrollment 的 commissionRate 和 lessonsPerSession。兼职写入固定比例，不写营业额档位。
      const enCol = collection(db, `enrollments_${storeId}`);
      const teacherEnrollments = enrollments.filter(e => e.teacherId === teacherId);
      for (const en of teacherEnrollments) {
        const ePeriodTotal = enrollments
          .filter(e => e.commissionPeriod === en.commissionPeriod && e.teacherId === teacherId)
          .reduce((s, e) => s + e.price, 0);
        const eTier = commissionFor(ePeriodTotal);
        const correctFeePerSession = en.formalLessons > 0 ? (en.price * eTier.rate) / en.formalLessons : 0;
        if (Math.abs(eTier.rate - en.commissionRate) > 0.001 || Math.abs(correctFeePerSession - en.lessonsPerSession) > 0.01) {
          await updateDoc(doc(enCol, en.id), {
            commissionRate: eTier.rate,
            lessonsPerSession: correctFeePerSession,
          } as any);
        }
      }
      setAlertMsg(`✅ 修复完成！已更新 ${fixed} 条消课记录 + enrollment 费率`);
    } catch (e: any) {
      setAlertMsg('修复失败：' + (e.message || '未知错误'));
    } finally {
      setIsFixing(false);
    }
  };

  const submitUnlimitedStage = async (enrollment: Enrollment, stage: 'half' | 'close') => {
    if (blockPreviewWrite()) return;
    const phase = unlimitedPhase(enrollment, lessons);
    if (stage === 'half' && phase !== 'need-half') {
      setAlertMsg(phase === 'half-pending' ? '过半申请审核中，请等待店长处理' : '该课程已标记课时过半，不能重复申请');
      return;
    }
    if (stage === 'close' && phase !== 'half-done') {
      setAlertMsg(phase === 'close-pending' ? '结课申请审核中，请等待店长处理' : phase === 'closed' ? '课程已结课' : '需先通过课时过半，才能申请结课');
      return;
    }
    if (!db) { setAlertMsg('数据服务未就绪，请刷新重试'); return; }
    if (!teacherProfile) { setAlertMsg('老师资料未加载，请稍后重试'); return; }
    try {
      const matchedHalf = canonicalStageLesson(lessons, enrollment.id, 'half');
      const amount = unlimitedStageAmount({
        price: enrollment.price,
        commissionRate: enrollment.commissionRate,
        teacher: teacherProfile,
        stage,
        matchedHalfAmount: matchedHalf?.commissionAmount,
      });
      const record: LessonRecord = {
        id: shortId(),
        studentId: enrollment.studentId,
        studentName: enrollment.studentName,
        enrollmentId: enrollment.id,
        course: enrollment.course,
        teacherId,
        storeId: storeId as StoreId,
        date: formatDate(new Date()),
        type: stage,
        commissionAmount: amount,
        status: 'pending',
        createdAt: Date.now(),
      };
      await setDoc(doc(collection(db, `lessons_${storeId}`), record.id), record);
      const patch = stage === 'half' ? { halfRequested: true } : { closeRequested: true };
      await updateDoc(doc(collection(db, `enrollments_${storeId}`), enrollment.id), patch as any);
      setAlertMsg(`✅ 已提交「${enrollment.course}」${stage === 'half' ? '过半提成' : '结课提成'} ${formatMoney(amount)}，待店长审核`);
    } catch (err: any) {
      setAlertMsg(`❌ 提交失败：${err?.message || '请检查权限'}`);
    }
  };

  // 计算预估工资
  const period = getCurrentPeriodInfo();
  const periodLessons = lessons.filter(l =>
    l.status === 'approved' && l.teacherId === teacherId &&
    l.date >= period.start && l.date <= period.end
  );
  const periodEnrollments = enrollments.filter(e =>
    e.teacherId === teacherId && e.enrollmentDate >= period.start && e.enrollmentDate <= period.end
  );
  const periodRevenue = periodEnrollments.reduce((s, e) => s + e.price, 0);
  const tier = commissionFor(periodRevenue);
  // 实时重新计算课时费：基于各 lesson 所属 enrollment 的考核周期营收来确定档位
  // （不依赖 Firestore 中存储的 commissionAmount，旧数据也会自动修正）
  const countedHalfIds = countedStageLessonIds(lessons, 'half');
  const countedCloseIds = countedStageLessonIds(lessons, 'close');
  const stageAmount = (l: LessonRecord) => {
    if (tier.fixed) {
      const enrollment = enrollments.find(e => e.id === l.enrollmentId);
      if (enrollment) return calcUnlimitedHalfCommission(enrollment.price, tier.rate);
    }
    return l.commissionAmount || 0;
  };
  const totalLessonCommission = periodLessons.reduce((s, l) => {
    if (l.type === 'half') {
      if (!countedHalfIds.has(l.id)) return s;
      return s + stageAmount(l);
    }
    if (l.type === 'close') return s;
    if (l.type !== 'formal') return s;
    const enrollment = enrollments.find(e => e.id === l.enrollmentId);
    if (!enrollment || enrollment.formalLessons <= 0) return s;
    const ePeriodTotal = enrollments
      .filter(e => e.commissionPeriod === enrollment.commissionPeriod && e.teacherId === teacherId)
      .reduce((sum, e) => sum + e.price, 0);
    const eTier = commissionFor(ePeriodTotal);
    return s + calcLessonFee(enrollment.price, eTier.rate, enrollment.formalLessons);
  }, 0);
  const closeCommission = periodLessons.reduce((s, l) => {
    if (l.type !== 'close' || !countedCloseIds.has(l.id)) return s;
    return s + stageAmount(l);
  }, 0);
  // 本页「课时提成」沿用原口径（正式课 + 过半）。扣款只加在这个合计上一次，结课和应发不再另扣。
  const periodAdjustments = selectPayrollAdjustments(adjustments, { teacherId, storeId, period: period.period });
  const estimatedCommission = lessonCommissionWithAdjustment(totalLessonCommission, periodAdjustments);
  const { baseSalary, socialInsurance } = teacherBasePay(teacherProfile, store);
  const estimatedSalary = baseSalary + estimatedCommission + closeCommission - socialInsurance;

  const navItems: { key: Tab; label: string; icon: any }[] = [
    { key: 'schedule', label: '我的排课', icon: Calendar },
    { key: 'students', label: '我的学生', icon: Users },
    { key: 'lessons', label: '消课记录', icon: BookOpen },
    { key: 'salary', label: '预估工资', icon: DollarSign },
  ];
  if (showLeave) navItems.splice(1, 0, { key: 'leave', label: '休假', icon: Umbrella });

  const pendingCount = lessons.filter(l => l.status === 'pending' && l.teacherId === teacherId).length;
  const pendingLeaveCount = leaves.filter(l => l.kind === 'extra' && l.status === 'pending').length;

  return (
    <div className="min-h-screen bg-slate-50">
      {/* 顶部导航 */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4">
          <div className="flex items-center justify-between h-14">
            <div className="flex items-center gap-2">
              <Music size={20} className="text-indigo-600" />
              <span className="font-bold text-sm text-slate-800">{teacherName}</span>
              {tier.fixed && (
                <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-amber-50 text-amber-700">兼职 {tier.label}</span>
              )}
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${storeId === 'dongguan' ? 'bg-indigo-50 text-indigo-700' : 'bg-emerald-50 text-emerald-700'}`}>
                <Building2 size={10} className="inline mr-0.5" />{store.name}
              </span>
            </div>
            <button onClick={logout} className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600">
              <LogOut size={14} /> 退出
            </button>
          </div>
          {/* Tab导航 */}
          <div className="flex gap-1 -mb-px overflow-x-auto">
            {navItems.map(n => (
              <button key={n.key} onClick={() => setTab(n.key)}
                className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium border-b-2 transition-colors
                  ${tab === n.key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
              >
                <n.icon size={14} />
                {n.label}
                {n.key === 'lessons' && pendingCount > 0 && (
                  <span className="bg-amber-500 text-white text-[10px] px-1.5 rounded-full">{pendingCount}</span>
                )}
                {n.key === 'leave' && pendingLeaveCount > 0 && (
                  <span className="bg-amber-500 text-white text-[10px] px-1.5 rounded-full">{pendingLeaveCount}</span>
                )}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-4">
        {/* ========== 排课 Tab ========== */}
        {tab === 'schedule' && (
          <div>
            {/* 日期导航 */}
            <div className="flex items-center justify-between mb-4">
              <button onClick={() => { const d = new Date(currentDate); d.setDate(d.getDate() - 7); setCurrentDate(d); }} className="p-2 hover:bg-slate-100 rounded-lg">
                <ChevronLeft size={18} />
              </button>
              <div className="flex gap-1">
                {weekDates.map(d => {
                  const isToday = d === today;
                  const dayNum = new Date(d).getDate();
                  const dayName = ['日', '一', '二', '三', '四', '五', '六'][new Date(d).getDay()];
                  const onLeave = showLeave && isConfirmedLeaveDay(leaves, teacherId, d);
                  return (
                    <button key={d} onClick={() => setCurrentDate(new Date(d))}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors
                        ${isToday ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
                    >
                      <div>{dayName}</div>
                      <div className="text-sm font-bold">{dayNum}</div>
                      {onLeave ? <div className={`text-[9px] leading-none ${isToday ? 'text-emerald-200' : 'text-emerald-600'}`}>休</div> : null}
                    </button>
                  );
                })}
              </div>
              <button onClick={() => { const d = new Date(currentDate); d.setDate(d.getDate() + 7); setCurrentDate(d); }} className="p-2 hover:bg-slate-100 rounded-lg">
                <ChevronRight size={18} />
              </button>
            </div>

            {showLeave && isConfirmedLeaveDay(leaves, teacherId, today) ? (
              <div className="mb-3 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-700">
                这一天已标记为休假
              </div>
            ) : null}

            {/* 添加排课按钮 */}
            <button onClick={() => setShowAddSchedule(true)}
              className="w-full mb-4 py-3 border-2 border-dashed border-slate-200 rounded-xl text-sm text-slate-400 hover:border-indigo-300 hover:text-indigo-500 transition-colors flex items-center justify-center gap-2">
              <Plus size={16} /> 添加排课
            </button>

            {/* 筛选栏 */}
            <div className="flex items-center gap-2 mb-4">
              <button onClick={() => setShowAllSchedules(!showAllSchedules)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${showAllSchedules ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                {showAllSchedules ? '📋 全部课程' : '📅 今日课程'}
              </button>
              <select className="px-2 py-1.5 bg-slate-50 border rounded-lg text-xs outline-none"
                value={filterCourseType} onChange={e => setFilterCourseType(e.target.value)}>
                <option value="all">全部类型</option>
                <option value="体验课">体验课</option>
                <option value="正式课">正式课</option>
              </select>
              <span className="text-xs text-slate-400 ml-auto">{filteredSchedules.length} 条</span>
            </div>

            {/* 课程列表 */}
            <div className="space-y-2">
              {filteredSchedules.length === 0 ? (
                <div className="text-center py-12 text-slate-400">
                  <Calendar size={48} className="mx-auto mb-3 text-slate-200" />
                  <p className="text-sm">{showAllSchedules ? '暂无课程安排' : '今天没有课程安排'}</p>
                </div>
              ) : (
                filteredSchedules.sort((a, b) => a.startTime.localeCompare(b.startTime)).map(s => (
                  <div key={s.id} className={`bg-white rounded-xl p-4 border shadow-sm transition-all ${s.checkedIn ? 'border-green-200 bg-green-50/30' : 'border-slate-200'}`}>
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">{s.startTime}-{s.endTime}</span>
                          <span className="font-medium text-sm">{s.studentName}</span>
                          <span className="text-xs text-slate-400">{s.course}</span>
                        </div>
                        <div className="flex items-center gap-2 mt-1 text-xs text-slate-500">
                          <Clock size={12} />
                          <span>{s.room || '未指定教室'}</span>
                          {s.note && <span className="text-amber-500">📌 {s.note}</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {s.checkedIn ? (
                          <span className="flex items-center gap-1 text-xs text-green-600 bg-green-50 px-2 py-1 rounded"><CheckCircle size={12} /> 已签到</span>
                        ) : (
                          <button onClick={() => handleCheckIn(s.id)}
                            className="text-xs text-indigo-600 bg-indigo-50 px-3 py-1.5 rounded-lg hover:bg-indigo-100 transition-colors">
                            签到上课
                          </button>
                        )}
                        <button onClick={async () => {
                          if (blockPreviewWrite()) return;
                          if (!confirm('确定删除此排课？')) return;
                          try {
                            const colRef = collection(db, `schedules_${storeId}`);
                            await deleteDoc(doc(colRef, s.id));
                            setAlertMsg('排课已删除');
                          } catch {}
                        }} className="text-xs bg-red-50 text-red-500 px-2 py-1 rounded hover:bg-red-100 transition-colors">
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* 添加排课弹窗 */}
            {showAddSchedule && (
              <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
                <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl">
                  <h3 className="font-bold text-slate-800 mb-4">添加排课</h3>
                  <form onSubmit={handleAddSchedule} className="space-y-3">
                    <div className="relative">
                      <input className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                        placeholder="搜索学生姓名..." value={studentSearch}
                        onChange={e => { setStudentSearch(e.target.value); setScheduleForm({ ...scheduleForm, studentId: '', studentName: '' }); }} />
                      {studentSearch && !scheduleForm.studentId && (
                        <div className="absolute z-10 top-full mt-1 left-0 right-0 bg-white border rounded-xl shadow-lg max-h-48 overflow-y-auto">
                          {students.filter(s => s.name.includes(studentSearch)).length === 0 ? (
                            <div className="p-3 text-xs text-slate-400">无匹配学生</div>
                          ) : (
                            students.filter(s => s.name.includes(studentSearch)).map(s => (
                              <button key={s.id} type="button"
                                onClick={() => {
                                  setScheduleForm({ ...scheduleForm, studentId: s.id, studentName: s.name });
                                  setStudentSearch(s.name);
                                }}
                                className="w-full text-left px-3 py-2 text-sm hover:bg-indigo-50 transition-colors">
                                {s.name} <span className="text-xs text-slate-400">（剩余{s.formalLessons}节）</span>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                    {scheduleForm.studentName && (
                      <div className="text-xs text-indigo-600 bg-indigo-50 px-3 py-1.5 rounded-lg">
                        ✅ 已选学生：{scheduleForm.studentName}
                      </div>
                    )}
                    <select className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm" required
                      value={scheduleForm.course}
                      onChange={e => setScheduleForm({ ...scheduleForm, course: e.target.value })}>
                      <option value="">选择课程</option>
                      <option value="声乐正式课">🎤 声乐正式课</option>
                      <option value="声乐体验课">🎤 声乐体验课</option>
                      <option value="钢琴正式课">🎹 钢琴正式课</option>
                      <option value="钢琴体验课">🎹 钢琴体验课</option>
                      <option value="吉他正式课">🎸 吉他正式课</option>
                      <option value="吉他体验课">🎸 吉他体验课</option>
                      <option value="架子鼓正式课">🥁 架子鼓正式课</option>
                      <option value="架子鼓体验课">🥁 架子鼓体验课</option>
                    </select>
                    <div className="grid grid-cols-2 gap-2">
                      <input type="time" className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" value={scheduleForm.startTime}
                        onChange={e => setScheduleForm({ ...scheduleForm, startTime: e.target.value })} />
                      <input type="time" className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" value={scheduleForm.endTime}
                        onChange={e => setScheduleForm({ ...scheduleForm, endTime: e.target.value })} />
                    </div>
                    <select className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm"
                      value={scheduleForm.room} onChange={e => setScheduleForm({ ...scheduleForm, room: e.target.value })}>
                      <option value="">选择教室</option>
                      <option value="主声乐教室">🎤 主声乐教室</option>
                      <option value="副声乐教室">🎤 副声乐教室</option>
                      <option value="架子鼓教室">🥁 架子鼓教室</option>
                    </select>
                    <input className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="备注（可选）"
                      value={scheduleForm.note} onChange={e => setScheduleForm({ ...scheduleForm, note: e.target.value })} />
                    <div className="flex gap-2 pt-2">
                      <button type="button" onClick={() => setShowAddSchedule(false)} className="flex-1 py-2 bg-slate-100 rounded-lg text-sm">取消</button>
                      <button type="submit" className="flex-1 py-2 bg-indigo-600 text-white rounded-lg text-sm">添加</button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'leave' && showLeave ? (
          <TeacherLeavePanel
            teacherId={teacherId}
            teacherName={teacherName}
            storeId={storeId as StoreId}
            leaves={leaves}
            onNotify={setAlertMsg}
          />
        ) : null}

        {/* ========== 学生 Tab ========== */}
        {tab === 'students' && (
          <div className="space-y-3">
            <div className="flex justify-between items-center gap-2">
              <span className="text-xs text-slate-400 shrink-0">{students.filter(s => s.name.includes(studentSearch) && studentMatchesCategory(enrollments, s.id, studentCategory)).length} 个学生</span>
              <input className="px-2 py-1 bg-slate-50 border rounded-lg text-xs outline-none w-32"
                placeholder="搜索学生..." value={studentSearch}
                onChange={e => setStudentSearch(e.target.value)} />
              <button onClick={() => setShowAddStudent(true)}
                className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-medium shrink-0">
                <Plus size={14} /> 添加学生
              </button>
            </div>
            <StudentCategoryFilter value={studentCategory} onChange={setStudentCategory} />
            {students.length === 0 ? (
              <div className="text-center py-12 text-slate-400">
                <Users size={48} className="mx-auto mb-3 text-slate-200" />
                <p className="text-sm">暂无学生，点击上方按钮添加</p>
              </div>
            ) : students.filter(s => s.name.includes(studentSearch) && studentMatchesCategory(enrollments, s.id, studentCategory)).length === 0 ? (
              <div className="text-center py-8 text-sm text-slate-400">没有符合筛选的学生</div>
            ) : (
              students.filter(s => s.name.includes(studentSearch) && studentMatchesCategory(enrollments, s.id, studentCategory)).map(stu => {
                const listed = sortedEnrollments(enrollments.filter(e => e.studentId === stu.id && (e.status === 'active' || e.status === 'completed')));
                return (
                  <div key={stu.id} className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-medium text-slate-800">{stu.name}</h3>
                        <div className="mt-1 text-xs text-slate-500">
                          <ArchiveGap stored={stu.formalLessons} computed={studentComputedRemaining(enrollments, lessons, stu.id)} />
                          {stu.giftedLessons > 0 && <span className="text-slate-500"> · 赠送档案 {stu.giftedLessons} 节</span>}
                        </div>
                      </div>
                      <button onClick={() => {
                        setEnrollForm({ ...enrollForm, studentId: stu.id, studentName: stu.name });
                        setShowAddEnrollment(true);
                      }} className="text-xs bg-purple-50 text-purple-600 px-2 py-1 rounded hover:bg-purple-100 shrink-0">
                        <Plus size={10} className="inline mr-0.5" />报名
                      </button>
                    </div>
                    {listed.length === 0 ? (
                      <div className="text-[10px] bg-slate-100 text-slate-400 px-1.5 py-0.5 rounded inline-block mt-2">未报名</div>
                    ) : (
                      <div className="mt-2 space-y-2">
                        {listed.map(e => (
                          <FormalPackageRow
                            key={e.id}
                            enrollment={e}
                            enrollments={enrollments}
                            lessons={lessons}
                            teacher={teacherProfile}
                            onDeductFormal={() => setShowDeduct({ studentId: stu.id, enrollmentId: e.id, studentName: stu.name, course: e.course, type: 'formal' })}
                            onDeductGifted={() => setShowDeduct({ studentId: stu.id, enrollmentId: e.id, studentName: stu.name, course: e.course, type: 'gifted' })}
                            extra={e.status === 'active' && e.isUnlimited ? (
                              <div className="mt-2 flex flex-wrap gap-1">
                                {(() => {
                                  const phase = unlimitedPhase(e, lessons);
                                  if (phase === 'half-pending') return <span className="text-[10px] bg-amber-100 text-amber-600 px-2 py-1 rounded">⏳ 过半申请审核中</span>;
                                  if (phase === 'close-pending') {
                                    return (
                                      <>
                                        <span className="text-[10px] bg-emerald-100 text-emerald-700 px-2 py-1 rounded">课时过半</span>
                                        <span className="text-[10px] bg-amber-100 text-amber-600 px-2 py-1 rounded">⏳ 结课申请审核中</span>
                                      </>
                                    );
                                  }
                                  if (phase === 'closed') return <span className="text-[10px] bg-slate-200 text-slate-600 px-2 py-1 rounded">已结课</span>;
                                  if (phase === 'half-done') {
                                    return (
                                      <>
                                        <span className="text-[10px] bg-emerald-100 text-emerald-700 px-2 py-1 rounded">课时过半</span>
                                        <button onClick={() => submitUnlimitedStage(e, 'close')} className="text-xs bg-rose-50 text-rose-600 px-2 py-1 rounded hover:bg-rose-100">申请结课</button>
                                      </>
                                    );
                                  }
                                  return <button onClick={() => submitUnlimitedStage(e, 'half')} className="text-xs bg-amber-50 text-amber-600 px-2 py-1 rounded hover:bg-amber-100">标记课程过半</button>;
                                })()}
                              </div>
                            ) : e.isUnlimited ? (
                              <div className="mt-1 text-[10px] text-slate-500">
                                {(unlimitedPhase(e, lessons) === 'half-done' || unlimitedPhase(e, lessons) === 'close-pending') && '课时过半'}
                                {unlimitedPhase(e, lessons) === 'closed' && '已结课'}
                              </div>
                            ) : null}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* ========== 消课记录 Tab ========== */}
        {tab === 'lessons' && (
          <div className="space-y-2" data-testid="teacher-lesson-list">
            {lessons.some(isRevokedLesson) && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 leading-5">
                有 {lessons.filter(isRevokedLesson).length} 节课已被店长撤回，标成「已撤回」。这和审核没通过的「已拒绝」不是一回事。课时已退回，不计入剩余课时和预估工资。
              </div>
            )}
            {preview && (
              <div data-testid="preview-banner" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 leading-5">
                本地预览，不会写入云端。按已通过消课，{preview.studentName} 剩余正式课时 {studentComputedRemaining(enrollments, lessons, preview.studentId)} 节（撤回前是 {preview.beforeRemaining} 节）。
              </div>
            )}
            {lessons.length === 0 ? (
              <div className="text-center py-12 text-slate-400">
                <BookOpen size={48} className="mx-auto mb-3 text-slate-200" />
                <p className="text-sm">暂无消课记录</p>
              </div>
            ) : (
              [...lessons].sort((a, b) => b.createdAt - a.createdAt).map(l => {
                // 实时重算课时费（不依赖 Firestore 存储的旧数据）
                const en = enrollments.find(e => e.id === l.enrollmentId);
                const correctAmount = (() => {
                  if (l.type === 'half' || l.type === 'close') {
                    if (tier.fixed && en) return calcUnlimitedHalfCommission(en.price, tier.rate);
                    return l.commissionAmount || 0;
                  }
                  if (l.type !== 'formal') return 0;
                  if (!en || en.formalLessons <= 0) return 0;
                  const eTotal = enrollments
                    .filter(e => e.commissionPeriod === en.commissionPeriod && e.teacherId === teacherId)
                    .reduce((s, e) => s + e.price, 0);
                  return calcLessonFee(en.price, commissionFor(eTotal).rate, en.formalLessons);
                })();
                const revoked = isRevokedLesson(l);
                return (
                <div key={l.id} data-testid={revoked ? 'teacher-revoked-lesson' : undefined} className={`rounded-xl p-3 border flex items-start justify-between gap-2 ${revoked ? 'bg-rose-50/60 border-rose-200' : 'bg-white border-slate-200'}`}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm">{l.studentName}</span>
                      <span className="text-xs text-slate-400">{l.course}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded ${lessonKindClass(l.type)}`}>
                        {lessonKindLabel(l.type)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">{formatDateDisplay(l.date)}</div>
                    {revoked && (
                      <div className="text-[11px] text-rose-700 mt-1 leading-5">
                        店长已撤回这节{l.type === 'gifted' ? '赠送课' : '正式课'}，已退回 1 节。
                        {l.studentName}剩余正式课时 {studentComputedRemaining(enrollments, lessons, l.studentId)} 节。老师端只可查看。
                      </div>
                    )}
                    <LessonPackageNote
                      lesson={l}
                      enrollment={en}
                      enrollments={enrollments}
                      lessons={lessons}
                      teacher={teacherProfile}
                      formulaFee={revoked ? 0 : correctAmount}
                    />
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!revoked && correctAmount > 0 && <span className="text-xs text-indigo-600">+{formatMoney(correctAmount)}</span>}
                    {revoked && <span className="text-[10px] text-rose-600">不计入提成</span>}
                    <LessonStatusBadge lesson={l} />
                  </div>
                </div>
              )})
            )}
          </div>
        )}

        {/* ========== 预估工资 Tab ========== */}
        {tab === 'salary' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-slate-700">当前考核周期</h2>
                <span className="text-xs text-slate-400 bg-slate-50 px-2 py-1 rounded">{period.label}</span>
              </div>
              <div className="grid grid-cols-2 gap-4 mb-4">
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-xs text-slate-500">周期营业额</div>
                  <div className="text-lg font-bold text-slate-800">{formatMoney(periodRevenue)}</div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-xs text-slate-500">{tier.fixed ? '提成比例' : '当前提成档位'}</div>
                  <div className="text-lg font-bold text-indigo-600">{commissionRateText(tier)}</div>
                  {tier.fixed && <div className="text-[10px] text-amber-600 mt-1">兼职固定，不随营业额变化</div>}
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
              <h2 className="text-sm font-bold text-slate-700 mb-3">预估薪资</h2>
              <div className="space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-500">底薪</span>
                  <span className="font-medium">{formatMoney(baseSalary)}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-500">课时提成（已审核/{periodLessons.length}节）</span>
                  <span className="font-medium text-indigo-600">{formatMoney(estimatedCommission)}</span>
                </div>
                <PayrollDeductionList items={periodAdjustments} />
                {closeCommission > 0 && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500">结课提成</span>
                    <span className="font-medium text-rose-600">{formatMoney(closeCommission)}</span>
                  </div>
                )}
                {socialInsurance > 0 && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500">社保（员工自付）</span>
                    <span className="font-medium text-red-500">-{formatMoney(socialInsurance)}</span>
                  </div>
                )}
                <hr className="border-slate-100" />
                <div className="flex items-center justify-between text-sm font-bold">
                  <span>预估应发</span>
                  <span className="text-lg text-indigo-700">{formatMoney(estimatedSalary)}</span>
                </div>
                <p className="text-[10px] text-slate-400 mt-1">* 最终以店长审核和15号结算为准</p>
              </div>
            </div>

            <button onClick={fixHistoricalFees} disabled={isFixing}
              className="w-full py-2.5 bg-indigo-600 text-white rounded-xl text-sm font-medium hover:bg-indigo-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2">
              {isFixing ? <><Loader2 size={14} className="animate-spin" /> 修复中...</> : <>🛠️ {tier.fixed ? '修复历史课时费（锁定兼职固定比例）' : '修复历史课时费（更新为当前档位）'}</>}
            </button>

            <div className="bg-amber-50 rounded-2xl p-4 border border-amber-100">
              <div className="flex items-start gap-2">
                <AlertCircle size={16} className="text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-medium text-amber-700">温馨提示</p>
                  <p className="text-xs text-amber-600 mt-1">
                    {tier.fixed
                      ? `兼职固定提成 ${tier.label}，不随周期营业额变化。消课记录需店长审核通过后才计入工资。`
                      : '当月营业额决定报名学生的提成锁率。消课记录需店长审核通过后才计入工资。'}
                    {baseSalary > 0 && ` 含底薪${formatMoney(baseSalary)}${socialInsurance > 0 ? `，扣除社保${formatMoney(socialInsurance)}` : ''}。`}
                    {tier.fixed && ' 兼职无底薪、不扣社保。'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* 操作提示 Toast */}
      {alertMsg && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[80] bg-green-600 text-white px-5 py-2.5 rounded-xl shadow-lg text-sm font-medium animate-bounce-in">
          {alertMsg}
        </div>
      )}
      {/* 消课确认弹窗 */}
      {showDeduct && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl">
            <h3 className="font-bold text-slate-800 mb-2">确认消课</h3>
            <div className="space-y-2 mb-4 text-sm">
              <p>学生：{showDeduct.studentName}</p>
              <p>类型：{showDeduct.type === 'formal' ? '正式课时' : '赠送课时'}</p>
              {(() => {
                const enrollment = enrollments.find(e => e.id === showDeduct.enrollmentId);
                if (!enrollment) return <p>课程：{showDeduct.course}</p>;
                const usage = packageUsage(enrollment, lessons);
                const quote = resolveTeacherCommission(teacherProfile, enrollments.filter(en => en.teacherId === teacherId && en.commissionPeriod === enrollment.commissionPeriod).reduce((s, en) => s + en.price, 0));
                const fee = showDeduct.type === 'formal' ? calcLessonFee(enrollment.price, quote.rate, enrollment.formalLessons) : 0;
                return (
                  <div className="bg-slate-50 rounded-xl p-3 text-xs text-slate-700 leading-5">
                    <div>{enrollmentDateLabel(enrollment.enrollmentDate)} · {enrollment.course}</div>
                    <div>锁定 {commissionRateText(quote)} · {enrollment.formalLessons}节套餐</div>
                    <div>剩余 {showDeduct.type === 'formal' ? usage.formalRemaining : usage.giftedRemaining} 节{fee > 0 ? ` · ${formatMoney(fee)}/节` : ''}</div>
                  </div>
                );
              })()}
            </div>
            {showDeduct.type === 'formal' && (
              <div className="bg-indigo-50 p-3 rounded-xl mb-4">
                <p className="text-xs text-indigo-700">本次消课将产生课时费提成，待店长审核后计入工资</p>
              </div>
            )}
            {showDeduct.type === 'gifted' && (
              <div className="bg-emerald-50 p-3 rounded-xl mb-4">
                <p className="text-xs text-emerald-700">赠送课时消课不计入提成</p>
              </div>
            )}
            <div className="flex gap-2">
              <button onClick={() => setShowDeduct(null)} className="flex-1 py-2 bg-slate-100 rounded-lg text-sm">取消</button>
              <button onClick={handleDeductLesson} className="flex-1 py-2 bg-indigo-600 text-white rounded-lg text-sm">确认消课</button>
            </div>
          </div>
        </div>
      )}
      {/* 报名弹窗 */}
      {showAddEnrollment && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-slate-800">新建报名</h3>
              <button onClick={() => setShowAddEnrollment(false)} className="text-slate-400">✕</button>
            </div>
            <form onSubmit={handleAddEnrollment} className="space-y-3">
              <div className="text-xs text-slate-500 bg-slate-50 px-3 py-2 rounded-lg">
                学生：{enrollForm.studentName} · 老师：{teacherName}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="课程名称" required
                  value={enrollForm.course} onChange={e => setEnrollForm({ ...enrollForm, course: e.target.value })} />
                <input type="number" className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="学费实收" required
                  value={enrollForm.price} onChange={e => setEnrollForm({ ...enrollForm, price: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="number" className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="正式课时" required
                  value={enrollForm.formalLessons} onChange={e => setEnrollForm({ ...enrollForm, formalLessons: e.target.value })} />
                <input type="number" className="px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="赠送课时"
                  value={enrollForm.giftedLessons} onChange={e => setEnrollForm({ ...enrollForm, giftedLessons: e.target.value })} />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={enrollForm.isUnlimited}
                  onChange={e => setEnrollForm({ ...enrollForm, isUnlimited: e.target.checked })} />
                无限课时（钢琴等）
              </label>
              {enrollForm.price && Number(enrollForm.price) > 0 && (
                <div className="bg-indigo-50 rounded-xl p-3 text-xs text-indigo-700">
                  {(() => {
                    const rev = enrollments.filter(en => en.teacherId === teacherId && en.enrollmentDate >= period.start && en.enrollmentDate <= period.end).reduce((s, e) => s + e.price, 0) + Number(enrollForm.price);
                    const quote = commissionFor(rev);
                    const p = Number(enrollForm.price);
                    const fl = Number(enrollForm.formalLessons);
                    return (
                      <>
                        {quote.fixed ? `兼职固定提成 ${quote.label}` : `当前周期营业额+本次 → 提成档位 ${quote.label}`}
                        {fl > 0 && <> · 每节课时费 {formatMoney((p * quote.rate) / fl)}</>}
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

      {/* 添加学生弹窗 */}
      {showAddStudent && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl">
            <h3 className="font-bold text-slate-800 mb-4">添加学生</h3>
            <form onSubmit={handleAddStudent} className="space-y-3">
              <input className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="学生姓名" required
                value={studentForm.name} onChange={e => setStudentForm({ ...studentForm, name: e.target.value })} />
              <input className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-sm" placeholder="手机号（选填）"
                value={studentForm.phone} onChange={e => setStudentForm({ ...studentForm, phone: e.target.value })} />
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
    </div>
  );
}
