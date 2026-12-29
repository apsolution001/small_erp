# Small ERP

A simple ERP that **many organizations share** as one web app. Each organization signs up as one **company** and sees only its own data.

The goal is to be **basic and easy**. Small businesses get masters, CRM, sales, purchase, inventory, accounts and simple production in one place. Anything organization-specific or heavy belongs to the **Big / Custom ERP**, which is a separate project.

> Tech stack: see [`docs/TECH-STACK.md`](docs/TECH-STACK.md). This file covers only **what** we build.

---

## Who uses it

| Who                        | What they do                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Organization (company)** | One company per organization. **No branches.**                                                                           |
| **Users**                  | The organization's employees. Each extra user is paid for. There is no separate Employee master: a user _is_ an employee |
| **Roles & permissions**    | Built in by default. The organization decides who can see, create, edit, approve or delete                               |

**Built in by default (not listed as features):** users, roles and permissions, reports and dashboard.

---

## What we build: 37 features

### Phase 1: core

**Masters**

| Feature        | What it does                                                                                                                                                                |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Company        | The organization's details and logo. One per organization, no branches                                                                                                      |
| Customer       | Basic customer details                                                                                                                                                      |
| Supplier       | Basic supplier details                                                                                                                                                      |
| Item / Product | Name, **HSN code, tax rate, UOM, price** and **item type**. Item type is a fixed list: **RM** (raw material), **FG** (finished good), **Scrap**. Users cannot add new types |
| Unit (UOM)     | Detailed unit master, picked inside the Item master                                                                                                                         |
| Warehouse      | Where stock is kept                                                                                                                                                         |
| Payment Terms  | Basic payment terms used on sales and purchase                                                                                                                              |

There is **no** separate Tax/HSN master, Price List, Category or Employee master. Tax, HSN and price live on the item.

**CRM** (basic and easy): Leads, Contacts, Follow-ups / Activities, Opportunities / Pipeline

**Sales**: Quotation → Sales Order → Delivery Challan → Sales Invoice, plus Sales Return

**Purchase**: Purchase Order → Goods Receipt (GRN) → Purchase Bill, plus Purchase Return

**Inventory**: Opening Stock, Stock In / Out Ledger, Stock Adjustment, Low-stock / Reorder Alert

**Accounts / Finance**: Ledgers, Receipts, Payments, Outstanding (receivable / payable), GST & TDS calculation on documents

### Phase 2

**Daily Production Entry.** This is how production works in Small ERP: **no BOM, no work order, no job card.**

- Every day (or every shift), the user enters:
  - the **finished goods** made (one or many) and their quantities
  - the **raw materials** used and their quantities
  - the **scrap** generated and its quantity (scrap is an item in the Item master)
- The user picks **which warehouse the raw material comes from** and **which warehouse the finished goods go to**. Scrap goes into the same warehouse as the finished goods. If the organization has only one warehouse, both are picked automatically.
- If there isn't enough raw material in the chosen warehouse, the entry can't be saved. **Negative stock is never allowed** anywhere in the ERP.
- **Copy to New:** open an earlier entry, and the items are already filled in. The user only types today's quantities and saves it as a new entry.
- On save, stock updates by itself: FG goes up, RM goes down, scrap goes up.

**Warehouse (stock only).** Multiple locations, bin locations and stock transfer are for **stock tracking only**. Production is central.

**Projects**: basic project tracking.

### Phase 3

- **Notifications**: WhatsApp / Email / SMS (invoice sent, payment reminder)
- **Document printing**: PDF invoice, PO and challan with the company logo
- **Excel upload**: masters and opening stock

### Later

- **Mobile app**, once the ERP is finished and the market accepts it.

### Marketing website

A public website that shows the product to everyone: what it does, features, pricing and contact. **Display only.** Sign-up and login go to the ERP app itself.

---

## Signing up and paying for Small ERP

Organizations sign up by themselves (email OTP) and get a 14-day trial for 1 user. When it ends unpaid the app is read-only. They choose a plan and pay monthly or yearly through **Razorpay**, with auto-renewal and 18% GST. There is no setup fee and no refund.

Razorpay is used **only for the Small ERP subscription**. A payment gateway for an organization's own customers is not part of Small ERP.

---

## Not in Small ERP

**Big / Custom ERP (separate project):** Category, Purchase Request, BOM, Work Order, Job Card, Incoming / Outgoing QC, Batch / Serial number, Expiry tracking, Service / AMC (tickets, warranty, contracts, visits), Job Costing, Approval workflows, Tally export, Payment gateway (for an organization's own customers), SSO.

**Removed:** GST compliance filing (e-invoice, e-way bill, GSTR returns), HR & Payroll, Price List, Employee / Salesperson master, branches.

When a request touches anything on these lists, it does **not** go into this project. Ask first.

---

## How documents flow

```
Customer ─▶ Lead ─▶ Quotation ─▶ Sales Order ─▶ Delivery Challan ─▶ Sales Invoice ─▶ Receipt
                                                    (stock out)                         (outstanding ↓)

Supplier ─▶ Purchase Order ─▶ GRN ─▶ Purchase Bill ─▶ Payment
                              (stock in)                (outstanding ↓)

Daily Production Entry:  RM (stock out) ─▶ FG (stock in, chosen warehouse) + Scrap (stock in)
```

Every document gets a number like **`INV-1226-0000`**: a 3-letter prefix the company sets for each document type, the month and year of the document date, and a 4-digit series that starts at `0000` and restarts every month.

Every stock change is recorded in the **stock ledger**, so stock on hand can always be traced back to the document that caused it.

---

## Docs

| File                                                   | What's in it                               |
| ------------------------------------------------------ | ------------------------------------------ |
| [`docs/TECH-STACK.md`](docs/TECH-STACK.md)             | The fixed tech stack. Nothing outside it   |
| [`docs/FOLDER_STRUCTURE.md`](docs/FOLDER_STRUCTURE.md) | Where every file goes                      |
| [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)           | How to run and check the project           |
| [`CLAUDE.md`](CLAUDE.md)                               | Rules for AI agents working in this repo   |
| `ERP how much cover.xlsx` (owner's sheet)              | Full scope list: Basic vs Big / Custom ERP |
