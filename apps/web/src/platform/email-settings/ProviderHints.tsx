import { Info } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

/**
 * Where the values come from for the two providers the owner uses (2026-12-16). Help text only:
 * nothing here is sent or saved.
 */
export function ProviderHints() {
  return (
    <Alert>
      <Info />
      <AlertTitle>Provider settings</AlertTitle>
      <AlertDescription>
        <p>
          <strong>Google (Gmail / Workspace):</strong> server smtp.gmail.com, port 587, STARTTLS.
          Username is the full Google address; password is an App Password (Google account →
          Security → 2-Step Verification → App passwords), not the normal password. About 500 emails
          a day on a free Gmail account, about 2,000 a day on Google Workspace.
        </p>
        <p>
          <strong>ZeptoMail (Zoho):</strong> server smtp.zeptomail.in, port 587, STARTTLS. Username
          is emailapikey; password is the SMTP token from Mail Agents → SMTP. The from address must
          be on a domain verified in ZeptoMail.
        </p>
      </AlertDescription>
    </Alert>
  );
}
