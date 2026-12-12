import { CheckCircle, XCircle } from 'lucide-react';
import { isRevokedLesson, lessonReviewLabel } from '../utils/lessonStatus';

export default function LessonStatusBadge({
  lesson,
}: {
  lesson: { status?: string; revocationId?: string | null };
}) {
  const label = lessonReviewLabel(lesson);
  if (isRevokedLesson(lesson)) {
    return (
      <span data-testid="lesson-status-revoked" className="text-[10px] bg-rose-100 text-rose-700 border border-rose-200 px-2 py-0.5 rounded font-semibold whitespace-nowrap">
        {label}
      </span>
    );
  }
  if (lesson.status === 'pending') {
    return <span className="text-[10px] bg-amber-50 text-amber-600 px-2 py-0.5 rounded whitespace-nowrap">{label}</span>;
  }
  if (lesson.status === 'approved') {
    return (
      <span className="text-[10px] bg-green-50 text-green-600 px-2 py-0.5 rounded whitespace-nowrap">
        <CheckCircle size={10} className="inline" /> {label}
      </span>
    );
  }
  return (
    <span data-testid="lesson-status-rejected" className="text-[10px] bg-red-50 text-red-600 px-2 py-0.5 rounded whitespace-nowrap">
      <XCircle size={10} className="inline" /> {label}
    </span>
  );
}
