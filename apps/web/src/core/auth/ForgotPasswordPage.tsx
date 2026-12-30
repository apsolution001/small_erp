import { useState } from 'react';
import { ForgotPasswordCodeStep } from './ForgotPasswordCodeStep';
import { ForgotPasswordEmailStep } from './ForgotPasswordEmailStep';
import { ForgotPasswordNewStep } from './ForgotPasswordNewStep';
import type { PasswordResetProgress } from './password-reset-progress';

/** `/forgot-password` in three steps: email, emailed code, new password. Then `/login`. */
export function ForgotPasswordPage() {
  const [progress, setProgress] = useState<PasswordResetProgress | null>(null);
  const [email, setEmail] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const keep = (next: PasswordResetProgress) => {
    setProgress(next);
    setEmail(next.email);
    setNotice(null);
  };

  /** Back to step 1; `message` says why when the user did not ask for it. */
  const restart = (message: string | null) => {
    setProgress(null);
    setNotice(message);
  };

  if (progress === null) {
    return <ForgotPasswordEmailStep email={email} notice={notice} onStarted={keep} />;
  }
  if (!progress.verified) {
    return (
      <ForgotPasswordCodeStep
        progress={progress}
        onChange={keep}
        onExpired={restart}
        onChangeEmail={() => {
          restart(null);
        }}
      />
    );
  }
  return <ForgotPasswordNewStep progress={progress} onExpired={restart} />;
}
