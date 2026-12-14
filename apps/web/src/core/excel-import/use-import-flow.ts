import type { ImportPreview, ImportResult, ImportTarget } from '@erp/shared';
import type { QueryKey } from '@tanstack/react-query';
import { useState } from 'react';
import { useCommitImport, usePreviewImport } from './excel-import.api';
import { refusedPreview, uploadErrorMessage } from './import-errors';

/** A preview on screen; `version` changes with every new one (the error table restarts). */
export interface CheckedFile {
  readonly preview: ImportPreview;
  readonly version: number;
}

/**
 * The steps of one Excel import: choose a file (checked at once, nothing written) → import it
 * (the same file is sent again). A refused import (data changed meanwhile) becomes the new preview.
 */
export function useImportFlow(target: ImportTarget, invalidate: QueryKey) {
  const preview = usePreviewImport(target);
  const commit = useCommitImport(target, invalidate);
  const [file, setFile] = useState<File | null>(null);
  const [checked, setChecked] = useState<CheckedFile | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const show = (next: ImportPreview) => {
    setChecked((current) => ({ preview: next, version: (current?.version ?? 0) + 1 }));
  };

  const choose = (chosen: File) => {
    setFile(chosen);
    setChecked(null);
    setResult(null);
    setError(null);
    preview.mutate(chosen, {
      onSuccess: show,
      onError: (caught) => {
        setError(uploadErrorMessage(caught));
      },
    });
  };

  const importFile = () => {
    if (file === null) return;
    setError(null);
    commit.mutate(file, {
      onSuccess: (done) => {
        setResult(done);
        setChecked(null);
        setFile(null);
      },
      onError: (caught) => {
        const refused = refusedPreview(caught);
        if (refused) show(refused);
        else setError(uploadErrorMessage(caught));
      },
    });
  };

  /** Rows ready to import: a file whose last check found no error. */
  const readyRows =
    file !== null && checked !== null && checked.preview.errorCount === 0
      ? checked.preview.rows
      : null;

  return {
    file,
    checked,
    result,
    error,
    readyRows,
    checking: preview.isPending,
    importing: commit.isPending,
    choose,
    importFile,
  };
}
