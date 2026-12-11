import type { Project, ProjectTask } from '@erp/shared';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ConfirmActionButton } from '@/components/document/ConfirmActionButton';
import { formatDate } from '@/components/document/document-format';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { Can } from '@/core/permissions/Can';
import { usePermission } from '@/core/permissions/use-permission';
import { progressText } from '../project-display';
import { useDeleteProjectTask, useProjectTasks, useUpdateProjectTask } from '../project-task.api';
import { toggledTaskRequest } from '../project-task-form';
import { ProjectTaskDialog } from './ProjectTaskDialog';

/**
 * The task list of a project's View page: tick a task done (or open again), add, edit and delete.
 * Changing tasks needs `projects.project.edit`; without it the list is read-only.
 */
export function ProjectTasksCard({ project }: { project: Project }) {
  const tasks = useProjectTasks(project.id);
  const toggle = useUpdateProjectTask(project.id);
  const canEdit = usePermission('projects.project.edit');
  const items = tasks.data?.items ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Tasks</CardTitle>
        <CardDescription>{progressText(project)}</CardDescription>
        <Can permission="projects.project.edit">
          <CardAction>
            <ProjectTaskDialog
              projectId={project.id}
              task={null}
              trigger={
                <Button variant="outline">
                  <Plus />
                  Add task
                </Button>
              }
            />
          </CardAction>
        </Can>
      </CardHeader>
      <CardContent>
        <FormAlert
          message={
            tasks.isError
              ? serverFormErrors(tasks.error, { fields: [] }).form
              : toggle.isError
                ? serverFormErrors(toggle.error, { fields: [] }).form
                : null
          }
        />
        {tasks.isPending ? (
          <p className="text-muted-foreground">Loading tasks…</p>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground">No tasks yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Done</TableHead>
                <TableHead>Task</TableHead>
                <TableHead>Assigned to</TableHead>
                <TableHead>Due</TableHead>
                {canEdit ? <TableHead>Actions</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((task) => (
                <TaskRow
                  key={task.id}
                  projectId={project.id}
                  task={task}
                  canEdit={canEdit}
                  toggling={toggle.isPending && toggle.variables.taskId === task.id}
                  onToggle={(done) => {
                    toggle.mutate({ taskId: task.id, input: toggledTaskRequest(task, done) });
                  }}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function TaskRow({
  projectId,
  task,
  canEdit,
  toggling,
  onToggle,
}: {
  projectId: string;
  task: ProjectTask;
  canEdit: boolean;
  toggling: boolean;
  onToggle: (done: boolean) => void;
}) {
  const remove = useDeleteProjectTask(projectId);

  return (
    <TableRow>
      <TableCell>
        <Checkbox
          checked={task.status === 'DONE'}
          disabled={!canEdit || toggling}
          aria-label={`${task.title} done`}
          onCheckedChange={(checked) => {
            onToggle(checked === true);
          }}
        />
      </TableCell>
      <TableCell>{task.title}</TableCell>
      <TableCell>{task.assignee?.name ?? '—'}</TableCell>
      <TableCell>{task.dueDate === null ? '—' : formatDate(task.dueDate)}</TableCell>
      {canEdit ? (
        <TableCell>
          <div className="flex gap-2">
            <ProjectTaskDialog
              projectId={projectId}
              task={task}
              trigger={
                <Button variant="ghost" size="icon" aria-label={`Edit ${task.title}`}>
                  <Pencil />
                </Button>
              }
            />
            <ConfirmActionButton
              destructive
              icon={<Trash2 />}
              texts={{
                action: 'Delete',
                pending: 'Deleting…',
                title: `Delete task “${task.title}”?`,
                description: 'The task is removed from this project. This cannot be undone.',
              }}
              onConfirm={() => remove.mutateAsync(task.id)}
            />
          </div>
        </TableCell>
      ) : null}
    </TableRow>
  );
}
