import {
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_LISTED_ERRORS,
  IMPORT_MAX_ROWS,
  IMPORT_TARGET_DEFINITIONS,
  type ImportPreview,
  type ImportResult,
  type ImportTarget,
} from '@erp/shared';
import type { QueryKey } from '@tanstack/react-query';
import { CircleCheck, FileDown, FileSpreadsheet } from 'lucide-react';
import { useRef, type ChangeEvent } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DialogClose, DialogFooter } from '@/components/ui/dialog';
import { FieldError } from '@/components/ui/field';
import { FormAlert } from '@/core/forms/FormAlert';
import { IMPORT_ACCEPT, useImportTemplate } from './excel-import.api';
import { ImportErrorsTable } from './ImportErrorsTable';
import { toErrorRows, uploadErrorMessage } from './import-errors';
import { useImportFlow } from './use-import-flow';

const LIMITS = `Up to ${IMPORT_MAX_ROWS.toLocaleString('en-IN')} rows and ${String(
  IMPORT_MAX_FILE_BYTES / (1024 * 1024),
)} MB per file.`;

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-IN')} ${count === 1 ? one : many}`;
}

function PreviewSummary({ preview, version }: { preview: ImportPreview; version: number }) {
  if (preview.errorCount === 0) {
    return (
      <Alert>
        <CircleCheck />
        <AlertTitle>{plural(preview.rows, 'row')} ready to import</AlertTitle>
        <AlertDescription>Every row is valid. Import them all in one step.</AlertDescription>
      </Alert>
    );
  }
  const listed = preview.errors.length < preview.errorCount;
  return (
    <>
      <FormAlert
        message={`${plural(preview.invalidRows, 'row')} of ${plural(preview.rows, 'row')} ${
          preview.invalidRows === 1 ? 'has' : 'have'
        } errors (${plural(preview.errorCount, 'error')}). Nothing is imported until every error is fixed: correct the file and choose it again.${
          listed ? ` The first ${IMPORT_MAX_LISTED_ERRORS.toLocaleString('en-IN')} are listed.` : ''
        }`}
      />
      <ImportErrorsTable rows={toErrorRows(preview)} version={version} />
    </>
  );
}

function ImportDone({ result }: { result: ImportResult }) {
  const label = IMPORT_TARGET_DEFINITIONS[result.target].label;
  return (
    <Alert>
      <CircleCheck />
      <AlertTitle>
        Imported {result.imported.toLocaleString('en-IN')} {label}
      </AlertTitle>
      {result.documents.length > 0 && (
        <AlertDescription>Posted: {result.documents.join(', ')}</AlertDescription>
      )}
    </Alert>
  );
}

/** "Download template" and "Choose file" (the chosen file is checked at once). */
function FileActions({
  target,
  flow,
}: {
  target: ImportTarget;
  flow: ReturnType<typeof useImportFlow>;
}) {
  const template = useImportTemplate(target);
  const input = useRef<HTMLInputElement>(null);

  const onChoose = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    // Clear the picker, so choosing the same file again (after fixing it) checks it again.
    event.target.value = '';
    if (chosen !== undefined) flow.choose(chosen);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={template.isPending}
          onClick={() => {
            template.mutate();
          }}
        >
          <FileDown />
          {template.isPending ? 'Downloading…' : 'Download template'}
        </Button>
        <input
          ref={input}
          type="file"
          accept={IMPORT_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={onChoose}
        />
        <Button
          type="button"
          variant="outline"
          disabled={flow.checking || flow.importing}
          aria-describedby={flow.error === null ? undefined : 'excel-import-error'}
          onClick={() => input.current?.click()}
        >
          <FileSpreadsheet />
          {flow.checking ? 'Checking…' : (flow.file?.name ?? 'Choose file')}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{LIMITS}</p>
      {template.isError && <FormAlert message={uploadErrorMessage(template.error)} />}
    </>
  );
}

/**
 * The body of the "Import from Excel" dialog: download the template → choose the filled file (it
 * is checked at once, nothing is written) → read every error in the table, or import all rows.
 * A refused import (someone changed data meanwhile) shows its errors the same way.
 */
export function ImportExcelPanel({
  target,
  invalidate,
}: {
  target: ImportTarget;
  invalidate: QueryKey;
}) {
  const flow = useImportFlow(target, invalidate);
  const { checked, result, error, readyRows } = flow;

  return (
    <div className="flex flex-col gap-4">
      <FileActions target={target} flow={flow} />
      {error !== null && error !== '' && <FieldError id="excel-import-error">{error}</FieldError>}
      {checked && <PreviewSummary preview={checked.preview} version={checked.version} />}
      {result && <ImportDone result={result} />}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={flow.importing}>
            {result ? 'Close' : 'Cancel'}
          </Button>
        </DialogClose>
        <Button
          type="button"
          disabled={readyRows === null || flow.checking || flow.importing}
          onClick={flow.importFile}
        >
          {flow.importing
            ? 'Importing…'
            : readyRows === null
              ? 'Import'
              : `Import ${plural(readyRows, 'row')}`}
        </Button>
      </DialogFooter>
    </div>
  );
}
