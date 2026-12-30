import {
  indiaToday,
  isInvoiceOverdue,
  type InvoiceEmail,
  type InvoiceEmailKind,
  type SalesInvoice,
} from '@erp/shared';
import { BellRing, Mail, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { FieldGroup } from '@/components/ui/field';
import { Skeleton } from '@/components/ui/skeleton';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { Can } from '@/core/permissions/Can';
import {
  SENT_EMAILS_PATH,
  useInvoiceEmailDefaults,
  useSendInvoiceEmail,
} from './invoice-email.api';

const ERRORS: ServerFormErrorOptions = { fields: ['toEmail'] };

interface EmailWords {
  icon: LucideIcon;
  button: string;
  title: (number: string) => string;
  description: string;
  queued: (number: string) => string;
}

const WORDS: Readonly<Record<InvoiceEmailKind, EmailWords>> = {
  INVOICE: {
    icon: Mail,
    button: 'Send email',
    title: (number) => `Email invoice ${number}`,
    description: 'The invoice PDF is attached to the email.',
    queued: (number) => `Invoice ${number} is on its way`,
  },
  REMINDER: {
    icon: BellRing,
    button: 'Send reminder',
    title: (number) => `Payment reminder for invoice ${number}`,
    description: 'The email shows the balance due. The invoice PDF is attached.',
    queued: (number) => `The reminder for invoice ${number} is on its way`,
  },
};

type EmailedInvoice = Pick<SalesInvoice, 'id' | 'number'>;

/**
 * "Send email" on a posted invoice's View page: mails the invoice PDF to the customer. The form
 * starts with the customer's saved address and the user may type another. Nothing without the print
 * permission, or on a draft or cancelled invoice; the API checks both too.
 */
export function SendInvoiceEmailDialog({
  invoice,
}: {
  invoice: Pick<SalesInvoice, 'id' | 'number' | 'status'>;
}) {
  return invoice.status === 'POSTED' ? <EmailDialog invoice={invoice} kind="INVOICE" /> : null;
}

/** "Send reminder" on an overdue invoice: the same form, with a payment reminder as the email. */
export function SendPaymentReminderDialog({
  invoice,
}: {
  invoice: Pick<SalesInvoice, 'id' | 'number' | 'status' | 'documentDate' | 'dueDate' | 'balance'>;
}) {
  const [today] = useState(() => indiaToday(new Date()));
  return isInvoiceOverdue(invoice, today) ? (
    <EmailDialog invoice={invoice} kind="REMINDER" />
  ) : null;
}

function EmailDialog({ invoice, kind }: { invoice: EmailedInvoice; kind: InvoiceEmailKind }) {
  const [open, setOpen] = useState(false);
  const { icon: Icon, button } = WORDS[kind];

  return (
    <Can permission="sales.invoice.print">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="outline">
            <Icon />
            {button}
          </Button>
        </DialogTrigger>
        <DialogContent>
          {/* Mounted only while open, so every opening starts afresh. */}
          <SendInvoiceEmail invoiceId={invoice.id} number={invoice.number ?? ''} kind={kind} />
        </DialogContent>
      </Dialog>
    </Can>
  );
}

function SendInvoiceEmail({
  invoiceId,
  number,
  kind,
}: {
  invoiceId: string;
  number: string;
  kind: InvoiceEmailKind;
}) {
  const defaults = useInvoiceEmailDefaults(invoiceId);
  const [queued, setQueued] = useState<InvoiceEmail | null>(null);

  if (queued !== null) return <EmailQueued email={queued} />;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{WORDS[kind].title(number)}</DialogTitle>
        <DialogDescription>{WORDS[kind].description}</DialogDescription>
      </DialogHeader>
      {defaults.isPending && <Skeleton className="h-9 w-full" />}
      {defaults.isError && (
        <FormAlert message={serverFormErrors(defaults.error, { fields: [] }).form} />
      )}
      {defaults.data !== undefined && (
        <SendInvoiceEmailForm
          invoiceId={invoiceId}
          kind={kind}
          savedEmail={defaults.data.toEmail}
          onQueued={setQueued}
        />
      )}
    </>
  );
}

function SendInvoiceEmailForm({
  invoiceId,
  kind,
  savedEmail,
  onQueued,
}: {
  invoiceId: string;
  kind: InvoiceEmailKind;
  savedEmail: string | null;
  onQueued: (email: InvoiceEmail) => void;
}) {
  const send = useSendInvoiceEmail(invoiceId);
  const form = useAppForm({
    defaultValues: { toEmail: savedEmail ?? '' },
    onSubmit: async ({ value, formApi }) => {
      try {
        onQueued(await send.mutateAsync({ ...value, kind }));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
      }
    },
  });

  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          <FormAlert message={send.isError ? serverFormErrors(send.error, ERRORS).form : null} />
          <form.AppField name="toEmail">
            {(field) => (
              <field.TextField
                label="Email address"
                type="email"
                required
                description={
                  savedEmail === null
                    ? 'This customer has no saved email address. Type one for this email.'
                    : "The customer's saved address. A change here is for this email only."
                }
              />
            )}
          </form.AppField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={send.isPending}>
                Cancel
              </Button>
            </DialogClose>
            <form.SubmitButton label={WORDS[kind].button} pendingLabel="Sending…" />
          </DialogFooter>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  );
}

/** The email leaves in the background, so this never claims that it has arrived. */
function EmailQueued({ email }: { email: InvoiceEmail }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{WORDS[email.kind].queued(email.invoice.number)}</DialogTitle>
        <DialogDescription>
          The email to {email.toEmail} goes out within a few minutes. Sent emails shows when it was
          sent, or why it failed.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Can permission="sales.invoice.view">
          <Button asChild variant="outline">
            <Link to={SENT_EMAILS_PATH}>Sent emails</Link>
          </Button>
        </Can>
        <DialogClose asChild>
          <Button>Close</Button>
        </DialogClose>
      </DialogFooter>
    </>
  );
}
