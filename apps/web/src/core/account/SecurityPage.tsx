import type { MyProfile } from '@erp/shared';
import { CircleCheck } from 'lucide-react';
import { useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChangePasswordForm } from '../auth/ChangePasswordForm';
import { DetailItem, DetailList } from '../page/DetailList';
import { formatDateTime } from '../page/format';
import { PageHeader } from '../page/PageHeader';
import { PageQueryState } from '../page/PageQueryState';
import { useMyProfile } from './account.api';
import { describeDevice } from './device';

/** Last login and the one signed-in device. */
export function SignInDetails({ profile }: { profile: MyProfile }) {
  const { userAgent, ipAddress } = profile.signedInDevice;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sign-in</CardTitle>
        <CardDescription>
          You can be signed in on one device at a time. Logging in on another device signs this one
          out.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DetailList>
          <DetailItem label="Last login">{formatDateTime(profile.lastLoginAt)}</DetailItem>
          <DetailItem label="Signed-in device">{describeDevice(userAgent)}</DetailItem>
          <DetailItem label="IP address">{ipAddress}</DetailItem>
        </DetailList>
      </CardContent>
    </Card>
  );
}

function PasswordCard() {
  const [changed, setChanged] = useState(false);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Password</CardTitle>
        <CardDescription>Enter your current password, then choose a new one.</CardDescription>
      </CardHeader>
      <CardContent>
        <ChangePasswordForm
          onChanged={() => {
            setChanged(true);
          }}
          alerts={
            changed && (
              <Alert>
                <CircleCheck />
                <AlertDescription>Your password was changed.</AlertDescription>
              </Alert>
            )
          }
        />
      </CardContent>
    </Card>
  );
}

/** `/account/security`: change password, last login and the signed-in device. */
export function SecurityPage() {
  const query = useMyProfile();
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title="Security" />
      <PasswordCard />
      {query.data === undefined ? (
        <PageQueryState query={query} backTo="/" backLabel="Dashboard" />
      ) : (
        <SignInDetails profile={query.data} />
      )}
    </div>
  );
}
