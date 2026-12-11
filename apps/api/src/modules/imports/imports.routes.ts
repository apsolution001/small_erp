/**
 * Excel import routes of every target (README Phase 3, "Excel upload: masters and opening
 * stock"). Each feature owns its importer (`<feature>.import.ts`, next to its service); this file
 * only lists them for the shared pipeline (`core/import/`). A new import target adds one line here
 * and one entry in `IMPORT_TARGETS` (packages/shared `imports/excel-import.ts`).
 *
 * The list holds importers of different row types; the pipeline only ever hands an importer's
 * `write` what that SAME importer's `validate` returned.
 */
import type { Importer } from '../../core/import/importer.js';
import { importRoutes } from '../../core/import/import.routes.js';
import { openingStockImporter } from '../inventory/opening-stock/opening-stock.import.js';
import { customerImporter } from '../masters/customer/customer.import.js';
import { itemImporter } from '../masters/item/item.import.js';
import { paymentTermImporter } from '../masters/payment-term/payment-term.import.js';
import { supplierImporter } from '../masters/supplier/supplier.import.js';
import { uomImporter } from '../masters/uom/uom.import.js';
import { warehouseImporter } from '../masters/warehouse/warehouse.import.js';

export const IMPORTERS: readonly Importer[] = [
  uomImporter,
  paymentTermImporter,
  warehouseImporter,
  customerImporter,
  supplierImporter,
  itemImporter,
  openingStockImporter,
];

export const excelImportRoutes = importRoutes(IMPORTERS);
