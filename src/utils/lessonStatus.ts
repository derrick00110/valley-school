// 撤回的课在库里仍是 status: rejected，但带 revocationId。
// 界面上要和普通「已拒绝」（审核没通过、从未扣过课时）分开，避免店长找不到恢复入口。

export type LessonListFilter = 'all' | 'pending' | 'approved' | 'rejected' | 'revoked';

export function isRevokedLesson(lesson: { status?: string; revocationId?: string | null } | null | undefined): boolean {
  return Boolean(lesson && lesson.status === 'rejected' && lesson.revocationId);
}

/** 消课记录上给老师和店长看的状态。已撤回不是已拒绝。 */
export function lessonReviewLabel(lesson: { status?: string; revocationId?: string | null }): string {
  if (isRevokedLesson(lesson)) return '已撤回';
  if (lesson.status === 'approved') return '已通过';
  if (lesson.status === 'pending') return '待审核';
  if (lesson.status === 'rejected') return '已拒绝';
  return '未知';
}

/**
 * 消课列表的状态筛选。
 * 「已拒绝」只看审核没通过、没有撤回标记的课。
 * 「已撤回」只看店长撤回的课，方便直接点恢复。
 */
export function lessonMatchesStatusFilter(
  lesson: { status?: string; revocationId?: string | null },
  filter: string,
): boolean {
  if (filter === 'all' || filter === '') return true;
  if (filter === 'revoked') return isRevokedLesson(lesson);
  if (filter === 'rejected') return lesson.status === 'rejected' && !lesson.revocationId;
  return lesson.status === filter;
}
