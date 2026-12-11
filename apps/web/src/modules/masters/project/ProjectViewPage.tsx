import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { ActiveToggleButton } from '@/core/active-status/ActiveToggleButton';
import { Can } from '@/core/permissions';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { DetailList, type DetailListItem } from '@/core/page/DetailList';
import { projectApi, projectPaths } from './project.api';

export function ProjectViewPage() {
  const id = useRecordId();
  const navigate = useNavigate();
  const query = projectApi.useRecord(id);
  const toggleActive = projectApi.useToggleActive(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={projectPaths.list}
        backLabel="All projects"
      />
    );
  }

  const project = query.data;
  const done = project.tasks?.filter((t) => t.status === 'DONE').length ?? 0;
  const total = project.tasks?.length ?? 0;
  const percentComplete = total > 0 ? Math.round((done / total) * 100) : 0;

  const details: DetailListItem[] = [
    { label: 'Code', value: project.code },
    { label: 'Name', value: project.name },
    { label: 'Customer', value: project.customer ? `${project.customer.name}` : '—' },
    { label: 'Status', value: project.status },
    { label: 'Start date', value: project.startDate || '—' },
    { label: 'Target end date', value: project.targetEndDate || '—' },
    { label: 'Actual end date', value: project.actualEndDate || '—' },
    { label: 'Owner', value: project.owner?.name || '—' },
    { label: 'Value', value: project.value || '—' },
    { label: 'Description', value: project.description || '—' },
    { label: 'Progress', value: `${done}/${total} tasks complete (${percentComplete}%)` },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <PageHeader title={project.code} />
          <ActiveBadge isActive={project.isActive} />
        </div>
        <div className="flex gap-2">
          <Can permission="masters.project.edit">
            <Button
              variant="outline"
              onClick={() => navigate(projectPaths.edit(project.id))}
            >
              Edit
            </Button>
          </Can>
          <Can permission="masters.project.deactivate">
            <ActiveToggleButton
              isActive={project.isActive}
              onToggle={() => toggleActive.mutate({ isActive: !project.isActive })}
              loading={toggleActive.isPending}
            />
          </Can>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Project details</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList items={details} />
        </CardContent>
      </Card>

      {project.tasks && project.tasks.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Tasks</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-2">
              {project.tasks.map((task) => (
                <div key={task.id} className="flex items-center justify-between border-b pb-2">
                  <div className="flex flex-col">
                    <span className="font-medium">{task.title}</span>
                    {task.dueDate && (
                      <span className="text-sm text-gray-500">Due: {task.dueDate}</span>
                    )}
                  </div>
                  <span
                    className={`inline-block px-2 py-1 text-sm rounded ${
                      task.status === 'DONE'
                        ? 'bg-green-100 text-green-800'
                        : 'bg-yellow-100 text-yellow-800'
                    }`}
                  >
                    {task.status}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
