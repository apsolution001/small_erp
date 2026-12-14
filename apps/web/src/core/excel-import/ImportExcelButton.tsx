import { IMPORT_TARGET_DEFINITIONS, type ImportTarget } from '@erp/shared';
import type { QueryKey } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Can } from '@/core/permissions/Can';
import { ImportExcelPanel } from './ImportExcelPanel';

/**
 * "Import from Excel" on a list page (masters, Opening Stock), shown only with the target's
 * `…import` permission (the API checks it again). After an import, every cache under `invalidate`
 * refreshes, so the list shows the new records.
 *
 *   <ImportExcelButton target="uom" invalidate={uomApi.keys.all} />
 */
export function ImportExcelButton({
  target,
  invalidate,
}: {
  target: ImportTarget;
  invalidate: QueryKey;
}) {
  const definition = IMPORT_TARGET_DEFINITIONS[target];
  const [open, setOpen] = useState(false);
  // A new key per opening, so every opening starts from an empty panel.
  const [session, setSession] = useState(0);

  return (
    <Can permission={definition.permission}>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setSession((current) => current + 1);
        }}
      >
        <DialogTrigger asChild>
          <Button variant="outline">
            <Upload />
            Import from Excel
          </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Import {definition.label} from Excel</DialogTitle>
            <DialogDescription>
              Download the template, fill it in, then choose the file. Every row is checked first;
              the import adds all rows or none.
            </DialogDescription>
          </DialogHeader>
          <ImportExcelPanel key={session} target={target} invalidate={invalidate} />
        </DialogContent>
      </Dialog>
    </Can>
  );
}
