/** The billing settings form: values from the saved settings. Pure. */
import {
  DEFAULT_SUBSCRIPTION_SAC,
  INDIAN_STATES,
  type PlatformBillingSettings,
  type PlatformBillingSettingsInput,
} from '@erp/shared';
import { recordOptions } from '@/core/forms/select-options';
import type { ServerFormErrorOptions } from '@/core/forms/server-errors';

export const STATE_OPTIONS = recordOptions(INDIAN_STATES, { withKey: true });

export const BILLING_SETTINGS_ERRORS: ServerFormErrorOptions = {
  fields: ['legalName', 'gstin', 'address', 'city', 'stateCode', 'pincode', 'email', 'sacCode'],
};

/** Nothing saved yet: empty fields and the suggested SAC. */
export function toBillingSettingsValues(settings: PlatformBillingSettings | null) {
  return {
    legalName: settings?.legalName ?? '',
    gstin: settings?.gstin ?? '',
    address: settings?.address ?? '',
    city: settings?.city ?? '',
    stateCode: settings?.stateCode ?? '',
    pincode: settings?.pincode ?? '',
    email: settings?.email ?? '',
    sacCode: settings?.sacCode ?? DEFAULT_SUBSCRIPTION_SAC,
  };
}

/** The API input. An unchosen state is sent as `''` and refused with the API's own message. */
export function toBillingSettingsInput(
  values: ReturnType<typeof toBillingSettingsValues>,
): PlatformBillingSettingsInput {
  return {
    ...values,
    stateCode: values.stateCode as PlatformBillingSettingsInput['stateCode'],
  };
}
