import { Check, Copy } from 'lucide-react';
import { useId, useState } from 'react';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * A temporary password shown ONCE (new organization or team member, password reset): read-only, with a Copy button. When the
 * browser refuses the clipboard (no permission, not a secure context), the text says so and the
 * password stays selectable to copy by hand.
 */
export function TemporaryPasswordField({ password }: { password: string }) {
  const id = useId();
  const [state, setState] = useState<CopyState>('idle');

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(password);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  return (
    <Field>
      <FieldLabel htmlFor={id}>Temporary password</FieldLabel>
      <InputGroup>
        <InputGroupInput
          id={id}
          readOnly
          value={password}
          autoComplete="off"
          spellCheck={false}
          onFocus={(event) => {
            event.currentTarget.select();
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            aria-label="Copy the temporary password"
            onClick={() => {
              void copy();
            }}
          >
            {state === 'copied' ? <Check /> : <Copy />}
            {state === 'copied' ? 'Copied' : 'Copy'}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <FieldDescription>
        {state === 'failed'
          ? 'Copying is blocked in this browser: select the password and copy it by hand.'
          : 'Shown only this once. Give it to the user privately; they must change it at their first login.'}
      </FieldDescription>
    </Field>
  );
}
