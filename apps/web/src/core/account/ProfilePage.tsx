import type { MyProfile } from '@erp/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DetailItem, DetailList } from '../page/DetailList';
import { formatDateTime } from '../page/format';
import { PageHeader } from '../page/PageHeader';
import { PageQueryState } from '../page/PageQueryState';
import { useMyProfile } from './account.api';

/** The read-only details of the My profile page. */
export function ProfileDetails({ profile }: { profile: MyProfile }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your details</CardTitle>
        <CardDescription>
          To change your name, email, mobile or role, ask your company admin (Settings → Users).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DetailList>
          <DetailItem label="Name">{profile.name}</DetailItem>
          <DetailItem label="Email">{profile.email}</DetailItem>
          <DetailItem label="Mobile">{profile.mobile}</DetailItem>
          <DetailItem label="Role">{profile.roleName}</DetailItem>
          <DetailItem label="Company">{profile.companyName}</DetailItem>
          <DetailItem label="Last login">{formatDateTime(profile.lastLoginAt)}</DetailItem>
        </DetailList>
      </CardContent>
    </Card>
  );
}

/** `/account/profile`: the signed-in user's own details, read-only. */
export function ProfilePage() {
  const query = useMyProfile();
  if (query.data === undefined) {
    return <PageQueryState query={query} backTo="/" backLabel="Dashboard" />;
  }
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title="My profile" />
      <ProfileDetails profile={query.data} />
    </div>
  );
}
