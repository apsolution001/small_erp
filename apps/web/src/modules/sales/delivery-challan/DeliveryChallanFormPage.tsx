import type { DeliveryChallan } from '@erp/shared';
import { useSelector } from '@tanstack/react-form';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { documentFormErrors } from '@/components/document/document-errors';
import { formatQuantity, todayIso } from '@/components/document/document-format';
import type { DocumentItemRef } from '@/components/document/document-items';
import { knownLineUnits } from '@/components/document/document-line-units';
import { DocumentFormLoading } from '@/components/document/DocumentFormLoading';
import {
  DocumentLinesEditor,
  type DocumentLineExtraColumn,
} from '@/components/document/DocumentLinesEditor';
import { DocumentNotEditable } from '@/components/document/DocumentNotEditable';
import {
  useDefaultWarehousePrefill,
  useSingleWarehouse,
} from '@/components/document/use-document-defaults';
import { applyServerFieldErrors, clearServerErrors } from '@/core/forms/field-errors';
import { useAppForm } from '@/core/forms/app-form';
import { FormAlert } from '@/core/forms/FormAlert';
import { serverFormErrors } from '@/core/forms/server-errors';
import { PageHeader } from '@/core/page/PageHeader';
import { useBinColumn } from '@/modules/inventory/bin/bin.api';
import { PageQueryState } from '@/core/page/PageQueryState';
import { parseRecordId, useRecordId } from '@/core/page/record-id';
import { cn } from '@/core/lib/cn';
import { customerApi } from '@/modules/masters/customer/customer.api';
import { inStockItemOptions } from '@/modules/masters/item/item.api';
import { warehouseApi } from '@/modules/masters/warehouse/warehouse.api';
import {
  deliveryChallanApi,
  deliveryChallanPaths,
  salesOrderPendingQuery,
  useSalesOrderPending,
  type SalesOrderPending,
} from './delivery-challan.api';
import {
  DELIVERY_CHALLAN_HEADER_FIELDS,
  DELIVERY_CHALLAN_LINE_FIELDS,
  emptyDeliveryChallanLine,
  emptyDeliveryChallanValues,
  linesFromPending,
  nothingLeftMessage,
  remainingAfter,
  toDeliveryChallanFormValues,
  toDeliveryChallanInput,
  unlinkLines,
  type DeliveryChallanFormValues,
  type DeliveryChallanLineValues,
} from './delivery-challan-form';
import { openSalesOrderOptions, type KnownSalesOrder } from './open-sales-order-options';

const BACK = { backTo: deliveryChallanPaths.list, backLabel: 'All delivery challans' };

/**
 * `/sales/delivery-challans/new[?salesOrderId=…]`: a new draft challan. Waits for the defaults
 * first: the only active warehouse (preselected) and, when opened from an SO, its pending lines.
 */
export function DeliveryChallanCreatePage() {
  const [params] = useSearchParams();
  const salesOrderId = parseRecordId(params.get('salesOrderId') ?? undefined);
  const pending = useSalesOrderPending(salesOrderId);

  if (salesOrderId !== null && pending.data === undefined) {
    return <PageQueryState query={pending} {...BACK} />;
  }
  // Never the remembered quantities: they are from before the last challan. `isFetchedAfterMount`
  // stays true, so a later refetch never closes the open form.
  if (salesOrderId !== null && !pending.isFetchedAfterMount) return <DocumentFormLoading />;
  return <NewDeliveryChallan fromOrder={pending.data ?? null} />;
}

/** The new challan form once the SO's quantities (if any) are loaded. */
export function NewDeliveryChallan({ fromOrder }: { fromOrder: SalesOrderPending | null }) {
  const warehouse = useSingleWarehouse();
  if (warehouse.isPending) return <DocumentFormLoading />;
  return (
    <DeliveryChallanForm
      challan={null}
      defaults={emptyDeliveryChallanValues(todayIso(), warehouse.warehouseId, fromOrder)}
      knownOrder={knownOrderOf(fromOrder)}
      initialMessage={nothingLeftMessage(fromOrder)}
    />
  );
}

/** `/sales/delivery-challans/:id/edit`: loads the draft, then the same form. */
export function DeliveryChallanEditPage() {
  const id = useRecordId();
  const query = deliveryChallanApi.useRecord(id);

  if (id === null || query.data === undefined) {
    return <PageQueryState query={id === null ? null : query} {...BACK} />;
  }
  const challan = query.data;
  if (challan.status !== 'DRAFT') {
    return <DocumentNotEditable viewTo={deliveryChallanPaths.view(challan.id)} />;
  }
  return (
    <DeliveryChallanForm
      // Keyed by id: the form starts from this draft and is not reset by refetches.
      key={challan.id}
      challan={challan}
      defaults={toDeliveryChallanFormValues(challan)}
      knownOrder={challan.salesOrder}
    />
  );
}

function knownOrderOf(pending: SalesOrderPending | null): KnownSalesOrder | null {
  const order = pending?.salesOrder;
  if (order === undefined || order.number === null) return null;
  return { id: order.id, number: order.number };
}

/** Create + edit form of a draft. After saving, the challan's View page opens. */
function DeliveryChallanForm({
  challan,
  defaults,
  knownOrder,
  initialMessage = null,
}: {
  challan: DeliveryChallan | null;
  defaults: DeliveryChallanFormValues;
  knownOrder: KnownSalesOrder | null;
  initialMessage?: string | null;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = deliveryChallanApi.useCreate();
  const update = deliveryChallanApi.useUpdate(challan?.id ?? '');
  const save = challan === null ? create : update;
  const [formError, setFormError] = useState<string | null>(initialMessage);

  const form = useAppForm({
    defaultValues: defaults,
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      let saved: DeliveryChallan;
      try {
        saved = await save.mutateAsync(toDeliveryChallanInput(value));
      } catch (error) {
        const errors = documentFormErrors(error, {
          header: DELIVERY_CHALLAN_HEADER_FIELDS,
          lineFields: DELIVERY_CHALLAN_LINE_FIELDS,
          lineCount: value.lines.length,
        });
        applyServerFieldErrors(formApi, errors.fields);
        setFormError(errors.form);
        return;
      }
      await navigate(deliveryChallanPaths.view(saved.id), { replace: true });
    },
  });

  /** Picking an SO fills the lines with what is still to deliver on it (and its customer). */
  const onOrderChange = async (orderId: string) => {
    if (orderId === '') {
      form.setFieldValue('lines', unlinkLines(form.getFieldValue('lines')), {
        dontRunListeners: true,
      });
      return;
    }
    let pending: SalesOrderPending;
    try {
      pending = await queryClient.query(salesOrderPendingQuery(orderId, challan?.id));
    } catch (error) {
      setFormError(serverFormErrors(error, { fields: [] }).form);
      return;
    }
    // The user may have picked another SO meanwhile.
    if (form.getFieldValue('salesOrderId') !== orderId) return;
    clearServerErrors(form);
    setFormError(nothingLeftMessage(pending));
    form.setFieldValue('customerId', pending.salesOrder.customer.id, { dontRunListeners: true });
    form.setFieldValue('lines', linesFromPending(pending), { dontRunListeners: true });
  };

  /** Another customer: the SO (of the old customer) no longer applies. */
  const onCustomerChange = () => {
    if (form.getFieldValue('salesOrderId') === '') return;
    form.setFieldValue('salesOrderId', '', { dontRunListeners: true });
    form.setFieldValue('lines', unlinkLines(form.getFieldValue('lines')), {
      dontRunListeners: true,
    });
  };

  const customerId = useSelector(form.store, (state) => state.values.customerId);
  const orderId = useSelector(form.store, (state) => state.values.salesOrderId);
  const warehouseId = useSelector(form.store, (state) => state.values.warehouseId);
  const binColumns = useBinColumn(warehouseId);
  const prefillWarehouse = useDefaultWarehousePrefill(form, challan === null, () => true);
  const orderSource = useMemo(
    () => openSalesOrderOptions(customerId, knownOrder),
    [customerId, knownOrder],
  );
  const pending = useSalesOrderPending(orderId === '' ? null : orderId, challan?.id);
  const knownItems = useMemo<DocumentItemRef[]>(
    () => [
      ...(challan?.lines.map((line) => line.item) ?? []),
      ...(pending.data?.lines.map((line) => line.item) ?? []),
    ],
    [challan, pending.data],
  );
  const units = useMemo(
    () => ({
      sources: knownLineUnits(pending.data?.lines, (line) => line.salesOrderLineId),
      saved: knownLineUnits(challan?.lines, (line) => line.salesOrderLineId),
      sourceLineId: (line: DeliveryChallanLineValues) => line.salesOrderLineId,
    }),
    [challan, pending.data],
  );
  const extraColumns = useMemo(() => pendingColumn(pending.data), [pending.data]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={challan === null ? 'New delivery challan' : 'Edit draft delivery challan'}
        description="Saved as a draft. Posting it takes the quantities out of stock and gives it its number."
      />
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <FormAlert message={formError} />
            <Card>
              <CardContent>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField name="customerId" listeners={{ onChange: onCustomerChange }}>
                    {(field) => (
                      <field.ComboboxField
                        label="Customer"
                        source={customerApi.options}
                        placeholder="Choose a customer"
                      />
                    )}
                  </form.AppField>
                  <form.AppField
                    name="salesOrderId"
                    listeners={{
                      onChange: ({ value }) => {
                        void onOrderChange(value);
                      },
                    }}
                  >
                    {(field) => (
                      <field.ComboboxField
                        label="Sales order"
                        source={orderSource}
                        placeholder="No sales order"
                        description="Optional. Choosing one fills the lines with what is still to deliver."
                        clearable
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="documentDate">
                    {(field) => <field.DateField label="Date" required />}
                  </form.AppField>
                  <form.AppField name="warehouseId">
                    {(field) => (
                      <field.ComboboxField
                        label="Warehouse"
                        source={warehouseApi.options}
                        placeholder="Choose a warehouse"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="vehicleNo">
                    {(field) => <field.TextField label="Vehicle no." description="Optional." />}
                  </form.AppField>
                  <form.AppField name="transporter">
                    {(field) => <field.TextField label="Transporter" description="Optional." />}
                  </form.AppField>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Lines</CardTitle>
              </CardHeader>
              <CardContent>
                <form.AppField name="lines" mode="array">
                  {() => (
                    <DocumentLinesEditor<DeliveryChallanLineValues>
                      mode="qty"
                      newLine={emptyDeliveryChallanLine}
                      knownItems={knownItems}
                      isItemLocked={(line) => line.salesOrderLineId !== null}
                      extraColumns={extraColumns}
                      binColumns={binColumns}
                      units={units}
                      itemSource={inStockItemOptions(warehouseId)}
                      onItemChosen={prefillWarehouse}
                    />
                  )}
                </form.AppField>
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <form.AppField name="notes">
                  {(field) => <field.TextareaField label="Notes" />}
                </form.AppField>
              </CardContent>
            </Card>
            <form.FormActions
              label="Save draft"
              cancelTo={
                challan === null ? deliveryChallanPaths.list : deliveryChallanPaths.view(challan.id)
              }
            />
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </div>
  );
}

/** What is left on the SO line, and what stays after the quantity typed next to it. */
function RemainingQuantity({
  line,
  typedQty,
}: {
  line: SalesOrderPending['lines'][number];
  typedQty: string | null;
}) {
  const show = (qty: string) =>
    `${formatQuantity(qty, line.item.uomDecimals)} ${line.item.uomCode}`;
  const after = remainingAfter(line.pendingQty, typedQty);
  const tooMany = after.startsWith('-');
  return (
    <div className="flex flex-col">
      <span>{show(line.pendingQty)}</span>
      <span className={cn('text-sm', tooMany ? 'text-destructive' : 'text-muted-foreground')}>
        {tooMany ? `${show(after.slice(1))} too many` : `${show(after)} after this`}
      </span>
    </div>
  );
}

/** "Remaining on SO" next to each line linked to an SO line (none without an SO). */
function pendingColumn(
  pending: SalesOrderPending | undefined,
): DocumentLineExtraColumn<DeliveryChallanLineValues>[] {
  if (pending === undefined) return [];
  const byLine = new Map(pending.lines.map((line) => [line.salesOrderLineId, line]));
  return [
    {
      header: 'Remaining on SO',
      align: 'end',
      cell: (line, _index, typedQty) => {
        const found =
          line.salesOrderLineId === null ? undefined : byLine.get(line.salesOrderLineId);
        if (found === undefined) return '—';
        return <RemainingQuantity line={found} typedQty={typedQty} />;
      },
    },
  ];
}
