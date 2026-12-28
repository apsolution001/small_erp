import { Eye, EyeOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import { FieldShell } from './FieldShell';
import { useFieldProps } from './use-field-props';

interface PasswordFieldProps {
  label: string;
  autoComplete: 'current-password' | 'new-password';
  /** Native browser hint only; the backend decides what is valid. */
  required?: boolean;
  description?: ReactNode;
}

/** Password input with a show / hide button. Hidden by default. */
export function PasswordField({ label, autoComplete, required, description }: PasswordFieldProps) {
  const props = useFieldProps<string | null | undefined>(description !== undefined);
  const [visible, setVisible] = useState(false);

  return (
    <FieldShell props={props} label={label} description={description}>
      <InputGroup>
        <InputGroupInput
          // Edge draws its own reveal icon; hide it so there is only one.
          className="[&::-ms-reveal]:hidden"
          id={props.id}
          name={props.name}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          // Shown as plain text, the password must not reach the browser's spell checker.
          autoCapitalize="none"
          spellCheck={false}
          required={required}
          value={props.value ?? ''}
          aria-invalid={props.invalid || undefined}
          aria-describedby={props.describedBy}
          onBlur={props.onBlur}
          onChange={(event) => {
            props.onChange(event.target.value);
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label={visible ? 'Hide password' : 'Show password'}
            onClick={() => {
              setVisible((current) => !current);
            }}
          >
            {visible ? <EyeOff /> : <Eye />}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </FieldShell>
  );
}
