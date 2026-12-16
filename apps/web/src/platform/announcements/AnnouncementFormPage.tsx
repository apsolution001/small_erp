import { useSelector } from '@tanstack/react-form';
import { CircleStop, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router';
import { ConfirmActionButton } from '@/components/document/ConfirmActionButton';
import { Card, CardContent } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { useAppForm } from '@/core/forms/app-form';
import { applyServerFieldErrors } from '@/core/forms/field-errors';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors, type ServerFormErrorOptions } from '@/core/forms/server-errors';
import { DetailItem, DetailList } from '@/core/page/DetailList';
import { formatDateTime } from '@/core/page/format';
import { PageHeader } from '@/core/page/PageHeader';
import { PageQueryState } from '@/core/page/PageQueryState';
import { useRecordId } from '@/core/page/record-id';
import {
  ANNOUNCEMENT_AUDIENCES,
  canDeleteAnnouncement,
  type PlatformAnnouncement,
} from '@erp/shared';
import {
  ANNOUNCEMENT_AUDIENCE_OPTIONS,
  ANNOUNCEMENT_FIELDS,
  ANNOUNCEMENT_TYPE_OPTIONS,
  announcementValues,
  emptyAnnouncementValues,
  toAnnouncementInput,
  type AnnouncementFormValues,
} from './announcement-form';
import {
  ANNOUNCEMENT_PATHS,
  useAnnouncement,
  useCreateAnnouncement,
  useDeleteAnnouncement,
  useEndAnnouncement,
  useUpdateAnnouncement,
} from './announcements.api';
import { AnnouncementStatusBadge, AnnouncementTypeBadge } from './components/AnnouncementBadges';
import { DateTimeField } from './components/DateTimeField';
import { OrganizationsField, type OrganizationName } from './components/OrganizationsField';

const ERRORS: ServerFormErrorOptions = { fields: ANNOUNCEMENT_FIELDS };

/** `/platform/announcements/new`. */
export function AnnouncementCreatePage() {
  const create = useCreateAnnouncement();
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="New announcement"
        description="Shown as a banner at the top of the app while it runs. Users can close it."
      />
      <AnnouncementForm
        defaultValues={emptyAnnouncementValues(new Date())}
        known={[]}
        save={(values) => create.mutateAsync(toAnnouncementInput(values))}
        saveError={create.isError ? create.error : null}
        submitLabel="Create announcement"
        cancelTo={ANNOUNCEMENT_PATHS.list}
      />
    </div>
  );
}

/**
 * `/platform/announcements/:id`: edit a running or scheduled one, end a running one, delete a
 * scheduled one; an ended one is read-only.
 */
export function AnnouncementDetailPage() {
  const id = useRecordId();
  const query = useAnnouncement(id);

  if (id === null || query.data === undefined) {
    return (
      <PageQueryState
        query={id === null ? null : query}
        backTo={ANNOUNCEMENT_PATHS.list}
        backLabel="All announcements"
      />
    );
  }
  const announcement = query.data;
  return announcement.status === 'ENDED' ? (
    <EndedAnnouncement announcement={announcement} />
  ) : (
    // A new key after each save, so the form starts again from the saved values.
    <EditAnnouncement key={announcement.updatedAt} announcement={announcement} />
  );
}

function EditAnnouncement({ announcement }: { announcement: PlatformAnnouncement }) {
  const update = useUpdateAnnouncement(announcement.id);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={announcement.title}
        badges={<AnnouncementStatusBadge status={announcement.status} />}
        actions={<AnnouncementActions announcement={announcement} />}
      />
      <AnnouncementForm
        defaultValues={announcementValues(announcement)}
        known={announcement.organizations}
        save={(values) => update.mutateAsync(toAnnouncementInput(values, announcement))}
        saveError={update.isError ? update.error : null}
        submitLabel="Save"
        cancelTo={ANNOUNCEMENT_PATHS.list}
      />
    </div>
  );
}

/**
 * The life-cycle button of an open announcement, behind a confirm dialog that shows the server's
 * refusal: an ACTIVE one can be ended now; a SCHEDULED one (never shown) can be deleted, then the
 * page goes back to the list. The server re-checks both (409 when the status changed meanwhile).
 */
function AnnouncementActions({ announcement }: { announcement: PlatformAnnouncement }) {
  const navigate = useNavigate();
  const end = useEndAnnouncement(announcement.id);
  const remove = useDeleteAnnouncement(announcement.id);

  if (canDeleteAnnouncement(announcement.status)) {
    return (
      <ConfirmActionButton
        destructive
        icon={<Trash2 />}
        texts={{
          action: 'Delete',
          pending: 'Deleting…',
          title: 'Delete this announcement?',
          description:
            'It has not started yet, so no organization has seen it. It is removed for good.',
        }}
        onConfirm={async () => {
          await remove.mutateAsync();
          await navigate(ANNOUNCEMENT_PATHS.list, { replace: true });
        }}
      />
    );
  }
  if (announcement.status === 'ACTIVE') {
    return (
      <ConfirmActionButton
        destructive
        icon={<CircleStop />}
        texts={{
          action: 'End now',
          pending: 'Ending…',
          title: 'End this announcement now?',
          description:
            'The banner disappears for every organization on their next refresh (within 10 minutes). An ended announcement can no longer be edited.',
        }}
        onConfirm={() => end.mutateAsync()}
      />
    );
  }
  return null;
}

function EndedAnnouncement({ announcement }: { announcement: PlatformAnnouncement }) {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={announcement.title}
        badges={<AnnouncementStatusBadge status={announcement.status} />}
        description="This announcement has ended and can no longer be changed."
      />
      <Card>
        <CardContent>
          <DetailList>
            <DetailItem label="Type">
              <AnnouncementTypeBadge type={announcement.type} />
            </DetailItem>
            <DetailItem label="For">
              {announcement.audience === 'ALL'
                ? ANNOUNCEMENT_AUDIENCES.ALL
                : announcement.organizations.map((organization) => organization.name).join(', ')}
            </DetailItem>
            <DetailItem label="Started">{formatDateTime(announcement.startsAt)}</DetailItem>
            <DetailItem label="Ended">
              {announcement.endsAt === null ? null : formatDateTime(announcement.endsAt)}
            </DetailItem>
            <DetailItem label="Message">
              {/* Plain text from the API, rendered as text (never HTML). */}
              <p className="whitespace-pre-line">{announcement.message}</p>
            </DetailItem>
          </DetailList>
        </CardContent>
      </Card>
    </div>
  );
}

function AnnouncementForm({
  defaultValues,
  known,
  save,
  saveError,
  submitLabel,
  cancelTo,
}: {
  defaultValues: AnnouncementFormValues;
  known: readonly OrganizationName[];
  save: (values: AnnouncementFormValues) => Promise<PlatformAnnouncement>;
  saveError: unknown;
  submitLabel: string;
  cancelTo: string;
}) {
  const navigate = useNavigate();
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      let saved: PlatformAnnouncement;
      try {
        saved = await save(value);
      } catch (error) {
        applyServerFieldErrors(formApi, serverFormErrors(error, ERRORS).fields);
        return;
      }
      await navigate(ANNOUNCEMENT_PATHS.detail(saved.id));
    },
  });
  const formError = saveError === null ? null : serverFormErrors(saveError, ERRORS).form;
  const audience = useSelector(form.store, (state) => state.values.audience);

  return (
    <Card>
      <CardContent>
        <form.AppForm>
          <form.Form>
            <FieldGroup>
              <FormAlert message={formError} />
              <form.AppField name="title">
                {(field) => <field.TextField label="Title" required />}
              </form.AppField>
              <form.AppField name="message">
                {(field) => (
                  <field.TextareaField
                    label="Message"
                    required
                    description="Plain text, up to 1000 characters."
                  />
                )}
              </form.AppField>
              <form.AppField name="type">
                {(field) => (
                  <field.SelectField label="Type" options={ANNOUNCEMENT_TYPE_OPTIONS} required />
                )}
              </form.AppField>
              <form.AppField name="audience">
                {(field) => (
                  <field.SelectField
                    label="Show to"
                    options={ANNOUNCEMENT_AUDIENCE_OPTIONS}
                    required
                  />
                )}
              </form.AppField>
              {audience === 'SELECTED' && (
                <form.AppField name="organizationIds">
                  {() => <OrganizationsField label="Organizations" known={known} />}
                </form.AppField>
              )}
              <form.AppField name="startsAt">
                {() => <DateTimeField label="Starts" description="Your local time. Empty = now." />}
              </form.AppField>
              <form.AppField name="endsAt">
                {() => (
                  <DateTimeField
                    label="Ends"
                    description="Your local time. Empty = shown until ended by hand."
                  />
                )}
              </form.AppField>
              <form.FormActions label={submitLabel} cancelTo={cancelTo} />
            </FieldGroup>
          </form.Form>
        </form.AppForm>
      </CardContent>
    </Card>
  );
}
