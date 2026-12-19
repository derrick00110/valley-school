import { useEffect, useMemo, useState } from 'react';
import { PAGE_SIZE } from '../data/queries';

export function usePagedList<T>(items: T[], resetKey: string, pageSize = PAGE_SIZE) {
  const [visible, setVisible] = useState(pageSize);
  useEffect(() => { setVisible(pageSize); }, [resetKey, pageSize]);
  const shown = useMemo(() => items.slice(0, visible), [items, visible]);
  return {
    shown,
    visible,
    total: items.length,
    hasMore: visible < items.length,
    loadMore: () => setVisible(count => count + pageSize),
  };
}
