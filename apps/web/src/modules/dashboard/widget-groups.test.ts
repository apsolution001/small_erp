import { describe, expect, it } from 'vitest';
import { groupWidgetsByModule } from './widget-groups';

describe('groupWidgetsByModule', () => {
  it('puts widgets under their module in the menu order, keeping their own order', () => {
    const groups = groupWidgetsByModule([
      'todays-production',
      'low-stock-count',
      'pipeline',
      'sales-this-month',
      'pending-sales-orders',
    ]);
    expect(groups.map((group) => [group.id, group.widgets])).toEqual([
      ['crm', ['pipeline']],
      ['sales', ['sales-this-month', 'pending-sales-orders']],
      ['inventory', ['low-stock-count']],
      ['production', ['todays-production']],
    ]);
    expect(groups[0]?.label).toBe('CRM');
  });

  it('leaves out modules without a widget, and returns nothing for no widgets', () => {
    expect(groupWidgetsByModule(['purchase-this-month']).map((group) => group.id)).toEqual([
      'purchase',
    ]);
    expect(groupWidgetsByModule([])).toEqual([]);
  });
});
