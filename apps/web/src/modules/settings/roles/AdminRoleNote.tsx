import { ShieldCheck } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';

/** Shown on the Admin role: its permissions are fixed and can't be changed. */
export function AdminRoleNote() {
  return (
    <Alert>
      <ShieldCheck />
      <AlertDescription>Admin always has every permission.</AlertDescription>
    </Alert>
  );
}
