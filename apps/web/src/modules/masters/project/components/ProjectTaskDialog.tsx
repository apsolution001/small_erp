import { PROJECT_TASK_STATUSES, type ProjectTask } from '@erp/shared';
import { useState, type ReactNode } from 'react';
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
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { userOptions } from '../project.api';
import { useAddProjectTask, useUpdateProjectTask } from '../project-task.api';
import {
  EMPTY_TASK_VALUES,
  TASK_FORM_ERRORS,
  toTaskFormValues,
  toTaskRequest,
  type ProjectTaskFormValues,
} from '../project-task-form';

const STATUS_OPTIONS = recordOptions(PROJECT_TASK_STATUSES);

/**
 * Add (task `null`) or edit a task in a dialog. Wrap it in `<Can permission="projects.project.edit">`;
 * the API refuses without it either way.
 */
export function ProjectTaskDialog({
  projectId,
  task,
  trigger,
}: {
  projectId: string;
  task: ProjectTask | null;
  /** The button that opens the dialog. */
  trigger: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const add = useAddProjectTask(projectId);
  const update = useUpdateProjectTask(projectId);
  const save = task === null ? add : update;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (save.isPending) return;
        setOpen(next);
        if (!next) save.reset();
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{task === null ? 'Add task' : 'Edit task'}</DialogTitle>
          <DialogDescription>Who does what, and by when.</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from the task's saved values. */}
        <TaskForm
          initial={task === null ? EMPTY_TASK_VALUES : toTaskFormValues(task)}
          pending={save.isPending}
          error={save.isError ? serverFormErrors(save.error, TASK_FORM_ERRORS).form : null}
          submit={(values) =>
            task === null
              ? add.mutateAsync(toTaskRequest(values))
              : update.mutateAsync({ taskId: task.id, input: toTaskRequest(values) })
          }
          onDone={() => {
            setOpen(false);
            save.reset();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function TaskForm({
  initial,
  pending,
  error,
  submit,
  onDone,
}: {
  initial: ProjectTaskFormValues;
  pending: boolean;
  error: string | null;
  submit: (values: ProjectTaskFormValues) => Promise<unknown>;
  onDone: () => void;
}) {
  const form = useAppForm({
    defaultValues: initial,
    onSubmit: async ({ value, formApi }) => {
      try {
        await submit(value);
      } catch (caught) {
        applyServerFieldErrors(formApi, serverFormErrors(caught, TASK_FORM_ERRORS).fields);
        return;
      }
      onDone();
    },
  });

  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          <FormAlert message={error} />
          <form.AppField name="title">
            {(field) => <field.TextField label="Task" required />}
          </form.AppField>
          <form.AppField name="assigneeId">
            {(field) => (
              <field.ComboboxField
                label="Assigned to"
                source={userOptions}
                placeholder="Nobody yet"
                clearable
              />
            )}
          </form.AppField>
          <form.AppField name="dueDate">
            {(field) => <field.DateField label="Due date" />}
          </form.AppField>
          <form.AppField name="status">
            {(field) => <field.SelectField label="Status" options={STATUS_OPTIONS} required />}
          </form.AppField>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={pending}>
                Cancel
              </Button>
            </DialogClose>
            <form.SubmitButton label="Save task" pendingLabel="Saving…" />
          </DialogFooter>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  );
}
