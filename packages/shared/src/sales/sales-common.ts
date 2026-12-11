/**
 * Pieces every sales contract shares. The customer's `stateCode` is its BILLING state, which
 * decides the GST split (owner decision 2026-12-11): same as the company's → CGST + SGST, else IGST.
 */
import { z } from 'zod';
import { codeNameRefSchema } from '../core/documents.js';

/** The customer as a sales document shows it; `stateCode` = billing state (GST). */
export const salesCustomerRefSchema = codeNameRefSchema.extend({ stateCode: z.string() });

/** A posted document another one refers to (`QUO-1226-0001`). */
export const postedDocumentRefSchema = z.object({ id: z.uuid(), number: z.string() });
