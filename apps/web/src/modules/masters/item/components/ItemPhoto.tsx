import type { Item } from '@erp/shared';
import { IMAGE_RULE_HINT } from '@/components/image-upload/image-upload';
import { ImageRemoveButton } from '@/components/image-upload/ImageRemoveButton';
import { ImageUploadButton } from '@/components/image-upload/ImageUploadButton';
import { StoredImage } from '@/components/image-upload/StoredImage';
import { Can } from '@/core/permissions/Can';
import {
  ITEM_PHOTO_FIELD,
  itemPhotoUrl,
  useRemoveItemPhoto,
  useUploadItemPhoto,
} from '../item-photo.api';

/**
 * The item's photo on its View page: the image for everyone who may view the item; Upload / Change
 * and Remove for users with `masters.item.edit` (the API checks it again).
 */
export function ItemPhoto({ item }: { item: Item }) {
  return (
    <div className="flex flex-wrap items-start gap-4">
      <StoredImage
        url={itemPhotoUrl(item)}
        alt={`Photo of ${item.name}`}
        emptyText="No photo"
        className="size-40"
      />
      <Can permission="masters.item.edit">
        <ItemPhotoActions item={item} />
      </Can>
    </div>
  );
}

function ItemPhotoActions({ item }: { item: Item }) {
  const upload = useUploadItemPhoto(item.id);
  const remove = useRemoveItemPhoto(item.id);
  const hasPhoto = item.photoUpdatedAt !== null;
  return (
    <div className="flex flex-col gap-2">
      <ImageUploadButton
        id="item-photo"
        label={hasPhoto ? 'Change photo' : 'Upload photo'}
        field={ITEM_PHOTO_FIELD}
        upload={upload}
      />
      {hasPhoto && (
        <ImageRemoveButton
          label="Remove photo"
          title={`Remove the photo of ${item.code}?`}
          description="The photo will no longer show on this item. You can upload a photo again at any time."
          remove={remove}
        />
      )}
      <p className="text-sm text-muted-foreground">{IMAGE_RULE_HINT}</p>
    </div>
  );
}
