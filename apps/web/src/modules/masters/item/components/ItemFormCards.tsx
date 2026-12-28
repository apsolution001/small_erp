/** The cards of the item form, one per group of fields (create and edit). */
import { ITEM_TAX_TYPES, ITEM_TYPES } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import type { ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { withForm } from '@/core/forms/app-form';
import { setFieldFromCode } from '@/core/forms/field-errors';
import { recordOptions, type SelectOption } from '@/core/forms/select-options';
import { supplierApi } from '../../supplier/supplier.api';
import { uomApi } from '../../uom/uom.api';
import { warehouseApi } from '../../warehouse/warehouse.api';
import { emptyItemValues } from '../item-form-values';
import { gstRateForTaxType } from '../item-tax';
import { HsnField } from './HsnField';
import { SecondUnitFields } from './SecondUnitFields';

const TYPE_OPTIONS = recordOptions(ITEM_TYPES);
const TAX_TYPE_OPTIONS = recordOptions(ITEM_TAX_TYPES);

/** Only types the cards' `form`; the real values come from the form itself. */
const FORM_SHAPE = { defaultValues: emptyItemValues('') };

export const ItemDetailsCard = withForm({
  ...FORM_SHAPE,
  props: { isNew: true, codeHint: '', photo: null as ReactNode },
  render: function ItemDetailsCard({ form, isNew, codeHint, photo }) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            {photo}
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <form.AppField name="code">
                {(field) => (
                  <field.TextField
                    label="Code"
                    required
                    description={isNew ? codeHint : undefined}
                  />
                )}
              </form.AppField>
              <form.AppField name="name">
                {(field) => <field.TextField label="Name" required />}
              </form.AppField>
            </div>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <form.AppField name="itemType">
                {(field) => (
                  <field.SelectField
                    label="Item type"
                    options={TYPE_OPTIONS}
                    placeholder="Choose a type"
                    required
                  />
                )}
              </form.AppField>
              <form.AppField name="uomId">
                {(field) => (
                  <field.ComboboxField
                    label="Unit (UOM)"
                    source={uomApi.options}
                    placeholder="Choose a unit"
                    description="It can't be changed once the item is used on a document or in stock."
                  />
                )}
              </form.AppField>
            </div>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <form.AppField name="isSales">
                {(field) => (
                  <field.SwitchField
                    control="checkbox"
                    label="Sales item"
                    description="Can be chosen on a sales order."
                  />
                )}
              </form.AppField>
              <form.AppField name="isPurchase">
                {(field) => (
                  <field.SwitchField
                    control="checkbox"
                    label="Purchase item"
                    description="Can be chosen on a purchase order."
                  />
                )}
              </form.AppField>
            </div>
            <SecondUnitFields form={form} />
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <form.AppField name="brand">
                {(field) => <field.TextField label="Brand" />}
              </form.AppField>
              <form.AppField name="partNumber">
                {(field) => (
                  <field.TextField
                    label="Part number"
                    description="The maker's or supplier's number for this item."
                  />
                )}
              </form.AppField>
            </div>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <form.AppField name="size">
                {(field) => <field.TextField label="Size / specification" />}
              </form.AppField>
              <form.AppField name="materialGrade">
                {(field) => <field.TextField label="Material grade" />}
              </form.AppField>
            </div>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <form.AppField name="weightPerUnit">
                {(field) => (
                  <field.NumberField
                    label="Weight per unit (kg)"
                    decimals={3}
                    description="For information only; 0 for not set."
                  />
                )}
              </form.AppField>
              <form.AppField name="barcode">
                {(field) => (
                  <field.TextField
                    label="Barcode"
                    description="Scan it here or type it."
                    submitOnEnter={false}
                  />
                )}
              </form.AppField>
            </div>
            <form.AppField name="description">
              {(field) => <field.TextareaField label="Description" />}
            </form.AppField>
          </FieldGroup>
        </CardContent>
      </Card>
    );
  },
});

const NO_OPTIONS: readonly SelectOption[] = [];

export const ItemTaxCard = withForm({
  ...FORM_SHAPE,
  props: { gstOptions: NO_OPTIONS },
  render: function ItemTaxCard({ form, gstOptions }) {
    const taxType = useSelector(form.store, (state) => state.values.taxType);
    const taxable = taxType === 'TAXABLE';
    const typeLabel = TAX_TYPE_OPTIONS.find((option) => option.value === taxType)?.label ?? '';

    return (
      <Card>
        <CardHeader>
          <CardTitle>Tax</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <form.AppField name="hsnCode">{() => <HsnField taxType={taxType} />}</form.AppField>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <form.AppField
                name="taxType"
                listeners={{
                  onChange: ({ value }) => {
                    setFieldFromCode(form, 'gstRate', gstRateForTaxType(value));
                  },
                }}
              >
                {(field) => <field.SelectField label="Tax type" options={TAX_TYPE_OPTIONS} />}
              </form.AppField>
              <form.AppField name="gstRate">
                {(field) => (
                  <field.SelectField
                    label="GST rate"
                    options={gstOptions}
                    placeholder="Choose a rate"
                    required
                    disabled={!taxable}
                    description={
                      taxable
                        ? undefined
                        : `Always 0% because the tax type is ${typeLabel}. Choose Taxable to set a rate.`
                    }
                  />
                )}
              </form.AppField>
            </div>
          </FieldGroup>
        </CardContent>
      </Card>
    );
  },
});

export const ItemPricesCard = withForm({
  ...FORM_SHAPE,
  render: function ItemPricesCard({ form }) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Prices</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <form.AppField name="salePrice">
                {(field) => <field.NumberField label="Sale price" decimals={2} />}
              </form.AppField>
              <form.AppField name="purchasePrice">
                {(field) => <field.NumberField label="Purchase price" decimals={2} />}
              </form.AppField>
            </div>
          </FieldGroup>
        </CardContent>
      </Card>
    );
  },
});

export const ItemStockCard = withForm({
  ...FORM_SHAPE,
  render: function ItemStockCard({ form }) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Stock and buying</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <form.AppField name="reorderLevel">
                {(field) => (
                  <field.NumberField
                    label="Reorder level"
                    decimals={3}
                    description="In the item's unit."
                  />
                )}
              </form.AppField>
              <form.AppField name="maxStockLevel">
                {(field) => (
                  <field.NumberField
                    label="Maximum stock level"
                    decimals={3}
                    description="In the item's unit; 0 for none. Not lower than the reorder level."
                  />
                )}
              </form.AppField>
            </div>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <form.AppField name="minOrderQty">
                {(field) => (
                  <field.NumberField
                    label="Minimum order quantity"
                    decimals={3}
                    description="In the item's unit; 0 for none. A purchase order below it shows a reminder."
                  />
                )}
              </form.AppField>
              <form.AppField name="leadTimeDays">
                {(field) => (
                  <field.NumberField
                    label="Delivery days from supplier"
                    decimals={0}
                    description="Whole days; 0 for not set. Shown on the Low stock page."
                  />
                )}
              </form.AppField>
            </div>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <form.AppField name="defaultSupplierId">
                {(field) => (
                  <field.ComboboxField
                    label="Default supplier"
                    source={supplierApi.options}
                    placeholder="No default supplier"
                    description="Who you usually buy it from. Shown on the Low stock page."
                    clearable
                  />
                )}
              </form.AppField>
              <form.AppField name="defaultWarehouseId">
                {(field) => (
                  <field.ComboboxField
                    label="Default warehouse"
                    source={warehouseApi.options}
                    placeholder="No default warehouse"
                    description="Filled in on new stock documents; you can change it there."
                    clearable
                  />
                )}
              </form.AppField>
            </div>
          </FieldGroup>
        </CardContent>
      </Card>
    );
  },
});
