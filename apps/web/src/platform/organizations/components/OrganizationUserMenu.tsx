import type { OrganizationUser } from '@erp/shared';
import { MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import {
  useOrganizationUserAction,
  useResetOrganizationUserPassword,
  type OrganizationUserAction,
} from '../organization-users.api';
import { TemporaryPasswordField } from './TemporaryPasswordField';

type Action = OrganizationUserAction | 'resetPassword';

interface ActionTexts {
  readonly action: string;
  readonly pending: string;
  readonly title: (name: string) => string;
  readonly description: string;
}

const TEXTS: Readonly<Record<Action, ActionTexts>> = {
  resetPassword: {
    action: 'Reset password',
    pending: 'Resetting…',
    title: (name) => `Reset the password of ${name}?`,
    description:
      'Their current password stops working and they are logged out everywhere. You get a temporary password to give them; they must change it at their next login.',
  },
  logout: {
    action: 'Log out everywhere',
    pending: 'Logging out…',
    title: (name) => `Log ${name} out everywhere?`,
    description: 'Every session of this user ends on every device. They can log in again.',
  },
  deactivate: {
    action: 'Deactivate',
    pending: 'Deactivating…',
    title: (name) => `Deactivate ${name}?`,
    description:
      'They can no longer log in, and every session of theirs ends. This frees one seat. You can activate them again at any time.',
  },
  activate: {
    action: 'Activate',
    pending: 'Activating…',
    title: (name) => `Activate ${name}?`,
    description: 'They can log in again with their current password. This uses one seat.',
  },
};

const ACTIVE_USER: readonly Action[] = ['resetPassword', 'logout', 'deactivate'];
const INACTIVE_USER: readonly Action[] = ['resetPassword', 'activate'];

/**
 * The actions on one user of an organization, each behind a confirm dialog that stays open while
 * the server works and shows its refusal (last active Admin, no free seat). After a reset the same
 * dialog shows the temporary password once; only its button or Escape closes it.
 */
export function OrganizationUserMenu({
  organizationId,
  user,
}: {
  organizationId: string;
  user: OrganizationUser;
}) {
  const [open, setOpen] = useState(false);
  // This and the answers are kept until the next action, so the text does not change while closing.
  const [chosen, setChosen] = useState<Action>('logout');
  const act = useOrganizationUserAction(organizationId, user.id);
  const reset = useResetOrganizationUserPassword(organizationId, user.id);
  const pending = act.isPending || reset.isPending;
  const error = act.error ?? reset.error;
  const texts = TEXTS[chosen];

  const start = (action: Action) => {
    act.reset();
    reset.reset();
    setChosen(action);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
  };
  const confirm = () => {
    if (chosen === 'resetPassword') reset.mutate();
    else act.mutate(chosen, { onSuccess: close });
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${user.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            {(user.isActive ? ACTIVE_USER : INACTIVE_USER).map((action) => (
              <DropdownMenuItem
                key={action}
                variant={action === 'deactivate' ? 'destructive' : 'default'}
                onSelect={() => {
                  start(action);
                }}
              >
                {TEXTS[action].action}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !pending) close();
        }}
      >
        <AlertDialogContent>
          {reset.data === undefined ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{texts.title(user.name)}</AlertDialogTitle>
                <AlertDialogDescription>{texts.description}</AlertDialogDescription>
              </AlertDialogHeader>
              <FormAlert
                message={error === null ? null : serverFormErrors(error, { fields: [] }).form}
              />
              <AlertDialogFooter>
                <AlertDialogCancel disabled={pending}>Close</AlertDialogCancel>
                <AlertDialogAction
                  variant={chosen === 'deactivate' ? 'destructive' : 'default'}
                  disabled={pending}
                  onClick={(event) => {
                    // Keep the dialog open until the server answered.
                    event.preventDefault();
                    confirm();
                  }}
                >
                  {pending ? texts.pending : texts.action}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>New password for {user.name}</AlertDialogTitle>
                <AlertDialogDescription>
                  {user.isActive
                    ? `Login email: ${reset.data.email}`
                    : `Login email: ${reset.data.email}. This user is inactive: activate them before they can log in.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <TemporaryPasswordField password={reset.data.temporaryPassword} />
              <AlertDialogFooter>
                <AlertDialogAction>Done</AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
