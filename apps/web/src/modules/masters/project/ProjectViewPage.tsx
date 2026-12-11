import type { Project } from '@erp/shared';
import { Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatDate } from '@/components/document/document-format';
import { ActiveBadge } from '@/core/active-status/ActiveBadge';
import { ActiveToggleButton } from '@/core/active-status/ActiveToggleButton';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { Can } from '@/core/permissions/Can';
import { customerPaths } from '../customer/customer.api';
import { ProjectStatusBadge } from './components/ProjectStatusBadge';
import { ProjectTasksCard } from './components/ProjectTasksCard';
import { projectApi, projectPaths } from './project.api';
import { progressText } from './project-display';

/** The customer, linked to its page for users who may open it. */
function CustomerLink({ customer }: { customer: NonNullable<Project['customer']> }) {
  const label = `${customer.code} — ${customer.name}`;
  return (
    <Can permission="masters.customer.view" fallback={label}>
      <Link className="underline" to={customerPaths.view(customer.id)}>
        {label}
      </Link>
    </Can>
  );
}

/** `/projects/:id`: one project with its tasks; Edit and Deactivate / Activate per permission. */
export function ProjectViewPage() {
  const id = useRecordId();
  const query = projectApi.useRecord(id);
  const setActive = projectApi.useSetActive(id ?? '');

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

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader
        title={project.code}
        description={project.name}
        badges={
          <>
            <ProjectStatusBadge status={project.status} isOverdue={project.isOverdue} />
            <ActiveBadge isActive={project.isActive} />
          </>
        }
        actions={
          <>
            <Can permission="projects.project.deactivate">
              <ActiveToggleButton
                entity="project"
                recordName={project.code}
                isActive={project.isActive}
                onConfirm={(active) => setActive.mutateAsync(active)}
              />
            </Can>
            <Can permission="projects.project.edit">
              <Button asChild>
                <Link to={projectPaths.edit(project.id)}>
                  <Pencil />
                  Edit
                </Link>
              </Button>
            </Can>
          </>
        }
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Code">{project.code}</DetailItem>
            <DetailItem label="Name">{project.name}</DetailItem>
            <DetailItem label="Customer">
              {project.customer === null ? null : <CustomerLink customer={project.customer} />}
            </DetailItem>
            <DetailItem label="Owner">{project.owner.name}</DetailItem>
            <DetailItem label="Status">
              <ProjectStatusBadge status={project.status} isOverdue={project.isOverdue} />
            </DetailItem>
            <DetailItem label="Complete">{progressText(project)}</DetailItem>
            <DetailItem label="Start date">{formatDate(project.startDate)}</DetailItem>
            <DetailItem label="Target end date">{formatDate(project.targetEndDate)}</DetailItem>
            <DetailItem label="Actual end date">{formatDate(project.actualEndDate)}</DetailItem>
            <DetailItem label="Value">{project.value}</DetailItem>
            <DetailItem label="Description">
              {project.description === null ? null : (
                <span className="whitespace-pre-line">{project.description}</span>
              )}
            </DetailItem>
            <DetailItem label="Created">{formatDateTime(project.createdAt)}</DetailItem>
            <DetailItem label="Last changed">{formatDateTime(project.updatedAt)}</DetailItem>
          </DetailList>
        </CardContent>
      </Card>
      <ProjectTasksCard project={project} />
    </div>
  );
}
