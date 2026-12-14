import { PROJECT_STATUSES, type Project } from '@erp/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAuthenticatedSession } from '@/core/auth/session-context';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { recordOptions } from '@/core/forms/select-options';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import { customerApi } from '../customer/customer.api';
import { projectApi, projectPaths, useProjectNextCode, userOptions } from './project.api';
import {
  emptyProjectValues,
  PROJECT_FORM_ERRORS,
  toProjectFormValues,
  toProjectRequest,
  type ProjectFormValues,
} from './project-form';

const STATUS_OPTIONS = recordOptions(PROJECT_STATUSES);
const CODE_HINT = 'Suggested automatically; you can change it.';
const CODE_HINT_UNAVAILABLE = 'No code could be suggested right now; type one.';

/**
 * `/projects/new`: waits for the suggested code (`GET …/next-code`), then opens the form with it
 * filled in and the logged-in user as owner. If no code can be suggested the form still opens with
 * an empty code, so a failing suggestion never blocks creating a project.
 */
export function ProjectCreatePage() {
  const nextCode = useProjectNextCode();
  const { user } = useAuthenticatedSession();

  if (nextCode.isPending) {
    return <PageQueryState query={nextCode} backTo={projectPaths.list} backLabel="All projects" />;
  }
  return (
    <ProjectForm
      project={null}
      initial={emptyProjectValues(nextCode.data?.code ?? '', user.id)}
      codeHint={nextCode.isError ? CODE_HINT_UNAVAILABLE : CODE_HINT}
    />
  );
}

/** `/projects/:id/edit`: loads the project, then the same form. */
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
  // Keyed by id: the form starts from this record's values and is not reset by refetches.
  return (
    <ProjectForm
      key={query.data.id}
      project={query.data}
      initial={toProjectFormValues(query.data)}
      codeHint={undefined}
    />
  );
}

/** Create + edit form. After saving, the project's View page opens (tasks are managed there). */
function ProjectForm({
  project,
  initial,
  codeHint,
}: {
  project: Project | null;
  initial: ProjectFormValues;
  codeHint: string | undefined;
}) {
  const navigate = useNavigate();
  const create = projectApi.useCreate();
  const update = projectApi.useUpdate(project?.id ?? '');
  const save = project === null ? create : update;
  // Fixed at mount: later refetches of the record never overwrite typing.
  const [defaultValues] = useState(initial);
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      let saved: Project;
      try {
        saved = await save.mutateAsync(toProjectRequest(value));
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, PROJECT_FORM_ERRORS).fields);
        return;
      }
      await navigate(projectPaths.view(saved.id), { replace: true });
    },
  });
  const formError = save.isError ? serverFormErrors(save.error, PROJECT_FORM_ERRORS).form : null;

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <PageHeader title={project === null ? 'New project' : `Edit ${project.code}`} />
      <form.AppForm>
        <form.Form>
          <div className="flex flex-col gap-4">
            <FormAlert message={formError} />
            <Card>
              <CardContent>
                <FieldGroup>
                  <form.AppField name="code">
                    {(field) => <field.TextField label="Code" required description={codeHint} />}
                  </form.AppField>
                  <form.AppField name="name">
                    {(field) => <field.TextField label="Name" required />}
                  </form.AppField>
                  <form.AppField name="customerId">
                    {(field) => (
                      <field.ComboboxField
                        label="Customer"
                        source={customerApi.options}
                        placeholder="No customer"
                        clearable
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="status">
                    {(field) => (
                      <field.SelectField
                        label="Status"
                        options={STATUS_OPTIONS}
                        placeholder="Choose a status"
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="ownerId">
                    {(field) => (
                      <field.ComboboxField
                        label="Owner"
                        source={userOptions}
                        placeholder="Choose the owner"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="startDate">
                    {(field) => <field.DateField label="Start date" />}
                  </form.AppField>
                  <form.AppField name="targetEndDate">
                    {(field) => <field.DateField label="Target end date" />}
                  </form.AppField>
                  <form.AppField name="actualEndDate">
                    {(field) => <field.DateField label="Actual end date" />}
                  </form.AppField>
                  <form.AppField name="value">
                    {(field) => (
                      <field.NumberField
                        label="Value"
                        decimals={2}
                        description="For information only."
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="description">
                    {(field) => <field.TextareaField label="Description" />}
                  </form.AppField>
                </FieldGroup>
              </CardContent>
            </Card>
            <form.FormActions
              cancelTo={project === null ? projectPaths.list : projectPaths.view(project.id)}
            />
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
