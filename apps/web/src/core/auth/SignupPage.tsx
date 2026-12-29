import { API_ERROR_MESSAGES } from '@erp/shared';
import { useState } from 'react';
import {
  clearSignupProgress,
  EMPTY_DETAILS,
  loadSignupProgress,
  saveSignupProgress,
  type SignupProgress,
} from './signup-progress';
import { SignupCodeStep } from './SignupCodeStep';
import { SignupDetailsStep } from './SignupDetailsStep';
import { SignupOrganizationStep } from './SignupOrganizationStep';

/**
 * `/signup` in three steps: your details, the code sent by email, your organization. Nothing of
 * the organization exists until the last step; then the session lands in the cache and
 * `GuestOnly` opens the app.
 */
export function SignupPage() {
  const [initial] = useState(() => loadSignupProgress(Date.now()));
  const [progress, setProgress] = useState<SignupProgress | null>(initial.progress);
  const [details, setDetails] = useState(initial.progress?.details ?? EMPTY_DETAILS);
  const [notice, setNotice] = useState<string | null>(
    initial.expired ? API_ERROR_MESSAGES.signup_expired : null,
  );

  const keep = (next: SignupProgress) => {
    saveSignupProgress(next);
    setDetails(next.details);
    setProgress(next);
    setNotice(null);
  };

  /** Back to step 1 with the typed details; `message` says why when the user did not ask for it. */
  const restart = (message: string | null) => {
    clearSignupProgress();
    setProgress(null);
    setNotice(message);
  };

  const changeEmail = () => {
    restart(null);
  };

  if (progress === null) {
    return <SignupDetailsStep details={details} notice={notice} onStarted={keep} />;
  }
  if (!progress.verified) {
    return (
      <SignupCodeStep
        progress={progress}
        onChange={keep}
        onExpired={restart}
        onChangeEmail={changeEmail}
      />
    );
  }
  return (
    <SignupOrganizationStep
      token={progress.token}
      onExpired={restart}
      onChangeEmail={changeEmail}
    />
  );
}
