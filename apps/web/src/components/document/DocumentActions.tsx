import type { PermissionKey } from '@erp/shared';
import { Ban, Pencil, Send, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Can } from '@/core/permissions/Can';
import { ConfirmActionButton } from './ConfirmActionButton';
import type { DocumentStatusKind } from './document-status';

/** Screens with the document life cycle: those whose permissions include `post`. */
export type DocumentScreen = PermissionKey extends infer P
  ? P extends `${infer S}.post`
    ? S
    : never
  : never;

function permission(screen: DocumentScreen, action: 'edit' | 'post' | 'cancel'): PermissionKey {
  return `${screen}.${action}` as PermissionKey;
}

export interface DocumentActionsProps {
  /** Permission screen, e.g. `purchase.order` (checks `.edit`, `.post`, `.cancel`). */
  readonly screen: DocumentScreen;
  /** Kind of the document's status: draft → Edit, Delete, Post; open / done → Cancel. */
  readonly kind: DocumentStatusKind;
  /** What the document is, lower case: "purchase order", "goods receipt". */
  readonly entity: string;
  /** Its number once posted (`POR-1226-0001`), else `null` (a draft). */
  readonly number: string | null;
  /** The Edit page. */
  readonly editTo: string;
  /** Where to go after Delete (the list). */
  readonly listTo: string;
  readonly onDelete: () => Promise<unknown>;
  readonly onPost: () => Promise<unknown>;
  readonly onCancel: () => Promise<unknown>;
  /** What posting does to this document, e.g. "Stock is added to the warehouse." */
  readonly postEffect?: ReactNode;
  /** What cancelling does, e.g. "The stock it added is taken out again." */
  readonly cancelEffect?: ReactNode;
  /** `true`: this posted document may still be edited, so Edit is shown next to Cancel. */
  readonly editPosted?: boolean;
  /**
   * What the Post dialog says about editing afterwards. Default: a posted document can't be edited.
   */
  readonly postedEditNote?: ReactNode;
}

/** Opens the Edit page. */
function EditButton({ to }: { to: string }) {
  return (
    <Button variant="outline" asChild>
      <Link to={to}>
        <Pencil />
        Edit
      </Link>
    </Button>
  );
}

/**
 * The life-cycle buttons of a document's View page, each behind its permission and a confirm dialog
 * that shows the server's refusal (`not_allowed`, `insufficient_stock` with the short lines …):
 *
 * - draft: Edit, Delete (`<screen>.edit`), Post (`<screen>.post`)
 * - open / done: Cancel (`<screen>.cancel`); the server decides whether it is still allowed. With
 *   `editPosted` also Edit (`<screen>.edit`)
 * - cancelled: nothing
 *
 *   <DocumentActions screen="purchase.order" kind={PO_KINDS[po.status]} entity="purchase order"
 *     number={po.number} editTo={paths.edit(po.id)} listTo={paths.list}
 *     onDelete={() => remove.mutateAsync()} onPost={() => post.mutateAsync()}
 *     onCancel={() => cancel.mutateAsync()} />
 */
export function DocumentActions({
  screen,
  kind,
  entity,
  number,
  editTo,
  listTo,
  onDelete,
  onPost,
  onCancel,
  postEffect,
  cancelEffect,
  editPosted = false,
  postedEditNote,
}: DocumentActionsProps) {
  const navigate = useNavigate();
  const name = number ?? `this draft ${entity}`;

  if (kind === 'cancelled') return null;

  if (kind !== 'draft') {
    return (
      <>
        {editPosted && (
          <Can permission={permission(screen, 'edit')}>
            <EditButton to={editTo} />
          </Can>
        )}
        <Can permission={permission(screen, 'cancel')}>
          <ConfirmActionButton
            destructive
            icon={<Ban />}
            texts={{
              action: 'Cancel document',
              pending: 'Cancelling…',
              title: `Cancel ${name}?`,
              description: (
                <>
                  {cancelEffect} A cancelled {entity} can&apos;t be changed or used again.
                </>
              ),
            }}
            onConfirm={onCancel}
          />
        </Can>
      </>
    );
  }

  return (
    <>
      <Can permission={permission(screen, 'edit')}>
        <ConfirmActionButton
          destructive
          icon={<Trash2 />}
          texts={{
            action: 'Delete',
            pending: 'Deleting…',
            title: `Delete ${name}?`,
            description: `The draft is removed for good. It has no number yet, so none is lost.`,
          }}
          onConfirm={async () => {
            await onDelete();
            await navigate(listTo, { replace: true });
          }}
        />
        <EditButton to={editTo} />
      </Can>
      <Can permission={permission(screen, 'post')}>
        <ConfirmActionButton
          icon={<Send />}
          texts={{
            action: 'Post',
            pending: 'Posting…',
            title: `Post ${name}?`,
            description: (
              <>
                It gets its number from the document date. {postEffect}{' '}
                {postedEditNote ?? (
                  <>A posted {entity} can&apos;t be edited; cancel it and make a new one instead.</>
                )}
              </>
            ),
          }}
          onConfirm={onPost}
        />
      </Can>
    </>
  );
}
