import { SECURITY_ALERT_IP_FAILURES } from '@erp/shared';
import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { PLATFORM_PATHS } from '../platform-paths';
import { useSecurityAlerts } from './security-alerts.api';

/**
 * Dashboard warning, only while today has security alerts. A failed load shows nothing here: the
 * dashboard's own numbers must not depend on it, and the login audit page tells the error.
 */
export function SecurityAlertsBanner() {
  const { data } = useSecurityAlerts();
  if (data === undefined || (data.ips.total === 0 && data.lockouts.total === 0)) return null;
  return (
    <Alert variant="destructive">
      <ShieldAlert />
      <AlertTitle>Security alerts today</AlertTitle>
      <AlertDescription>
        IP addresses with {SECURITY_ALERT_IP_FAILURES} or more failed logins: {data.ips.total}.
        Lockouts: {data.lockouts.total}. <Link to={PLATFORM_PATHS.loginAudit}>See the details</Link>
      </AlertDescription>
    </Alert>
  );
}
