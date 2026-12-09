import { useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { stockShortages, type StockShortage } from './document-errors';
import { StockShortageList } from './StockShortageList';

export interface ConfirmTexts {
  /** Button and confirm label, e.g. "Post". */
  readonly action: string;
  /** While the server works, e.g. "Posting…". */
  readonly pending: string;
  readonly title: string;
  readonly description: ReactNode;
}

/**
 * A document action behind a confirm dialog (delete, post, cancel). The dialog stays open while the
 * server works and shows its refusal: the message (`not_allowed`, `insufficient_stock`,
 * `document_series_full` …) and, for a stock shortage, the lines short of stock.
 */
export function ConfirmActionButton({
  texts,
  destructive = false,
  icon,
  onConfirm,
}: {
  texts: ConfirmTexts;
  destructive?: boolean;
  icon?: ReactNode;
  /** Runs the action; rejects with the API error. Resolves when done (the dialog then closes). */
  onConfirm: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shortages, setShortages] = useState<StockShortage[]>([]);

  const confirm = async () => {
    setPending(true);
    setError(null);
    setShortages([]);
    try {
      await onConfirm();
      setOpen(false);
    } catch (caught) {
      setError(serverFormErrors(caught, { fields: [] }).form);
      setShortages(stockShortages(caught));
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (!next) {
          setError(null);
          setShortages([]);
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant={destructive ? 'destructive' : 'default'}>
          {icon}
          {texts.action}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{texts.title}</AlertDialogTitle>
          <AlertDialogDescription>{texts.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <FormAlert message={error} />
        <StockShortageList shortages={shortages} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Close</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? 'destructive' : 'default'}
            disabled={pending}
            onClick={(event) => {
              // Keep the dialog open until the server answered.
              event.preventDefault();
              void confirm();
            }}
          >
            {pending ? texts.pending : texts.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
