// 店长 / 老师共用的按需订阅。
// 默认只拉当期课时与排课；历史、其他门店、学生完整消课在需要时再加载。
// 查询全部是单字段条件，避免复合索引。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  onSnapshot,
  type Firestore,
  type Query,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';
import { STORES } from '../config';
import { PAYROLL_ADJUSTMENTS_COLLECTION, readPayrollAdjustment } from '../utils/payroll';
import { leaveCollection } from '../utils/leave';
import type {
  Enrollment,
  LeaveRecord,
  LessonRecord,
  PayrollAdjustment,
  ScheduleAppointment,
  StoreId,
  Student,
  Teacher,
} from '../types';
import { readCache, readLocalCacheSync, writeCache } from './localCache';
import {
  chunkIds,
  currentPeriodDateBounds,
  equalityQuery,
  periodDateQuery,
  storeCollection,
  studentIdInQuery,
} from './queries';
import type { Dispatch, SetStateAction } from 'react';

type Row = { id: string };

function mapDocs<T extends Row>(snap: { docs: { id: string; data: () => unknown }[] }, storeId?: string): T[] {
  return snap.docs.map(d => ({ id: d.id, ...(storeId ? { storeId } : {}), ...(d.data() as object) } as T));
}

function mergeByStoreKey<T extends { id: string; storeId?: string }>(groups: T[][]): T[] {
  const map = new Map<string, T>();
  for (const group of groups) {
    for (const item of group) map.set(`${item.storeId || ''}_${item.id}`, item);
  }
  return Array.from(map.values());
}

function mergeLessons(groups: LessonRecord[][]): LessonRecord[] {
  return mergeByStoreKey(groups);
}

export interface SchoolDataState {
  teachers: Teacher[];
  students: Student[];
  enrollments: Enrollment[];
  lessons: LessonRecord[];
  schedules: ScheduleAppointment[];
  leaves: LeaveRecord[];
  adjustments: PayrollAdjustment[];
  setTeachers: Dispatch<SetStateAction<Teacher[]>>;
  setStudents: Dispatch<SetStateAction<Student[]>>;
  setEnrollments: Dispatch<SetStateAction<Enrollment[]>>;
  setLessons: Dispatch<SetStateAction<LessonRecord[]>>;
  setSchedules: Dispatch<SetStateAction<ScheduleAppointment[]>>;
  setLeaves: Dispatch<SetStateAction<LeaveRecord[]>>;
  setAdjustments: Dispatch<SetStateAction<PayrollAdjustment[]>>;
  bootstrapping: boolean;
  refreshing: boolean;
  fromCache: boolean;
  historyLessonsReady: boolean;
  historySchedulesReady: boolean;
  studentLessonsReady: (studentId: string) => boolean;
  ensureStudentLessons: (studentIds: string[]) => void;
  loadedStores: string[];
}

interface ManagerOptions {
  enabled: boolean;
  storeIds: string[];
  fullLessons: boolean;
  fullSchedules: boolean;
  lessonStudentIds: string[];
}

interface TeacherOptions {
  enabled: boolean;
  teacherId: string;
  storeId: string;
  loadLeave: boolean;
}

function listenQuery<T extends Row>(
  q: Query,
  storeId: string | undefined,
  onRows: (rows: T[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  return onSnapshot(q, snap => {
    try { onRows(mapDocs<T>(snap, storeId)); }
    catch (e) { console.warn('snapshot map error', e); }
  }, err => {
    console.warn('listener failed', err);
    onError?.(err);
  });
}

export function useManagerSchoolData(options: ManagerOptions): SchoolDataState {
  const { enabled, storeIds, fullLessons, fullSchedules, lessonStudentIds } = options;
  const storeKey = storeIds.slice().sort().join(',');
  const studentKey = lessonStudentIds.slice().sort().join(',');

  const [teachers, setTeachers] = useState<Teacher[]>(() => readLocalCacheSync<Teacher[]>('teachers') ?? []);
  const [adjustments, setAdjustments] = useState<PayrollAdjustment[]>(() => readLocalCacheSync<PayrollAdjustment[]>('adjustments') ?? []);
  const [students, setStudents] = useState<Student[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [lessons, setLessons] = useState<LessonRecord[]>([]);
  const [schedules, setSchedules] = useState<ScheduleAppointment[]>([]);
  const [leaves, setLeaves] = useState<LeaveRecord[]>([]);
  const [fromCache, setFromCache] = useState(false);
  const [readyKeys, setReadyKeys] = useState<Set<string>>(new Set());
  const [historyLessonsReady, setHistoryLessonsReady] = useState(false);
  const [historySchedulesReady, setHistorySchedulesReady] = useState(false);
  const [loadedStudentIds, setLoadedStudentIds] = useState<Set<string>>(new Set());

  const lessonBuckets = useRef(new Map<string, LessonRecord[]>());
  const scheduleBuckets = useRef(new Map<string, ScheduleAppointment[]>());
  const studentBuckets = useRef(new Map<string, Student[]>());
  const enrollmentBuckets = useRef(new Map<string, Enrollment[]>());
  const leaveBuckets = useRef(new Map<string, LeaveRecord[]>());

  const markReady = useCallback((key: string) => {
    setReadyKeys(prev => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const publishLessons = useCallback(() => {
    setLessons(mergeLessons([...lessonBuckets.current.values()]));
  }, []);
  const publishSchedules = useCallback(() => {
    setSchedules(mergeByStoreKey([...scheduleBuckets.current.values()]));
  }, []);
  const publishStudents = useCallback(() => {
    setStudents(mergeByStoreKey([...studentBuckets.current.values()]));
  }, []);
  const publishEnrollments = useCallback(() => {
    setEnrollments(mergeByStoreKey([...enrollmentBuckets.current.values()]));
  }, []);
  const publishLeaves = useCallback(() => {
    setLeaves(mergeByStoreKey([...leaveBuckets.current.values()]));
  }, []);

  // 先用缓存铺满界面
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      const stores = storeKey ? storeKey.split(',') : [];
      const cachedTeachers = await readCache<Teacher[]>('teachers');
      const cachedAdjustments = await readCache<PayrollAdjustment[]>('adjustments');
      if (cancelled) return;
      if (cachedTeachers) { setTeachers(cachedTeachers); setFromCache(true); }
      if (cachedAdjustments) { setAdjustments(cachedAdjustments); setFromCache(true); }

      const studentGroups: Student[][] = [];
      const enrollmentGroups: Enrollment[][] = [];
      const lessonGroups: LessonRecord[][] = [];
      const scheduleGroups: ScheduleAppointment[][] = [];
      const leaveGroups: LeaveRecord[][] = [];
      for (const storeId of stores) {
        const [stu, en, lesFull, lesCur, schFull, schCur, lv] = await Promise.all([
          readCache<Student[]>(`students:${storeId}`),
          readCache<Enrollment[]>(`enrollments:${storeId}`),
          readCache<LessonRecord[]>(`lessons-full:${storeId}`),
          readCache<LessonRecord[]>(`lessons-current:${storeId}`),
          readCache<ScheduleAppointment[]>(`schedules-full:${storeId}`),
          readCache<ScheduleAppointment[]>(`schedules-current:${storeId}`),
          readCache<LeaveRecord[]>(`leaves:${storeId}`),
        ]);
        if (stu) studentGroups.push(stu);
        if (en) enrollmentGroups.push(en);
        if (fullLessons && lesFull) lessonGroups.push(lesFull);
        else if (lesCur) lessonGroups.push(lesCur);
        else if (lesFull) lessonGroups.push(lesFull);
        if (fullSchedules && schFull) scheduleGroups.push(schFull);
        else if (schCur) scheduleGroups.push(schCur);
        else if (schFull) scheduleGroups.push(schFull);
        if (lv) leaveGroups.push(lv);
      }
      if (cancelled) return;
      if (studentGroups.length) { setStudents(mergeByStoreKey(studentGroups)); setFromCache(true); }
      if (enrollmentGroups.length) { setEnrollments(mergeByStoreKey(enrollmentGroups)); setFromCache(true); }
      if (lessonGroups.length) { setLessons(mergeLessons(lessonGroups)); setFromCache(true); }
      if (scheduleGroups.length) { setSchedules(mergeByStoreKey(scheduleGroups)); setFromCache(true); }
      if (leaveGroups.length) { setLeaves(mergeByStoreKey(leaveGroups)); setFromCache(true); }
    })();
    return () => { cancelled = true; };
  }, [enabled, storeKey, fullLessons, fullSchedules]);

  useEffect(() => {
    if (!enabled || !db) return;
    const unsubs: Unsubscribe[] = [];
    const stores = (storeKey ? storeKey.split(',') : []) as StoreId[];
    const bounds = currentPeriodDateBounds();
    lessonBuckets.current = new Map();
    scheduleBuckets.current = new Map();
    studentBuckets.current = new Map();
    enrollmentBuckets.current = new Map();
    leaveBuckets.current = new Map();
    setHistoryLessonsReady(false);
    setHistorySchedulesReady(false);
    setLoadedStudentIds(new Set());
    setReadyKeys(new Set());

    unsubs.push(onSnapshot(collection(db, 'teachers'), snap => {
      const list = mapDocs<Teacher>(snap);
      setTeachers(list);
      void writeCache('teachers', list);
      markReady('teachers');
    }, err => { console.warn('teachers listener failed', err); markReady('teachers'); }));

    unsubs.push(onSnapshot(collection(db, PAYROLL_ADJUSTMENTS_COLLECTION), snap => {
      const list: PayrollAdjustment[] = [];
      snap.forEach(d => {
        const item = readPayrollAdjustment(d.id, d.data() as Record<string, unknown>);
        if (item) list.push(item);
      });
      setAdjustments(list);
      void writeCache('adjustments', list);
      markReady('adjustments');
    }, err => { console.warn('adjustments listener failed', err); markReady('adjustments'); }));

    for (const storeId of stores) {
      unsubs.push(listenQuery<Student>(storeCollection(db, 'students', storeId), storeId, rows => {
        studentBuckets.current.set(storeId, rows);
        publishStudents();
        void writeCache(`students:${storeId}`, rows);
        markReady(`students:${storeId}`);
      }, () => markReady(`students:${storeId}`)));

      unsubs.push(listenQuery<Enrollment>(storeCollection(db, 'enrollments', storeId), storeId, rows => {
        enrollmentBuckets.current.set(storeId, rows);
        publishEnrollments();
        void writeCache(`enrollments:${storeId}`, rows);
        markReady(`enrollments:${storeId}`);
      }, () => markReady(`enrollments:${storeId}`)));

      unsubs.push(listenQuery<LeaveRecord>(collection(db, leaveCollection(storeId)), storeId, rows => {
        leaveBuckets.current.set(storeId, rows);
        publishLeaves();
        void writeCache(`leaves:${storeId}`, rows);
        markReady(`leaves:${storeId}`);
      }, () => markReady(`leaves:${storeId}`)));

      const lessonCol = storeCollection(db, 'lessons', storeId);
      if (fullLessons) {
        unsubs.push(listenQuery<LessonRecord>(lessonCol, storeId, rows => {
          lessonBuckets.current.set(`${storeId}:full`, rows);
          publishLessons();
          void writeCache(`lessons-full:${storeId}`, rows);
          void writeCache(`lessons-current:${storeId}`, rows);
          setHistoryLessonsReady(true);
          markReady(`lessons:${storeId}`);
        }, () => { setHistoryLessonsReady(true); markReady(`lessons:${storeId}`); }));
      } else {
        const applyPartial = (bucket: string, rows: LessonRecord[], readyKey?: string) => {
          lessonBuckets.current.set(`${storeId}:${bucket}`, rows);
          publishLessons();
          if (readyKey) markReady(readyKey);
        };
        unsubs.push(listenQuery<LessonRecord>(periodDateQuery(lessonCol, bounds.start, bounds.end), storeId, rows => {
          applyPartial('period', rows, `lessons:${storeId}`);
          const merged = mergeLessons([
            rows,
            lessonBuckets.current.get(`${storeId}:pending`) || [],
            lessonBuckets.current.get(`${storeId}:half`) || [],
            lessonBuckets.current.get(`${storeId}:close`) || [],
          ]);
          void writeCache(`lessons-current:${storeId}`, merged);
        }, () => markReady(`lessons:${storeId}`)));
        unsubs.push(listenQuery<LessonRecord>(equalityQuery(lessonCol, 'status', 'pending'), storeId, rows => {
          applyPartial('pending', rows);
        }));
        unsubs.push(listenQuery<LessonRecord>(equalityQuery(lessonCol, 'type', 'half'), storeId, rows => {
          applyPartial('half', rows);
        }));
        unsubs.push(listenQuery<LessonRecord>(equalityQuery(lessonCol, 'type', 'close'), storeId, rows => {
          applyPartial('close', rows);
        }));
      }

      const scheduleCol = storeCollection(db, 'schedules', storeId);
      if (fullSchedules) {
        unsubs.push(listenQuery<ScheduleAppointment>(scheduleCol, storeId, rows => {
          scheduleBuckets.current.set(`${storeId}:full`, rows);
          publishSchedules();
          void writeCache(`schedules-full:${storeId}`, rows);
          void writeCache(`schedules-current:${storeId}`, rows);
          setHistorySchedulesReady(true);
          markReady(`schedules:${storeId}`);
        }, () => { setHistorySchedulesReady(true); markReady(`schedules:${storeId}`); }));
      } else {
        unsubs.push(listenQuery<ScheduleAppointment>(periodDateQuery(scheduleCol, bounds.start, bounds.end), storeId, rows => {
          scheduleBuckets.current.set(`${storeId}:period`, rows);
          publishSchedules();
          void writeCache(`schedules-current:${storeId}`, rows);
          markReady(`schedules:${storeId}`);
        }, () => markReady(`schedules:${storeId}`)));
      }
    }

    return () => unsubs.forEach(u => u());
  }, [enabled, storeKey, fullLessons, fullSchedules, markReady, publishLessons, publishSchedules, publishStudents, publishEnrollments, publishLeaves]);

  // 学生档案 / 消课详情需要该学生的全部历史课时，才能把剩余课时算准。
  useEffect(() => {
    if (!enabled || !db || fullLessons) return;
    const stores = (storeKey ? storeKey.split(',') : []) as StoreId[];
    const ids = studentKey ? studentKey.split(',').filter(Boolean) : [];
    if (ids.length === 0 || stores.length === 0) return;
    const unsubs: Unsubscribe[] = [];
    for (const storeId of stores) {
      for (const chunk of chunkIds(ids)) {
        const q = studentIdInQuery(storeCollection(db, 'lessons', storeId), chunk);
        if (!q) continue;
        const bucket = `${storeId}:students:${chunk.join('|')}`;
        unsubs.push(listenQuery<LessonRecord>(q, storeId, rows => {
          lessonBuckets.current.set(bucket, rows);
          publishLessons();
          setLoadedStudentIds(prev => {
            const next = new Set(prev);
            chunk.forEach(id => next.add(id));
            return next;
          });
        }));
      }
    }
    return () => unsubs.forEach(u => u());
  }, [enabled, storeKey, studentKey, fullLessons, publishLessons]);

  const required = useMemo(() => {
    const stores = storeKey ? storeKey.split(',') : [];
    return ['teachers', 'adjustments', ...stores.flatMap(id => [
      `students:${id}`, `enrollments:${id}`, `lessons:${id}`, `schedules:${id}`, `leaves:${id}`,
    ])];
  }, [storeKey]);

  const networkReady = required.every(key => readyKeys.has(key));
  const bootstrapping = enabled && !fromCache && !networkReady;
  const refreshing = enabled && fromCache && !networkReady;

  const ensureStudentLessons = useCallback((_studentIds: string[]) => {
    // 由 lessonStudentIds 驱动订阅；保留函数方便页面在打开详情时声明需要哪些学生。
  }, []);

  return {
    teachers, students, enrollments, lessons, schedules, leaves, adjustments,
    setTeachers, setStudents, setEnrollments, setLessons, setSchedules, setLeaves, setAdjustments,
    bootstrapping, refreshing, fromCache,
    historyLessonsReady: fullLessons && (historyLessonsReady || storeIds.every(id => readyKeys.has(`lessons:${id}`))),
    historySchedulesReady: fullSchedules ? historySchedulesReady : false,
    studentLessonsReady: (studentId: string) => fullLessons || loadedStudentIds.has(studentId),
    ensureStudentLessons,
    loadedStores: storeIds,
  };
}

export function useTeacherSchoolData(options: TeacherOptions): SchoolDataState {
  const { enabled, teacherId, storeId, loadLeave } = options;
  const [teachers, setTeachers] = useState<Teacher[]>(() => readLocalCacheSync<Teacher[]>('teachers') ?? []);
  const [adjustments, setAdjustments] = useState<PayrollAdjustment[]>(() => readLocalCacheSync<PayrollAdjustment[]>('adjustments') ?? []);
  const [students, setStudents] = useState<Student[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [lessons, setLessons] = useState<LessonRecord[]>([]);
  const [schedules, setSchedules] = useState<ScheduleAppointment[]>([]);
  const [leaves, setLeaves] = useState<LeaveRecord[]>([]);
  const [fromCache, setFromCache] = useState(false);
  const [readyKeys, setReadyKeys] = useState<Set<string>>(new Set());
  const lessonBuckets = useRef(new Map<string, LessonRecord[]>());
  const scheduleBuckets = useRef(new Map<string, ScheduleAppointment[]>());

  const markReady = useCallback((key: string) => {
    setReadyKeys(prev => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const publishLessons = useCallback(() => {
    setLessons(mergeLessons([...lessonBuckets.current.values()]));
  }, []);
  const publishSchedules = useCallback(() => {
    setSchedules(mergeByStoreKey([...scheduleBuckets.current.values()]));
  }, []);

  useEffect(() => {
    if (!enabled || !teacherId) return;
    let cancelled = false;
    (async () => {
      const [stu, en, lesFull, lesCur, schFull, schCur, lv, adj] = await Promise.all([
        readCache<Student[]>(`teacher-students:${storeId}:${teacherId}`),
        readCache<Enrollment[]>(`teacher-enrollments:${storeId}:${teacherId}`),
        readCache<LessonRecord[]>(`teacher-lessons-full:${storeId}:${teacherId}`),
        readCache<LessonRecord[]>(`teacher-lessons-current:${storeId}:${teacherId}`),
        readCache<ScheduleAppointment[]>(`teacher-schedules-full:${storeId}:${teacherId}`),
        readCache<ScheduleAppointment[]>(`teacher-schedules-current:${storeId}:${teacherId}`),
        readCache<LeaveRecord[]>(`teacher-leaves:${storeId}:${teacherId}`),
        readCache<PayrollAdjustment[]>('adjustments'),
      ]);
      if (cancelled) return;
      if (stu) { setStudents(stu); setFromCache(true); }
      if (en) { setEnrollments(en); setFromCache(true); }
      if (lesFull) { setLessons(lesFull); setFromCache(true); }
      else if (lesCur) { setLessons(lesCur); setFromCache(true); }
      if (schFull) { setSchedules(schFull); setFromCache(true); }
      else if (schCur) { setSchedules(schCur); setFromCache(true); }
      if (lv) { setLeaves(lv); setFromCache(true); }
      if (adj) {
        setAdjustments(adj.filter(item => item.teacherId === teacherId && item.storeId === storeId));
        setFromCache(true);
      }
    })();
    return () => { cancelled = true; };
  }, [enabled, teacherId, storeId]);

  useEffect(() => {
    if (!enabled || !db || !teacherId) return;
    const unsubs: Unsubscribe[] = [];
    lessonBuckets.current = new Map();
    scheduleBuckets.current = new Map();
    setReadyKeys(new Set());

    unsubs.push(listenQuery<Student>(equalityQuery(storeCollection(db, 'students', storeId), 'teacherId', teacherId), storeId, rows => {
      setStudents(rows);
      void writeCache(`teacher-students:${storeId}:${teacherId}`, rows);
      markReady('students');
    }, () => markReady('students')));

    unsubs.push(listenQuery<Enrollment>(equalityQuery(storeCollection(db, 'enrollments', storeId), 'teacherId', teacherId), storeId, rows => {
      setEnrollments(rows);
      void writeCache(`teacher-enrollments:${storeId}:${teacherId}`, rows);
      markReady('enrollments');
    }, () => markReady('enrollments')));

    // 老师只订阅自己的消课和排课（teacherId 单字段等值，不需要复合索引）。
    // 剩余课时、先进先出消课、签到都依赖该老师的完整消课历史，所以这里一次取齐；
    // 列表展示仍默认只显示当期，历史用「查看历史」展开。
    const lessonCol = storeCollection(db, 'lessons', storeId);
    unsubs.push(listenQuery<LessonRecord>(equalityQuery(lessonCol, 'teacherId', teacherId), storeId, rows => {
      lessonBuckets.current.set('full', rows);
      publishLessons();
      void writeCache(`teacher-lessons-full:${storeId}:${teacherId}`, rows);
      void writeCache(`teacher-lessons-current:${storeId}:${teacherId}`, rows);
      markReady('lessons');
    }, () => markReady('lessons')));

    const scheduleCol = storeCollection(db, 'schedules', storeId);
    unsubs.push(listenQuery<ScheduleAppointment>(equalityQuery(scheduleCol, 'teacherId', teacherId), storeId, rows => {
      scheduleBuckets.current.set('full', rows);
      publishSchedules();
      void writeCache(`teacher-schedules-full:${storeId}:${teacherId}`, rows);
      void writeCache(`teacher-schedules-current:${storeId}:${teacherId}`, rows);
      markReady('schedules');
    }, () => markReady('schedules')));

    unsubs.push(onSnapshot(equalityQuery(collection(db, PAYROLL_ADJUSTMENTS_COLLECTION), 'teacherId', teacherId), snap => {
      const list: PayrollAdjustment[] = [];
      snap.forEach(d => {
        const item = readPayrollAdjustment(d.id, d.data() as Record<string, unknown>);
        if (item && item.storeId === storeId) list.push(item);
      });
      setAdjustments(list);
      markReady('adjustments');
    }, err => { console.warn('payroll adjustments listener failed', err); markReady('adjustments'); }));

    if (loadLeave) {
      unsubs.push(listenQuery<LeaveRecord>(equalityQuery(collection(db, leaveCollection(storeId)), 'teacherId', teacherId), storeId, rows => {
        setLeaves(rows);
        void writeCache(`teacher-leaves:${storeId}:${teacherId}`, rows);
        markReady('leaves');
      }, () => markReady('leaves')));
    } else {
      markReady('leaves');
    }

    return () => unsubs.forEach(u => u());
  }, [enabled, teacherId, storeId, loadLeave, markReady, publishLessons, publishSchedules]);

  const required = ['students', 'enrollments', 'lessons', 'schedules', 'adjustments', 'leaves'];
  const networkReady = required.every(key => readyKeys.has(key));
  const bootstrapping = enabled && !fromCache && !networkReady;
  const refreshing = enabled && fromCache && !networkReady;

  return {
    teachers, students, enrollments, lessons, schedules, leaves, adjustments,
    setTeachers, setStudents, setEnrollments, setLessons, setSchedules, setLeaves, setAdjustments,
    bootstrapping, refreshing, fromCache,
    historyLessonsReady: readyKeys.has('lessons'),
    historySchedulesReady: readyKeys.has('schedules'),
    studentLessonsReady: () => readyKeys.has('lessons'),
    ensureStudentLessons: () => {},
    loadedStores: [storeId],
  };
}

export function storesForFilter(storeFilter: string): StoreId[] {
  if (storeFilter === 'all') return STORES.map(s => s.id);
  if (storeFilter === 'dongguan' || storeFilter === 'chebei') return [storeFilter];
  return [STORES[0].id];
}

export function readStoredStoreFilter(): string {
  try {
    const saved = localStorage.getItem('valley_store_filter');
    if (saved === 'all' || saved === 'dongguan' || saved === 'chebei') return saved;
  } catch { /* ignore */ }
  return 'dongguan';
}

export function writeStoredStoreFilter(storeFilter: string) {
  try { localStorage.setItem('valley_store_filter', storeFilter); } catch { /* ignore */ }
}

