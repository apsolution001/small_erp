import type { ReactNode } from 'react';
import { useFormContext } from './form-context';
import { submitForm } from './submit-form';

/**
 * The `<form>` element of an app form. Validation is the backend's job; the browser only applies
 * its native hints (`required`, `type="email"`) before the values are sent.
 */
export function FormElement({ children }: { children: ReactNode }) {
  const form = useFormContext();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void submitForm(form);
      }}
    >
      {children}
    </form>
  );
}
