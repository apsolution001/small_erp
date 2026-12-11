import { PROJECT_STATUSES, type Project } from '@erp/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { projectApi, projectPaths } from './project.api';
import {
  FORM_ERROR_MAP,
  emptyProjectValues,
  toProjectFormValues,
  toProjectRequest,
  type ProjectFormValues,
} from './project-form';

const STATUS_OPTIONS = recordOptions(PROJECT_STATUSES);

export function ProjectCreatePage() {
  const nextCode = projectApi.useNextCode();

  if (nextCode.isPending) {
    return (
      <PageQueryState query={nextCode} backTo={projectPaths.list} backLabel="All projects" />
    );
  }

  return (
    <ProjectForm
      project={null}
      suggestedCode={nextCode.data?.code ?? ''}
      codeSuggestionFailed={nextCode.isError}
    />
  );
}

export function ProjectEditPage() {
  const id = useRecordId();
  const query = projectApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={projectPaths.list}
        backLabel="All projects"
      />
    );
  }

  return <ProjectForm key={query.data.id} project={query.data} />;
}

function ProjectForm({
  project,
  suggestedCode = '',
  codeSuggestionFailed = false,
}: {
  project: Project | null;
  suggestedCode?: string;
  codeSuggestionFailed?: boolean;
}) {
  const navigate = useNavigate();
  const create = projectApi.useCreate();
  const update = projectApi.useUpdate(project?.id ?? '');
  const save = project === null ? create : update;
  const [defaultValues] = useState<ProjectFormValues>(() =>
    project === null ? emptyProjectValues(suggestedCode) : toProjectFormValues(project),
  );

  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      let saved: Project;
      try {
        saved = await save.mutateAsync(toProjectRequest(value));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, FORM_ERROR_MAP).fields);
        return;
      }
      await navigate(projectPaths.view(saved.id), { replace: true });
    },
  });

  const formError = save.isError ? serverFormErrors(save.error, FORM_ERROR_MAP).form : null;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title={project === null ? 'New project' : `Edit ${project.code}`} />
      <form.AppForm>
        <form.Form>
          <div className="flex flex-col gap-4">
            <FormAlert message={formError} />
            <Card>
              <CardHeader>
                <CardTitle>Details</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="code">
                    {(field) => (
                      <field.TextField
                        label="Code"
                        required
                        description={
                          project === null
                            ? codeSuggestionFailed
                              ? 'No code could be suggested. Type one.'
                              : 'Suggested automatically. You can change it.'
                            : undefined
                        }
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="name">
                    {(field) => <field.TextField label="Name" required />}
                  </form.AppField>
                  <form.AppField name="customerId">
                    {(field) => (
                      <field.ComboboxField
                        label="Customer"
                        source={projectApi.customerOptions}
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="status">
                    {(field) => (
                      <field.SelectField label="Status" options={STATUS_OPTIONS} required />
                    )}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Timeline</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="startDate">
                    {(field) => <field.TextField label="Start date" type="date" />}
                  </form.AppField>
                  <form.AppField name="targetEndDate">
                    {(field) => <field.TextField label="Target end date" type="date" />}
                  </form.AppField>
                  <form.AppField name="actualEndDate">
                    {(field) => <field.TextField label="Actual end date" type="date" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Additional Info</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="ownerUserId">
                    {(field) => (
                      <field.ComboboxField
                        label="Owner"
                        source={projectApi.ownerOptions}
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="value">
                    {(field) => <field.NumberField label="Value" />}
                  </form.AppField>
                  <form.AppField name="description">
                    {(field) => <field.TextareaField label="Description" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>

            <form.FormActions />
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
