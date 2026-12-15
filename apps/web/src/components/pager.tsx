import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatNumber } from '@/lib/labels';
import type { PageMeta } from '@/lib/types';

export function Pager({ meta, onPage }: { meta: PageMeta; onPage: (page: number) => void }) {
  const { page, pageSize, total, totalPages } = meta;
  if (total === 0) return null;
  const first = (page - 1) * pageSize + 1;
  return (
    <div className="flex items-center justify-between gap-3 border-t px-5 py-3 text-xs text-muted-foreground">
      <span>
        {total >= first ? `${formatNumber(first)}–${formatNumber(Math.min(page * pageSize, total))} of ` : ''}
        {formatNumber(total)}
      </span>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(Math.min(page - 1, totalPages))}>
          <ChevronLeft /> Previous
        </Button>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          Next <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
