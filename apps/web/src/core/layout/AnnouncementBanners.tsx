import { X } from 'lucide-react';
import { Link } from 'react-router';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { isApiError } from '../api/api-error';
import { ANNOUNCEMENT_STYLES } from '../announcements/announcement-style';
import {
  useActiveAnnouncements,
  useDismissAnnouncement,
  WHATS_NEW_PATH,
} from '../announcements/announcements.api';
import { UNEXPECTED_ERROR_MESSAGE } from '../forms/server-errors';
import type { MyAnnouncement } from '@erp/shared';

/**
 * The Cipherverse team's announcements above every page (C1): one shadcn Alert per active
 * announcement meant for this organization and not closed by this user, newest first, stacked.
 * Read when the app loads and every 10 minutes (`useActiveAnnouncements`), not on each page
 * change. Nothing is shown while loading or when the read fails: a notice must never block work.
 *
 * Title and message are plain text from the API and rendered as React text (never HTML).
 */
export function AnnouncementBanners() {
  const query = useActiveAnnouncements();
  const items = query.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {items.map((announcement) => (
        <AnnouncementBanner key={announcement.id} announcement={announcement} />
      ))}
    </div>
  );
}

function AnnouncementBanner({ announcement }: { announcement: MyAnnouncement }) {
  const dismiss = useDismissAnnouncement(announcement.id);
  const style = ANNOUNCEMENT_STYLES[announcement.type];
  const Icon = style.icon;
  const failure =
    dismiss.isError && !(isApiError(dismiss.error) && dismiss.error.code === 'not_found')
      ? isApiError(dismiss.error)
        ? dismiss.error.message
        : UNEXPECTED_ERROR_MESSAGE
      : null;

  return (
    <Alert variant={style.variant}>
      <Icon />
      <AlertTitle>{announcement.title}</AlertTitle>
      <AlertDescription>
        <p className="whitespace-pre-line">{announcement.message}</p>
        {announcement.type === 'UPDATE' && (
          <p>
            <Link to={WHATS_NEW_PATH}>What&apos;s new</Link>
          </p>
        )}
        {failure !== null && <p role="status">Could not close: {failure}</p>}
      </AlertDescription>
      <AlertAction>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Close "${announcement.title}"`}
          disabled={dismiss.isPending}
          onClick={() => {
            dismiss.mutate();
          }}
        >
          <X />
        </Button>
      </AlertAction>
    </Alert>
  );
}
