# Graph Report - graphify  (2026-12-14)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 6496 nodes · 28034 edges · 158 communities (138 shown, 20 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 218 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `ef9ed233`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Community 0
- Community 1
- Community 2
- Community 3
- Community 4
- Community 5
- Community 6
- Community 7
- Community 8
- Community 9
- Community 10
- Community 11
- Community 12
- Community 13
- Community 14
- Community 15
- Community 16
- Community 17
- Community 18
- Community 19
- Community 20
- Community 21
- Community 22
- Community 23
- Community 24
- Community 25
- Community 26
- Community 27
- Community 28
- Community 29
- Community 30
- Community 31
- Community 32
- Community 33
- Community 34
- Community 35
- Community 36
- Community 37
- Community 38
- Community 39
- Community 40
- Community 41
- Community 42
- Community 43
- Community 44
- Community 45
- Community 46
- Community 47
- Community 48
- Community 49
- Community 50
- Community 51
- Community 52
- Community 53
- Community 54
- Community 55
- Community 56
- Community 57
- Community 58
- Community 59
- Community 60
- Community 61
- Community 62
- Community 63
- Community 64
- Community 65
- Community 66
- Community 67
- Community 68
- Community 69
- Community 70
- Community 71
- Community 72
- Community 73
- Community 74
- Community 75
- Community 76
- Community 77
- Community 78
- Community 79
- Community 80
- Community 81
- Community 82
- Community 83
- Community 84
- Community 85
- Community 86
- Community 87
- Community 88
- Community 89
- Community 90
- Community 91
- Community 92
- Community 93
- Community 94
- Community 95
- Community 96
- Community 97
- Community 98
- Community 99
- Community 100
- Community 101
- Community 102
- Community 103
- Community 104
- Community 105
- Community 106
- Community 107
- Community 108
- Community 109
- Community 110
- Community 111
- Community 112
- Community 113
- Community 114
- Community 115
- Community 116
- Community 117
- Community 118
- Community 119
- Community 120
- Community 121
- Community 122
- Community 123
- Community 124
- Community 125
- Community 126
- Community 127
- Community 128
- Community 129
- Community 130
- Community 131
- Community 132
- Community 133
- Community 134
- Community 135
- Community 136
- Community 137
- Community 138
- Community 157

## God Nodes (most connected - your core abstractions)
1. `withTenant()` - 332 edges
2. `Button()` - 202 edges
3. `AppError` - 187 edges
4. `PageHeader()` - 185 edges
5. `react-router` - 181 edges
6. `writeAudit()` - 173 edges
7. `ServerFormErrors` - 155 edges
8. `FormAlert()` - 155 edges
9. `Card()` - 145 edges
10. `CardContent()` - 145 edges

## Surprising Connections (you probably didn't know these)
- `DocumentPage` --references--> `PermissionKey`  [EXTRACTED]
  apps/web/src/modules/inventory/stock-ledger/ledger-documents.ts → packages/shared/src/core/permissions.ts
- `PrefixWrite` --references--> `DocumentType`  [EXTRACTED]
  apps/api/src/modules/settings/company/company.repo.ts → packages/shared/src/masters/company.ts
- `AppError` --references--> `ApiErrorCode`  [EXTRACTED]
  apps/api/src/core/http/app-error.ts → packages/shared/src/api/errors.ts
- `ConvertedLead` --references--> `Customer`  [EXTRACTED]
  apps/api/src/modules/crm/lead/lead.service.ts → packages/shared/src/masters/parties.ts
- `SalesCompany` --references--> `Customer`  [EXTRACTED]
  apps/api/src/modules/sales/sales-common/test-support.ts → packages/shared/src/masters/parties.ts

## Import Cycles
- None detected.

## Communities (158 total, 20 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.03
Nodes (168): DocumentErrorOptions, documentFormErrors(), LINE_ANCHOR_FIELD, lineErrorTarget(), shortageDetailsSchema, StockShortage, stockShortageSchema, pad() (+160 more)

### Community 1 - "Community 1"
Cohesion: 0.07
Nodes (142): dataTableColumnHelper(), DataTableColumnMeta, DataTableColumns, DataTableFeatures, DataTable(), DataTableProps, NO_ROWS, toListQuery() (+134 more)

### Community 2 - "Community 2"
Cohesion: 0.03
Nodes (164): CsvCell, allRows(), escapeLike(), EXPORT_BATCH_SIZE, ListFetchers, listOrderBy(), ListPage, ListQuery (+156 more)

### Community 3 - "Community 3"
Cohesion: 0.08
Nodes (124): formatAmount(), formatDate(), groupIndian(), DocumentStatusKind, POSTABLE_STATUS_KINDS, DocumentActions(), DocumentActionsProps, DocumentScreen (+116 more)

### Community 4 - "Community 4"
Cohesion: 0.03
Nodes (136): CardDescription(), CommandDialog(), Dialog(), DialogClose(), DialogContent(), DialogDescription(), DialogFooter(), DialogHeader() (+128 more)

### Community 5 - "Community 5"
Cohesion: 0.03
Nodes (111): ListQueryParams, ApiError, apiErrorFromResponse(), ClientErrorCode, isApiError(), api, ApiClient, ApiClientOptions (+103 more)

### Community 6 - "Community 6"
Cohesion: 0.05
Nodes (120): writeAudit(), CsvColumn, csvFileName(), sendCsv(), toCsv(), asHttpPart(), HttpPart, isZodSchema() (+112 more)

### Community 7 - "Community 7"
Cohesion: 0.04
Nodes (52): LOGIN_MAX_FAILURES, authUrl(), Browser, nextEmail(), signUpCompany(), TEST_PASSWORD, NOT_FOUND_ROUTE_MESSAGE, addFailingRoutes() (+44 more)

### Community 8 - "Community 8"
Cohesion: 0.02
Nodes (107): shortage(), SalesOrderPending, options(), anyAnswer, createDocumentApi(), useAction(), useAfterAction(), DocumentApiConfig (+99 more)

### Community 9 - "Community 9"
Cohesion: 0.04
Nodes (67): stockOnHand(), purchaseBillGoodsReceipts, errorOf(), expectStatus(), fieldsOf(), createPo(), postPo(), addItem() (+59 more)

### Community 10 - "Community 10"
Cohesion: 0.05
Nodes (102): formatDocumentNumber(), MAX_SERIES_NO, parseIsoDate(), periodOf(), assertDocumentType(), DocumentNumberingIntegrityError, nextDocumentNumber(), prefixOf() (+94 more)

### Community 11 - "Community 11"
Cohesion: 0.07
Nodes (57): afterLoginPath(), AUTH_PATHS, changePasswordPath(), currentTarget(), HOME_PATH, loginPath(), NOT_A_TARGET, safeDecode() (+49 more)

### Community 12 - "Community 12"
Cohesion: 0.05
Nodes (83): SalesInvoiceBillable, salesInvoiceBillableLineSchema, salesInvoiceBillableSchema, salesInvoiceChallanOptionsQuerySchema, ALLOCATION_TARGETS, AllocationTarget, allocationTargetSchema, optionalMoneySchema (+75 more)

### Community 13 - "Community 13"
Cohesion: 0.05
Nodes (90): fieldErrors(), FieldIssue, assertActiveReferences(), ReferenceCheck, milliToDisplay(), DocumentItem, issuesOf(), lineItemIssues() (+82 more)

### Community 14 - "Community 14"
Cohesion: 0.06
Nodes (88): loadDocumentItems(), allDeliveryChallans(), deleteDeliveryChallanRow(), DeliveryChallanExportQuery, DeliveryChallanHeaderRow, DeliveryChallanHeaderValues, DeliveryChallanLineRow, DeliveryChallanLineValues (+80 more)

### Community 15 - "Community 15"
Cohesion: 0.03
Nodes (65): defaultListState(), toDocumentListQuery(), SessionContext, router, queryClient, rootElement, render(), CALL (+57 more)

### Community 16 - "Community 16"
Cohesion: 0.06
Nodes (83): PrintCompany, numericToMilli(), finishedGoodsText(), loadPurchaseOrderPrint(), PrintedPdf, printPurchaseOrder(), PurchaseOrderPrintData, findItemHsnCodes() (+75 more)

### Community 17 - "Community 17"
Cohesion: 0.03
Nodes (74): renderPage(), testSession(), OptionsQuery, withAcmeOption(), BOLT, DRAFT, PERMISSIONS, POSTED (+66 more)

### Community 18 - "Community 18"
Cohesion: 0.05
Nodes (56): columnLabel(), DataTableColumnsMenu(), Avatar(), AvatarFallback(), DropdownMenu(), DropdownMenuCheckboxItem(), DropdownMenuContent(), DropdownMenuGroup() (+48 more)

### Community 19 - "Community 19"
Cohesion: 0.06
Nodes (68): detectLogoImage(), JPEG_SIGNATURE, LOGO_FIELD, LOGO_IMAGE_TYPES, LOGO_MAX_BYTES, LOGO_MISSING_MESSAGE, LOGO_RULE_MESSAGE, LogoExtension (+60 more)

### Community 20 - "Community 20"
Cohesion: 0.05
Nodes (61): PAYMENT_TERM_LIST, PaymentTermSort, masterApi, nextCodeKey, SUPPLIER_LIST, SupplierRequest, SupplierSort, UOM_LIST (+53 more)

### Community 21 - "Community 21"
Cohesion: 0.09
Nodes (50): AUDIT_OUTCOMES, user, auditTimestamps(), idColumn(), timestamptz(), companies, crmColumns(), opportunities (+42 more)

### Community 22 - "Community 22"
Cohesion: 0.08
Nodes (65): CANCELLED, DRAFT, isoOrNull(), requireDraftToChange(), requireDraftToPost(), requirePostedToCancel(), lockDeliveryChallanForReference(), addReturnedQty() (+57 more)

### Community 23 - "Community 23"
Cohesion: 0.06
Nodes (64): PurchaseOrderPending, GoodsReceiptReturnable, fetchDocumentItem(), useCanReadItems(), fetchSupplier(), supplierQuery(), useCanReadSuppliers(), useSupplierRecord() (+56 more)

### Community 24 - "Community 24"
Cohesion: 0.08
Nodes (64): pendingQtyOf(), lineIssues(), linesWithoutQuotation(), QuotationLinkInput, quotationLinkIssues(), quotationRefusal(), requireQuotationOpenToPost(), statusLabel() (+56 more)

### Community 25 - "Community 25"
Cohesion: 0.04
Nodes (58): DirectionLineValues, DocumentLineValues, emptyDirectionLine(), emptyQtyLine(), LINE_FIELDS, PricedLineValues, QtyLineValues, emptyStockAdjustmentValues() (+50 more)

### Community 26 - "Community 26"
Cohesion: 0.08
Nodes (62): items, purchaseReturnLines, addReturnedQty(), findGoodsReceiptForReturn(), GoodsReceiptForReturn, GoodsReceiptLineForReturn, goodsReceiptLinesForReturn(), allReturns() (+54 more)

### Community 27 - "Community 27"
Cohesion: 0.08
Nodes (61): createdFields(), withTenant(), allLeads(), columns, filterWhere(), findLead(), findLeadReference(), inCompany() (+53 more)

### Community 28 - "Community 28"
Cohesion: 0.08
Nodes (45): auditLog, stockTransferLines, stockBalances, stockLedger, body(), draft(), count(), lowStock() (+37 more)

### Community 29 - "Community 29"
Cohesion: 0.08
Nodes (62): uoms, allProductionEntries(), deleteProductionEntry(), fgWarehouses, filterWhere(), findProductionEntry(), hasItem(), headerColumns (+54 more)

### Community 30 - "Community 30"
Cohesion: 0.08
Nodes (63): QTY_SCALE, allGoodsReceipts(), deleteGoodsReceiptRow(), findGoodsReceipt(), findGoodsReceiptLines(), findGoodsReceiptReferrer(), GoodsReceiptExportQuery, GoodsReceiptHeaderRow (+55 more)

### Community 31 - "Community 31"
Cohesion: 0.07
Nodes (48): "delivery_challan_lines", delivery_challan_lines_doc_line_uq, delivery_challan_lines_so_line_idx, "delivery_challans", delivery_challans_company_date_idx, delivery_challans_company_number_uq, delivery_challans_customer_idx, delivery_challans_number_trgm_idx (+40 more)

### Community 32 - "Community 32"
Cohesion: 0.06
Nodes (52): Tabs(), TabsList(), tabsListVariants, TabsTrigger(), useAuthenticatedSession(), parseRecordId(), HomePage(), formatMoneyCell() (+44 more)

### Community 33 - "Community 33"
Cohesion: 0.08
Nodes (55): INPUT_PATTERN, isValidQuantity(), milliToNumeric(), quantityToMilli(), toMilliUnchecked(), applyBalanceDeltas(), BalanceDelta, DocumentNetRow (+47 more)

### Community 34 - "Community 34"
Cohesion: 0.06
Nodes (50): ConvertedLead, withList(), followUpApi, leadApi, leadPaths, emptyLeadValues(), LEAD_FORM_ERRORS, LeadFormValues (+42 more)

### Community 35 - "Community 35"
Cohesion: 0.08
Nodes (53): AppError, errorBody(), ClassifiedError, classifyError(), databaseAppError(), errorCodeOf(), ErrorPluginOptions, errorsPlugin() (+45 more)

### Community 36 - "Community 36"
Cohesion: 0.09
Nodes (57): AllocationRow, AllocationTarget, AllocationValues, allPayments(), columns, deletePayment(), DocumentStatus, filterWhere() (+49 more)

### Community 37 - "Community 37"
Cohesion: 0.05
Nodes (50): applyListChange(), BASE_KEYS, DEFAULT_STATUS, ListChange, ListConfig, ListState, nextSort(), PAGE_SIZE_OPTIONS (+42 more)

### Community 38 - "Community 38"
Cohesion: 0.09
Nodes (55): quotationLines, pricedLineAudit(), PricedLineValues, allQuotations(), deleteQuotationRow(), findOpportunityReference(), findQuotation(), findQuotationLines() (+47 more)

### Community 39 - "Community 39"
Cohesion: 0.10
Nodes (54): salesInvoiceDeliveryChallans, PricedLine, listBillableChallanOptions(), allInvoices(), ChallanLink, deleteInvoiceRow(), findInvoice(), findInvoiceLines() (+46 more)

### Community 40 - "Community 40"
Cohesion: 0.08
Nodes (41): "goods_receipt_lines", goods_receipt_lines_doc_line_uq, goods_receipt_lines_po_line_idx, "goods_receipts", goods_receipts_company_date_idx, goods_receipts_company_number_uq, goods_receipts_number_trgm_idx, goods_receipts_po_idx (+33 more)

### Community 41 - "Community 41"
Cohesion: 0.09
Nodes (29): followUps, DB_HOOK_TIMEOUT_MS, TestDatabase, CRLF, CRLF, CRLF, bill(), BillExtra (+21 more)

### Community 42 - "Community 42"
Cohesion: 0.09
Nodes (51): AuditClient, AuditEvent, changedFields(), sameValue(), withoutSecrets(), AuditOutcome, allOpportunities(), columns (+43 more)

### Community 43 - "Community 43"
Cohesion: 0.09
Nodes (45): AuditActor, emailFingerprint(), toSessionResponse(), CREDENTIAL_PROVIDER, findLoginCandidate(), findPasswordHash(), insertCompany(), insertDefaultDocumentPrefixes() (+37 more)

### Community 44 - "Community 44"
Cohesion: 0.11
Nodes (47): openingStockLines, alreadyStocked(), allOpeningStocks(), deleteOpeningStock(), filterWhere(), findOpeningStock(), headerColumns, inCompany() (+39 more)

### Community 45 - "Community 45"
Cohesion: 0.07
Nodes (32): assertSendable(), EmailAddress, EmailAttachment, EmailError, EmailMessage, EmailSender, createSkippingEmailSender(), emailPlugin() (+24 more)

### Community 46 - "Community 46"
Cohesion: 0.09
Nodes (27): isAppError(), appErrorWith(), balanceDrift(), SeedActor, seedItem(), seedUom(), seedWarehouse(), Db (+19 more)

### Community 47 - "Community 47"
Cohesion: 0.09
Nodes (38): SheetRow, batches(), INSERT_BATCH_ROWS, chunks(), CompanyRef, companyRefs(), distinctKeys(), existingKeys() (+30 more)

### Community 48 - "Community 48"
Cohesion: 0.06
Nodes (38): CONTACT_LIST, ContactRequest, ContactSort, CUSTOMER_PARAM, masterApi, FollowUpSort, keys, ConvertLeadRequest (+30 more)

### Community 49 - "Community 49"
Cohesion: 0.08
Nodes (36): buildApp(), trustProxySetting(), ConfigError, envSchema, loadConfig(), originListSchema, originSchema, trustProxySchema (+28 more)

### Community 50 - "Community 50"
Cohesion: 0.09
Nodes (28): AppDependencies, LogStream, createDatabase(), Database, DatabaseOptions, DatabaseSchema, isEntryPoint(), main() (+20 more)

### Community 51 - "Community 51"
Cohesion: 0.13
Nodes (40): allContacts(), clearPrimaryContact(), columns, CONTACT_PRIMARY_UNIQUE, ContactExportQuery, ContactListQuery, contactOptions(), ContactRow (+32 more)

### Community 52 - "Community 52"
Cohesion: 0.13
Nodes (40): allSuppliers(), columns, findPaymentTermReference(), findSupplier(), findSupplierReference(), inCompany(), insertSupplier(), listSuppliers() (+32 more)

### Community 53 - "Community 53"
Cohesion: 0.05
Nodes (39): isIsoDate(), GST_TDS_URL_FILTERS, gstTdsApi, LedgerSort, PARTY_LEDGER_LIST, PARTY_LEDGER_URL_FILTERS, partyLedgerApi, partyLedgerPaths (+31 more)

### Community 54 - "Community 54"
Cohesion: 0.11
Nodes (31): FieldSeparator(), Separator(), SidebarContent(), SidebarContext, SidebarContextProps, SidebarGroup(), SidebarGroupContent(), SidebarGroupLabel() (+23 more)

### Community 55 - "Community 55"
Cohesion: 0.05
Nodes (36): compilerOptions, customConditions, outDir, rootDir, sourceMap, types, exclude, extends (+28 more)

### Community 56 - "Community 56"
Cohesion: 0.10
Nodes (26): DataTableSearch(), Command(), CommandEmpty(), CommandGroup(), CommandInput(), CommandItem(), CommandList(), InputGroup() (+18 more)

### Community 57 - "Community 57"
Cohesion: 0.13
Nodes (24): Checkbox(), FieldContent(), Input(), Label(), ScrollArea(), ScrollBar(), Switch(), ComboboxField() (+16 more)

### Community 58 - "Community 58"
Cohesion: 0.08
Nodes (30): "account", account_provider_account_uq, account_user_id_idx, "companies", "session", session_user_id_idx, "user", user_company_id_idx (+22 more)

### Community 59 - "Community 59"
Cohesion: 0.07
Nodes (35): DeliveryChallanPage, KnownChallan, DELIVERY_CHALLAN_KEY, DeliveryChallanReturnable, documentApi, returnableQuery(), SALES_RETURN_LIST, SALES_RETURN_URL_FILTERS (+27 more)

### Community 60 - "Community 60"
Cohesion: 0.09
Nodes (33): clientOf(), AccessSubject, AuthContext, hasPermission(), requireAuth(), accessPlugin(), auditDenied(), assertRouteDeclaresAccess() (+25 more)

### Community 61 - "Community 61"
Cohesion: 0.24
Nodes (32): formatQuantity(), StockShortageList(), Table(), TableBody(), TableCell(), TableFooter(), TableHead(), TableHeader() (+24 more)

### Community 62 - "Community 62"
Cohesion: 0.11
Nodes (33): "customers", customers_billing_city_trgm_idx, customers_code_trgm_idx, customers_company_code_uq, customers_company_id_idx, customers_name_trgm_idx, customers_payment_term_id_idx, "document_prefixes" (+25 more)

### Community 63 - "Community 63"
Cohesion: 0.11
Nodes (30): cellText(), isoDate(), isRecord(), pad(), COLUMNS, Key, read(), WORKBOOK_PARTS (+22 more)

### Community 64 - "Community 64"
Cohesion: 0.14
Nodes (32): itemQuery(), toDocumentItemRef(), useDocumentItem(), DocumentLineMode, toGstLineInput(), DIRECTION_OPTIONS, DocumentLineRow(), DocumentLinesEditorProps (+24 more)

### Community 65 - "Community 65"
Cohesion: 0.08
Nodes (32): LINES_FIELD, documentApi, GoodsReceiptReturnable, PURCHASE_RETURN_LIST, PURCHASE_RETURN_URL_FILTERS, PurchaseReturnRow, returnableQuery(), emptyPurchaseReturnValues() (+24 more)

### Community 66 - "Community 66"
Cohesion: 0.12
Nodes (28): "contacts", contacts_company_customer_idx, contacts_name_trgm_idx, contacts_one_primary_uq, "document_series", "follow_ups", follow_ups_assigned_status_idx, follow_ups_company_due_idx (+20 more)

### Community 67 - "Community 67"
Cohesion: 0.11
Nodes (30): columnMap(), RowIssue, ColumnOf, duplicateIssues(), fieldIssuesOf(), KeyedRow, NO, parseYesNo() (+22 more)

### Community 68 - "Community 68"
Cohesion: 0.12
Nodes (33): purchaseBillLines, billedQtyByGoodsReceiptLine(), companyStateCode(), findGoodsReceiptLineRefs(), findGoodsReceiptRefs(), findItemRefs(), findPaymentTermRef(), findPurchaseOrderRef() (+25 more)

### Community 69 - "Community 69"
Cohesion: 0.12
Nodes (33): allFollowUps(), columns, dayStart(), filterWhere(), findFollowUp(), FOLLOW_UP_DAY_TIME_ZONE, FollowUpExportQuery, FollowUpListQuery (+25 more)

### Community 70 - "Community 70"
Cohesion: 0.09
Nodes (30): ProjectBadgeVariant, projectStatusLabel(), projectStatusVariant(), PROJECT, EMPTY_TASK_VALUES, ProjectTaskFormValues, TASK_FORM_ERRORS, toggledTaskRequest() (+22 more)

### Community 71 - "Community 71"
Cohesion: 0.07
Nodes (29): keys, ROLE_LIST, RoleSort, keys, ROLE_KEY, USER_LIST, UserSort, emailSchema (+21 more)

### Community 72 - "Community 72"
Cohesion: 0.11
Nodes (25): paymentAllocations, CHRONOLOGICAL, ledgerOpening(), LedgerRange, LedgerRow, ledgerRows(), ledgerTotals(), MONEY (+17 more)

### Community 73 - "Community 73"
Cohesion: 0.11
Nodes (28): FollowUpRequest, followUpStatusLabel(), followUpTypeLabel(), assignedTo, column, due, FOLLOW_UP_COLUMNS, followUpPartyLabel() (+20 more)

### Community 74 - "Community 74"
Cohesion: 0.15
Nodes (28): formatDisplayDate(), assertBillHasNoPayments(), assertOpeningBalanceCovered(), openingSettlement(), paymentsOnBill(), billLabel(), billLineIssues(), duplicateIssues() (+20 more)

### Community 75 - "Community 75"
Cohesion: 0.12
Nodes (28): payments, ACCOUNTS_TIME_ZONE, assertDateRange(), MONTHS, monthsSpanned(), companyHeader(), DateRange, gstByMonth() (+20 more)

### Community 76 - "Community 76"
Cohesion: 0.12
Nodes (20): createPo(), FAKE_PDF, hsnItem(), postPo(), errorOf(), expectLogoError(), expectUnchanged(), filesOf() (+12 more)

### Community 77 - "Community 77"
Cohesion: 0.08
Nodes (27): SALES_INVOICE_LIST, SALES_INVOICE_URL_FILTERS, salesInvoiceApi, salesInvoicePaths, SalesInvoiceRow, KnownOrder, SalesInvoiceBillable, SalesInvoiceBillableLine (+19 more)

### Community 78 - "Community 78"
Cohesion: 0.07
Nodes (28): devDependencies, drizzle-kit, tsx, @types/node, typescript, vite, vitest, @erp/shared (+20 more)

### Community 79 - "Community 79"
Cohesion: 0.20
Nodes (28): endAllSessions(), countActiveAdmins(), findRoleReference(), lockAdminRole(), findUser(), updateUser(), UserRow, UserSort (+20 more)

### Community 80 - "Community 80"
Cohesion: 0.09
Nodes (26): DeliveryChallanReturnable, DELIVERY_CHALLAN_LIST, DELIVERY_CHALLAN_URL_FILTERS, DeliveryChallanRow, SalesOrderPending, DELIVERY_CHALLAN_HEADER_FIELDS, DELIVERY_CHALLAN_LINE_FIELDS, DeliveryChallanFormValues (+18 more)

### Community 81 - "Community 81"
Cohesion: 0.25
Nodes (21): DataTablePagination(), numberFormat, DataTableToolbar(), LineSelectCell(), Select(), SelectContent(), SelectItem(), SelectScrollDownButton() (+13 more)

### Community 82 - "Community 82"
Cohesion: 0.10
Nodes (24): Importer, ImportValidation, ImportWriteContext, ImportWriteResult, RequestScope, excelImportRoutes, IMPORTERS, openingStockImporter (+16 more)

### Community 83 - "Community 83"
Cohesion: 0.15
Nodes (27): openingStocks, stockAdjustments, stockTransfers, productionEntries, assertDateRange(), allLedgerRows(), documentJoin(), findLedgerItem() (+19 more)

### Community 84 - "Community 84"
Cohesion: 0.14
Nodes (27): todayInIndia(), aged(), BucketAmounts, bucketSum(), countOutstandingItems(), MONEY, OutstandingFilter, OutstandingItem (+19 more)

### Community 85 - "Community 85"
Cohesion: 0.18
Nodes (27): insertProject(), nextProjectCode(), updateProject(), CSV_COLUMNS, projectRoutes(), assertReferences(), calendarDay(), createProject() (+19 more)

### Community 86 - "Community 86"
Cohesion: 0.11
Nodes (18): fastify, FastifyInstance, pdfPlugin(), PdfPluginOptions, safeFileName(), sendPdf(), ChromiumPdfRendererOptions, createChromiumPdfRenderer() (+10 more)

### Community 87 - "Community 87"
Cohesion: 0.17
Nodes (26): projectTasks, findUserReference(), lockedProject(), PROJECT_NOT_FOUND, columns, countProjectTasks(), deleteProjectTask(), findProjectTask() (+18 more)

### Community 88 - "Community 88"
Cohesion: 0.13
Nodes (19): RoleValues, DocumentPdfButtonProps, HOME_MENU_ITEM, MENU_ENTRIES, MENU_GROUPS, MenuEntry, MenuGroup, MenuGroupId (+11 more)

### Community 89 - "Community 89"
Cohesion: 0.13
Nodes (22): authPlugin(), AuthPluginOptions, fastify, FastifyInstance, FastifyRequest, AUTH_BASE_PATH, AUTH_COOKIE_PREFIX, BetterAuthSettings (+14 more)

### Community 90 - "Community 90"
Cohesion: 0.13
Nodes (22): reason(), columnNumber(), rangeArea(), scanWorksheet(), WorksheetScan, assertSafeName(), assertSafeXlsx(), CentralEntry (+14 more)

### Community 91 - "Community 91"
Cohesion: 0.22
Nodes (23): ACTION_LABELS, actionsOf(), columnState(), gridColumns(), GridGroup, gridGroups(), GridRow, isTicked() (+15 more)

### Community 92 - "Community 92"
Cohesion: 0.12
Nodes (15): setup(), createLoginThrottle(), createMemoryLoginThrottle(), createRedisLoginThrottle(), emailKey(), LOGIN_LOCK_MS, LOGIN_MAX_FAILURES_DEGRADED, LOGIN_WINDOW_MS (+7 more)

### Community 93 - "Community 93"
Cohesion: 0.32
Nodes (19): ConfirmActionButton(), ConfirmTexts, stockShortages(), AlertDialog(), AlertDialogAction(), AlertDialogCancel(), AlertDialogContent(), AlertDialogDescription() (+11 more)

### Community 94 - "Community 94"
Cohesion: 0.12
Nodes (15): documentSeries, Cell, errorOf(), fileMessage(), imported(), preview(), refused(), send() (+7 more)

### Community 95 - "Community 95"
Cohesion: 0.09
Nodes (19): conditions, vite, vitest, zod, name, private, type, version (+11 more)

### Community 96 - "Community 96"
Cohesion: 0.21
Nodes (20): commitImport(), IMPORT_ACCEPT, postFile(), previewImport(), UploadOptions, useCommitImport(), useImportTemplate(), usePreviewImport() (+12 more)

### Community 97 - "Community 97"
Cohesion: 0.09
Nodes (22): compilerOptions, customConditions, esModuleInterop, forceConsistentCasingInFileNames, isolatedModules, lib, module, moduleResolution (+14 more)

### Community 98 - "Community 98"
Cohesion: 0.16
Nodes (21): allProjects(), CLOSED_STATUSES, columns(), countProjects(), findProject(), inCompany(), listFilter(), listProjects() (+13 more)

### Community 99 - "Community 99"
Cohesion: 0.09
Nodes (21): aliases, components, hooks, lib, ui, utils, iconLibrary, menuAccent (+13 more)

### Community 100 - "Community 100"
Cohesion: 0.10
Nodes (20): typescript, dependencies, zod, description, devDependencies, typescript, vitest, exports (+12 more)

### Community 101 - "Community 101"
Cohesion: 0.14
Nodes (18): cleanFileName(), IMPORT_RATE_LIMIT, MESSAGES, readUpload(), Upload, UPLOAD_LIMITS, uploadError(), uploadErrorMessage() (+10 more)

### Community 102 - "Community 102"
Cohesion: 0.16
Nodes (17): ListPage, useLocalListState(), compare(), errorPage(), IMPORT_ERRORS_LIST, ImportErrorRow, ImportErrorSort, matches() (+9 more)

### Community 103 - "Community 103"
Cohesion: 0.15
Nodes (16): Badge(), badgeVariants, useHealth(), STATUS_LABEL, StatusRow(), SystemStatusCard(), COLUMNS, leadSourceLabel() (+8 more)

### Community 104 - "Community 104"
Cohesion: 0.29
Nodes (12): DataTableBodyState(), isFiltered(), Alert(), AlertDescription(), AlertTitle(), alertVariants, AuthLayout(), SessionError() (+4 more)

### Community 105 - "Community 105"
Cohesion: 0.23
Nodes (15): contactApi, contactPaths, readCustomerParam(), CONTACT_FORM_ERRORS, ContactFormValues, emptyContactValues(), toContactFormValues(), toContactRequest() (+7 more)

### Community 106 - "Community 106"
Cohesion: 0.11
Nodes (18): dependencies, class-variance-authority, cmdk, cn, date-fns, @erp/shared, @fontsource-variable/geist, lucide-react (+10 more)

### Community 107 - "Community 107"
Cohesion: 0.15
Nodes (16): engines, node, name, packageManager, private, type, version, eslint (+8 more)

### Community 108 - "Community 108"
Cohesion: 0.19
Nodes (11): "payment_allocations", payment_allocations_bill_idx, payment_allocations_company_idx, payment_allocations_payment_bill_uq, payment_allocations_payment_opening_uq, "payments", payments_company_date_idx, payments_company_number_uq (+3 more)

### Community 109 - "Community 109"
Cohesion: 0.21
Nodes (14): DocumentPreview, GST_RATE_TEXTS, PricedLinePreviewInput, percentSchema, computeGstDocument(), computeGstLine(), divRound(), GstLineAmounts (+6 more)

### Community 110 - "Community 110"
Cohesion: 0.18
Nodes (15): AllocationRowInfo, paymentFormErrors(), AllocationRow, allocationRows(), mapPaymentErrorPath(), OPENING_KEY, openItemRow(), PAYMENT_HEADER_FIELDS (+7 more)

### Community 111 - "Community 111"
Cohesion: 0.12
Nodes (16): dependencies, better-auth, drizzle-orm, @erp/shared, exceljs, fastify, @fastify/cors, @fastify/helmet (+8 more)

### Community 112 - "Community 112"
Cohesion: 0.25
Nodes (12): AdminPasswordResetError, AdminPasswordResetResult, resetUserPassword(), findUserIdByEmail(), setPassword(), USER_EMAIL_UNIQUE, equaliserHash(), generateTemporaryPassword() (+4 more)

### Community 113 - "Community 113"
Cohesion: 0.28
Nodes (14): cssBlock(), html(), imageDataUri(), toHtmlString(), trusted(), rendered(), formatState(), addressLines() (+6 more)

### Community 114 - "Community 114"
Cohesion: 0.23
Nodes (15): formatAmount(), formatDate(), formatPercent(), formatQuantity(), groupIndian(), MONTHS, parseDecimal(), sumAmounts() (+7 more)

### Community 115 - "Community 115"
Cohesion: 0.18
Nodes (13): LOW_STOCK_LIST, LowStockAnswer, lowStockApi, lowStockCountKey, LowStockRow, LowStockSort, ANSWER, CountProbe() (+5 more)

### Community 116 - "Community 116"
Cohesion: 0.20
Nodes (13): concurrently, API_ENV, API_ENV_EXAMPLE, COMPOSE_FILE, dockerIsRunning(), ensureApiEnv(), fail(), KNOWN_FLAGS (+5 more)

### Community 117 - "Community 117"
Cohesion: 0.23
Nodes (10): "project_tasks", project_tasks_assignee_idx, project_tasks_company_project_idx, "projects", projects_code_trgm_idx, projects_company_code_uq, projects_company_status_idx, projects_customer_idx (+2 more)

### Community 118 - "Community 118"
Cohesion: 0.20
Nodes (10): ServerErrorForm, EMPTY, signupForm(), fieldContext, formContext, useFormContext, FormElement(), submitForm() (+2 more)

### Community 119 - "Community 119"
Cohesion: 0.15
Nodes (11): OptionsFetchers, OptionsComboboxProps, KnownOrder, OPEN_ORDER_STATUSES, PurchaseOrderPage, KnownSalesOrder, OPEN_SALES_ORDER_STATUSES, SalesOrderPage (+3 more)

### Community 120 - "Community 120"
Cohesion: 0.24
Nodes (6): "production_entries", production_entries_company_date_idx, production_entries_company_number_uq, "production_entry_lines", production_entry_lines_company_item_idx, production_entry_lines_doc_kind_line_uq

### Community 121 - "Community 121"
Cohesion: 0.27
Nodes (9): PricedPrintLine, PrintableDocument, PrintBody, PrintDetail, PrintImage, PrintLineBase, PrintParty, QuantityPrintLine (+1 more)

### Community 122 - "Community 122"
Cohesion: 0.26
Nodes (8): Sheet(), SheetContent(), SheetDescription(), SheetHeader(), SheetOverlay(), SheetPortal(), SheetTitle(), Sidebar()

### Community 123 - "Community 123"
Cohesion: 0.17
Nodes (12): devDependencies, concurrently, eslint, eslint-config-prettier, @eslint/js, eslint-plugin-react-hooks, eslint-plugin-react-refresh, globals (+4 more)

### Community 124 - "Community 124"
Cohesion: 0.17
Nodes (12): scripts, build, check, dev, dev:no-docker, dev:web, format, format:check (+4 more)

### Community 125 - "Community 125"
Cohesion: 0.25
Nodes (5): "stock_transfer_lines", stock_transfer_lines_doc_line_uq, "stock_transfers", stock_transfers_company_date_idx, stock_transfers_company_number_uq

### Community 126 - "Community 126"
Cohesion: 0.20
Nodes (3): errorOf(), fieldsOf(), projectSchema

### Community 127 - "Community 127"
Cohesion: 0.42
Nodes (8): Breadcrumb(), BreadcrumbItem(), BreadcrumbLink(), BreadcrumbList(), BreadcrumbPage(), BreadcrumbSeparator(), AppBreadcrumbs(), breadcrumbsFromMatches()

### Community 128 - "Community 128"
Cohesion: 0.33
Nodes (10): noContent, taskPath(), tasksPath(), useAddProjectTask(), useAfterTaskChange(), useDeleteProjectTask(), useProjectTasks(), useUpdateProjectTask() (+2 more)

### Community 129 - "Community 129"
Cohesion: 0.18
Nodes (10): compilerOptions, customConditions, declaration, declarationMap, outDir, rootDir, sourceMap, exclude (+2 more)

### Community 130 - "Community 130"
Cohesion: 0.24
Nodes (9): escapeHtml(), ESCAPES, HtmlValue, IMAGE_TYPES, isSafeHtml(), render(), SAFE, SafeHtml (+1 more)

### Community 131 - "Community 131"
Cohesion: 0.20
Nodes (10): devDependencies, tailwindcss, @tailwindcss/vite, @types/node, @types/react, @types/react-dom, typescript, vite (+2 more)

### Community 132 - "Community 132"
Cohesion: 0.33
Nodes (7): databaseStatus(), healthRoutes(), redisStatus(), withTimeout(), DependencyStatus, dependencyStatusSchema, HealthResponse

### Community 133 - "Community 133"
Cohesion: 0.28
Nodes (4): PaginationLink(), PaginationLinkProps, PaginationNext(), PaginationPrevious()

### Community 134 - "Community 134"
Cohesion: 0.22
Nodes (8): endOfLine, plugins, printWidth, semi, singleQuote, tailwindFunctions, tailwindStylesheet, trailingComma

### Community 136 - "Community 136"
Cohesion: 0.53
Nodes (5): amountInWords(), belowHundred(), ONES, TENS, wholeInWords()

### Community 137 - "Community 137"
Cohesion: 0.33
Nodes (6): scripts, build, dev, preview, test, typecheck

### Community 138 - "Community 138"
Cohesion: 0.40
Nodes (4): compilerOptions, paths, files, references

## Knowledge Gaps
- **20 isolated node(s):** `vitest`, `zod`, `prettier`, `prettier-plugin-tailwindcss`, `./tsconfig.json` (+15 more)
  These have ≤1 connection - possible missing edges. (Counts symbols only; 1541 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **20 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `withTenant()` connect `Community 27` to `Community 2`, `Community 6`, `Community 7`, `Community 9`, `Community 10`, `Community 13`, `Community 14`, `Community 16`, `Community 19`, `Community 22`, `Community 24`, `Community 26`, `Community 28`, `Community 29`, `Community 30`, `Community 33`, `Community 35`, `Community 36`, `Community 38`, `Community 39`, `Community 41`, `Community 42`, `Community 43`, `Community 44`, `Community 46`, `Community 51`, `Community 52`, `Community 60`, `Community 69`, `Community 72`, `Community 75`, `Community 79`, `Community 83`, `Community 84`, `Community 85`, `Community 87`, `Community 112`, `Community 126`?**
  _High betweenness centrality (0.025) - this node is a cross-community bridge._
- **What connects `vitest`, `zod`, `prettier` to the rest of the system?**
  _20 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.029482643695841665 - nodes in this community are weakly interconnected._
- **Why does `drizzle-orm` connect `Community 21` to `Community 2`, `Community 132`, `Community 6`, `Community 7`, `Community 9`, `Community 10`, `Community 13`, `Community 14`, `Community 16`, `Community 19`, `Community 22`, `Community 24`, `Community 26`, `Community 27`, `Community 28`, `Community 29`, `Community 30`, `Community 33`, `Community 36`, `Community 38`, `Community 39`, `Community 41`, `Community 42`, `Community 43`, `Community 44`, `Community 46`, `Community 47`, `Community 50`, `Community 51`, `Community 52`, `Community 68`, `Community 69`, `Community 72`, `Community 74`, `Community 75`, `Community 76`, `Community 78`, `Community 83`, `Community 84`, `Community 87`, `Community 94`, `Community 98`, `Community 126`?**
  _High betweenness centrality (0.023) - this node is a cross-community bridge._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.06720702465383316 - nodes in this community are weakly interconnected._
- **Why does `fastify` connect `Community 7` to `Community 2`, `Community 132`, `Community 6`, `Community 9`, `Community 10`, `Community 14`, `Community 16`, `Community 19`, `Community 22`, `Community 24`, `Community 26`, `Community 27`, `Community 28`, `Community 29`, `Community 30`, `Community 35`, `Community 36`, `Community 38`, `Community 39`, `Community 41`, `Community 42`, `Community 43`, `Community 44`, `Community 45`, `Community 46`, `Community 49`, `Community 50`, `Community 51`, `Community 52`, `Community 60`, `Community 75`, `Community 76`, `Community 78`, `Community 79`, `Community 85`, `Community 86`, `Community 89`, `Community 92`, `Community 94`, `Community 101`, `Community 126`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Should `Community 2` be split into smaller, more focused modules?**
  _Cohesion score 0.03172737955346651 - nodes in this community are weakly interconnected._