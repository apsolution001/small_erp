import { PLATFORM_EXPORT_ROUTES, type PlatformExport } from '@erp/shared';
import { useMutation } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import type { ListQueryParams } from '@/components/data-table/list-state';
import { Button } from '@/components/ui/button';
import { api } from '@/core/api/client';
import { saveFile } from '@/core/api/save-file';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';

/** Downloads every row of the list's current filters. `query` is the list query without paging. */
export function ExportExcelButton({
  list,
  query,
}: {
  list: PlatformExport;
  query: ListQueryParams;
}) {
  const download = useMutation({
    mutationFn: async () => {
      saveFile(await api.download(PLATFORM_EXPORT_ROUTES[list], `${list}.xlsx`, { query }));
    },
  });
  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        variant="outline"
        disabled={download.isPending}
        onClick={() => {
          download.mutate();
        }}
      >
        <Download />
        {download.isPending ? 'Exporting…' : 'Export Excel'}
      </Button>
      <FormAlert
        message={download.isError ? serverFormErrors(download.error, { fields: [] }).form : null}
      />
    </div>
  );
}
