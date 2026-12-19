// ===================== 类型定义 =====================

export type StoreId = 'dongguan' | 'chebei';
export type UserRole = 'teacher' | 'manager';
export type LessonType = 'formal' | 'gifted' | 'half' | 'close'; // half = 无限课时过半；close = 无限课时结课（后半段）
export type LessonStatus = 'pending' | 'approved' | 'rejected';
export type CourseType = 'fixed' | 'unlimited'; // 固定课时 / 无限课时(钢琴)
export type EmploymentType = 'fulltime' | 'parttime';

export interface Store {
  id: StoreId;
  name: string;
  shortName: string;
  baseSalary: number; // 底薪，0表示无
  socialInsurance: number; // 社保（员工自付，每月）
  color: string;
}

export interface Teacher {
  id: string;
  name: string;
  storeId: StoreId;
  role: 'teacher';
  /** 缺省视为全职。兼职不走营业额分档。 */
  employmentType?: EmploymentType;
  /** 兼职锁定提成，如 0.4。仅 employmentType 为 parttime 时生效。 */
  fixedCommissionRate?: number;
}

export interface Student {
  id: string;
  name: string;
  phone: string;
  storeId: StoreId;
  teacherId: string;
  formalLessons: number;   // 剩余正式课时
  giftedLessons: number;   // 剩余赠送课时
  totalFormal: number;     // 总正式课时（历史累计）
  note: string;
  createdAt: number;
}

export interface Enrollment {
  id: string;
  studentId: string;
  studentName: string;
  course: string;
  courseType: CourseType;
  price: number;            // 实收金额
  teacherId: string;
  storeId: StoreId;
  enrollmentDate: string;   // YYYY-MM-DD
  commissionPeriod: string; // 如 "2026-05" 表示5.15~6.15周期
  commissionRate: number;   // 报名时写入的比例。全职为当时档位；兼职为 fixedCommissionRate
  formalLessons: number;    // 该课程正式课时数
  giftedLessons: number;    // 该课程赠送课时数
  lessonsPerSession: number; // 每节课时费 = price * rate / formalLessons
  isUnlimited: boolean;     // 是否无限课时
  unlimitedHalfApproved: boolean; // 无限课时过半已确认。过半不是结课。
  /** 老师已提交过半，防止重复点击。审核结束后清掉。 */
  halfRequested?: boolean;
  /** 老师已提交结课，防止重复点击。审核结束后清掉。 */
  closeRequested?: boolean;
  status: 'active' | 'completed';
  createdAt: number;
  /**
   * 撤回课时时，若这份固定课时报名是已结课，会改回进行中，让退回的课时还能消。
   * 撤销撤回、且没有别的未恢复课时时，再改回 completed。
   */
  reopenedFrom?: 'completed';
}

export interface LessonRecord {
  id: string;
  studentId: string;
  studentName: string;
  enrollmentId: string;
  course: string;
  teacherId: string;
  storeId: StoreId;
  date: string;            // YYYY-MM-DD
  type: LessonType;
  commissionAmount: number; // 该节课产生的提成
  status: LessonStatus;
  approvedBy?: string;
  approvedAt?: number;
  createdAt: number;
  /** 同一次「撤回课时」的批次号。撤销撤回后清掉。 */
  revocationId?: string;
  revokedAt?: number;
}

/**
 * 某一考核周期的课时提成调整，存在 Firestore 集合 payroll_adjustments。
 * amount 为带符号金额：负数从该周期课时提成扣除，正数则加回。
 * 不回写消课或报名。删掉文档后，工资按剩下的记录重算。
 */
export interface PayrollAdjustment {
  id: string;
  teacherId: string;
  /** 方便人工核对。计算以 teacherId 为准。 */
  teacherName?: string;
  storeId: StoreId;
  /** "2026-11" 表示 2026-11-15（含）至 2026-12-15（不含）。 */
  period: string;
  /** 带符号。-79 表示扣 79 元。 */
  amount: number;
  note: string;
  createdAt?: number;
  /**
   * 撤回已发放课时时自动写入，关联被撤回的消课。
   * 手工扣款（例如 ye-2026-11-tang-jiayi）没有这个字段。
   */
  lessonIds?: string[];
  /** 与消课上的 revocationId 相同，用来整批撤销。手工扣款没有。 */
  revocationId?: string;
}

export interface CommissionPeriod {
  id: string;
  storeId: StoreId;
  teacherId: string;
  period: string;          // "2026-05" 表示5.15~6.15
  periodLabel: string;     // "5月15日 ~ 6月15日"
  // 营业额统计
  totalRevenue: number;
  tier: number;            // 1|2|3
  tierRate: number;        // 0.2|0.3|0.4
  // 提成汇总
  lessonCommissions: number;  // 课时提成总计
  halfCommissions: number;    // 无限课时过半提成
  totalCommission: number;    // 总提成
  baseSalary: number;         // 底薪
  totalPayable: number;       // 应发总计
  status: 'estimated' | 'finalized' | 'paid';
}

export interface ScheduleAppointment {
  id: string;
  studentId: string;
  studentName: string;
  course: string;
  teacherId: string;
  teacherName?: string;
  storeId: StoreId;
  date: string;
  startTime: string;
  endTime: string;
  room: string;
  note: string;
  checkedIn: boolean;     // 是否已上课
  lessonRecordId?: string; // 关联的消课记录
  createdAt: number;
}

export interface PeriodRevenue {
  teacherId: string;
  storeId: StoreId;
  period: string;
  enrollments: Enrollment[];
  totalRevenue: number;
  tier: number;
  tierRate: number;
}

/** 自主休假立即生效；额外休假（节假日等）需店长审批。不参与工资计算。 */
export type LeaveKind = 'self' | 'extra';
export type LeaveStatus = 'active' | 'pending' | 'approved' | 'rejected';

export interface LeaveRecord {
  id: string;
  teacherId: string;
  teacherName: string;
  storeId: StoreId;
  kind: LeaveKind;
  /** 自主休假为当天；额外申请为起始日。YYYY-MM-DD */
  date: string;
  /** 额外申请的结束日。单日申请与 date 相同。 */
  endDate?: string;
  /** 自然月 YYYY-MM，用于每月 4 天额度。 */
  month: string;
  reason?: string;
  status: LeaveStatus;
  createdAt: number;
  reviewedAt?: number;
  reviewedBy?: string;
}
