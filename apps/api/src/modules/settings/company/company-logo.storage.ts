/**
 * The company logo as a stored picture: its multipart field and its files
 * (`<FILE_STORAGE_DIR>/<companyId>/logo-<32 hex>.<png|jpg|webp>`). The image, storage and upload
 * rules are shared (`core/files/`).
 */
import { imageStore } from '../../../core/files/image-store.js';
import { IMAGE_RULE_MESSAGE } from '../../../core/files/image-type.js';
import type { ImageField } from '../../../core/files/image-upload.js';

const WHAT = 'company logo';

/** The multipart field the file must be sent in. */
export const LOGO_FIELD: ImageField = {
  name: 'logo',
  missingMessage: `Choose a logo image. ${IMAGE_RULE_MESSAGE}`,
  what: WHAT,
};

export const logoStore = imageStore({ prefix: 'logo', what: WHAT });
