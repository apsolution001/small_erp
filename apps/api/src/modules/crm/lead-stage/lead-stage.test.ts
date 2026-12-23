/**
 * CRM lead stages (Company settings → CRM, owner 2026-12-23): the 7 default stages of a new
 * company (sign-up path), the list (pipeline order, lead counts, any signed-in user), create
 * (always OPEN, placed before Won), rename (any kind, duplicate name in any case → field error),
 * reorder (exactly the OPEN set, else `stage_order_mismatch`), deactivate / activate (OPEN only,
 * never the last active OPEN stage), audit rows, the `masters.company.edit` write permission,
 * the dashboard pipeline widget following the stages, and cross-company isolation.
 */
import {
  chartWidgetDataSchema,
  DEFAULT_LEAD_STAGES,
  leadStageListResponseSchema,
  leadStageSchema,
  type LeadStage,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, leadStages } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import { addLead, addRole, errorOf, fieldsOf } from '../lead/test-support.js';

const BASE = '/api/crm/lead-stages';
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

describe.skipIf(testDatabaseUrl() === null)('CRM lead stages (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function stagesOf(as: SignedInUser): Promise<LeadStage[]> {
    const response = await as.browser.get(BASE);
    expect(response.statusCode, response.body).toBe(200);
    return leadStageListResponseSchema.parse(response.json()).items;
  }

  const stageNamed = async (as: SignedInUser, name: string): Promise<LeadStage> => {
    const stage = (await stagesOf(as)).find((row) => row.name === name);
    if (!stage) throw new Error(`No stage named ${name}`);
    return stage;
  };

  const openIds = (stages: readonly LeadStage[]) =>
    stages.filter((stage) => stage.kind === 'OPEN').map((stage) => stage.id);

  function create(as: SignedInUser, name: string) {
    return as.browser.post(BASE, { name });
  }

  function rename(as: SignedInUser, id: string, name: string) {
    return as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: { name } });
  }

  function reorder(as: SignedInUser, ids: string[]) {
    return as.browser.request({ method: 'PUT', url: `${BASE}/order`, payload: { ids } });
  }

  function setActive(as: SignedInUser, id: string, active: boolean) {
    return as.browser.post(`${BASE}/${id}/${active ? 'activate' : 'deactivate'}`);
  }

  async function audits(companyId: string, action: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, action)));
  }

  describe('defaults and list', () => {
    it('a new company starts with the 7 default stages, in order, active, numbered 1…7', async () => {
      const admin = await signUpAdmin(app, 'Stages Default Co');
      const stages = await stagesOf(admin);
      expect(stages.map((stage) => ({ name: stage.name, kind: stage.kind }))).toEqual(
        DEFAULT_LEAD_STAGES.map((stage) => ({ name: stage.name, kind: stage.kind })),
      );
      expect(stages.map((stage) => stage.sortOrder)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(stages.every((stage) => stage.isActive && stage.leadCount === 0)).toBe(true);
      const rows = await tdb.db
        .select()
        .from(leadStages)
        .where(eq(leadStages.companyId, admin.session.company.id));
      expect(rows).toHaveLength(7);
      expect(rows.every((row) => row.createdBy === admin.session.user.id)).toBe(true);
    });

    it('counts the leads in each stage', async () => {
      const admin = await signUpAdmin(app, 'Stages Count Co');
      const proposal = await stageNamed(admin, 'Proposal');
      await addLead(admin, { personName: 'One', source: 'PHONE' });
      await addLead(admin, { personName: 'Two', source: 'PHONE' });
      await addLead(admin, { personName: 'Three', source: 'PHONE', stageId: proposal.id });
      const counts = Object.fromEntries(
        (await stagesOf(admin)).map((stage) => [stage.name, stage.leadCount]),
      );
      expect(counts).toMatchObject({ New: 2, Proposal: 1, Won: 0, Lost: 0 });
    });

    it('any signed-in user reads the stages (Staff has no CRM right); anonymous is 401', async () => {
      const admin = await signUpAdmin(app, 'Stages Staff Co');
      const staff = await signInWithRole(app, admin, 'Staff');
      expect((await stagesOf(staff)).map((stage) => stage.name)).toEqual(
        (await stagesOf(admin)).map((stage) => stage.name),
      );
      expect((await new Browser(app).get(BASE)).statusCode).toBe(401);
    });
  });

  describe('create', () => {
    it('adds an OPEN stage after the last open one; Won and Lost move down, audited', async () => {
      const admin = await signUpAdmin(app, 'Stages Create Co');
      const response = await create(admin, '  Site visit ');
      expect(response.statusCode, response.body).toBe(201);
      const created = leadStageSchema.parse(response.json());
      expect(created).toMatchObject({
        name: 'Site visit',
        kind: 'OPEN',
        sortOrder: 6,
        isActive: true,
        leadCount: 0,
      });
      const stages = await stagesOf(admin);
      expect(stages.map((stage) => stage.name)).toEqual([
        'New',
        'Contacted',
        'Qualified',
        'Proposal',
        'Negotiation',
        'Site visit',
        'Won',
        'Lost',
      ]);
      expect(stages.map((stage) => stage.sortOrder)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      const [audit] = await audits(admin.session.company.id, 'crm.leadStage.create');
      expect(audit).toMatchObject({
        entityType: 'leadStage',
        entityId: created.id,
        userId: admin.session.user.id,
        outcome: 'success',
        changes: { name: { to: 'Site visit' }, kind: { to: 'OPEN' }, sortOrder: { to: 6 } },
      });
    });

    it('refuses a blank name and a name already used in any case (field error on name)', async () => {
      const admin = await signUpAdmin(app, 'Stages Duplicate Co');
      const blank = await create(admin, '   ');
      expect(blank.statusCode).toBe(400);
      expect(fieldsOf(blank).map((field) => field.path)).toEqual(['name']);

      const taken = await create(admin, ' wON ');
      expect(taken.statusCode).toBe(400);
      expect(fieldsOf(taken)).toEqual([
        expect.objectContaining({ path: 'name', code: 'duplicate' }),
      ]);
      expect(await stagesOf(admin)).toHaveLength(7);
      expect(await audits(admin.session.company.id, 'crm.leadStage.create')).toHaveLength(0);
    });

    it('ignores a kind or company_id in the body: always OPEN, always the session company', async () => {
      const a = await signUpAdmin(app, 'Stages Body A Co');
      const b = await signUpAdmin(app, 'Stages Body B Co');
      const response = await b.browser.post(BASE, {
        name: 'Sneaky',
        kind: 'WON',
        companyId: a.session.company.id,
        company_id: a.session.company.id,
      });
      expect(response.statusCode, response.body).toBe(201);
      const created = leadStageSchema.parse(response.json());
      expect(created.kind).toBe('OPEN');
      const [row] = await tdb.db.select().from(leadStages).where(eq(leadStages.id, created.id));
      expect(row?.companyId).toBe(b.session.company.id);
      expect((await stagesOf(a)).map((stage) => stage.name)).not.toContain('Sneaky');
    });
  });

  describe('rename', () => {
    it('renames any kind (Won too), audited; the same name writes no audit row', async () => {
      const admin = await signUpAdmin(app, 'Stages Rename Co');
      const won = await stageNamed(admin, 'Won');
      const response = await rename(admin, won.id, ' Order received ');
      expect(response.statusCode, response.body).toBe(200);
      expect(leadStageSchema.parse(response.json())).toMatchObject({
        id: won.id,
        name: 'Order received',
        kind: 'WON',
        sortOrder: won.sortOrder,
      });
      const [audit] = await audits(admin.session.company.id, 'crm.leadStage.update');
      expect(audit).toMatchObject({
        entityId: won.id,
        changes: { name: { from: 'Won', to: 'Order received' } },
      });

      expect((await rename(admin, won.id, 'Order received')).statusCode).toBe(200);
      expect(await audits(admin.session.company.id, 'crm.leadStage.update')).toHaveLength(1);
    });

    it('may change only the case of its own name', async () => {
      const admin = await signUpAdmin(app, 'Stages Case Co');
      const fresh = await stageNamed(admin, 'New');
      const response = await rename(admin, fresh.id, 'NEW');
      expect(response.statusCode, response.body).toBe(200);
      expect(leadStageSchema.parse(response.json()).name).toBe('NEW');
    });

    it("refuses another stage's name in any case; the stage keeps its name", async () => {
      const admin = await signUpAdmin(app, 'Stages Rename Dup Co');
      const contacted = await stageNamed(admin, 'Contacted');
      const response = await rename(admin, contacted.id, 'proposal');
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)).toEqual([
        expect.objectContaining({ path: 'name', code: 'duplicate' }),
      ]);
      expect((await stageNamed(admin, 'Contacted')).id).toBe(contacted.id);
    });

    it('an unknown or malformed id is 404', async () => {
      const admin = await signUpAdmin(app, 'Stages 404 Co');
      expect((await rename(admin, UNKNOWN_ID, 'X')).statusCode).toBe(404);
      expect((await rename(admin, 'not-a-uuid', 'X')).statusCode).toBe(404);
      expect((await setActive(admin, UNKNOWN_ID, false)).statusCode).toBe(404);
    });
  });

  describe('reorder', () => {
    it('takes every OPEN id in a new order; Won and Lost stay last, audited', async () => {
      const admin = await signUpAdmin(app, 'Stages Reorder Co');
      const before = await stagesOf(admin);
      const open = openIds(before);
      const wanted = [...open].reverse();
      const response = await reorder(admin, wanted);
      expect(response.statusCode, response.body).toBe(200);
      const after = leadStageListResponseSchema.parse(response.json()).items;
      expect(after.map((stage) => stage.name)).toEqual([
        'Negotiation',
        'Proposal',
        'Qualified',
        'Contacted',
        'New',
        'Won',
        'Lost',
      ]);
      expect(after.map((stage) => stage.sortOrder)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect((await stagesOf(admin)).map((stage) => stage.id)).toEqual(
        after.map((stage) => stage.id),
      );
      const closed = before.filter((stage) => stage.kind !== 'OPEN').map((stage) => stage.id);
      const [audit] = await audits(admin.session.company.id, 'crm.leadStage.reorder');
      expect(audit).toMatchObject({
        entityType: 'leadStage',
        entityId: null,
        changes: { order: { from: [...open, ...closed], to: [...wanted, ...closed] } },
      });
    });

    it('the same order writes no audit row', async () => {
      const admin = await signUpAdmin(app, 'Stages Same Order Co');
      const response = await reorder(admin, openIds(await stagesOf(admin)));
      expect(response.statusCode, response.body).toBe(200);
      expect(await audits(admin.session.company.id, 'crm.leadStage.reorder')).toHaveLength(0);
    });

    it('a missing, repeated, extra (Won) or unknown id is 400 stage_order_mismatch, nothing moves', async () => {
      const admin = await signUpAdmin(app, 'Stages Mismatch Co');
      const stages = await stagesOf(admin);
      const open = openIds(stages);
      const won = stages.find((stage) => stage.kind === 'WON');
      const second = open[1] ?? '';
      const bodies = [
        open.slice(1),
        [...open.slice(1), second],
        [...open, won?.id ?? ''],
        [...open.slice(1), UNKNOWN_ID],
      ];
      for (const ids of bodies) {
        const response = await reorder(admin, ids);
        expect(response.statusCode, JSON.stringify(ids)).toBe(400);
        expect(fieldsOf(response)).toEqual([
          expect.objectContaining({ path: 'ids', code: 'stage_order_mismatch' }),
        ]);
      }
      expect((await stagesOf(admin)).map((stage) => stage.id)).toEqual(
        stages.map((stage) => stage.id),
      );
      expect(await audits(admin.session.company.id, 'crm.leadStage.reorder')).toHaveLength(0);
    });

    it("another company's stage id in the order is a mismatch, never a move", async () => {
      const a = await signUpAdmin(app, 'Stages Order A Co');
      const b = await signUpAdmin(app, 'Stages Order B Co');
      const aOpen = openIds(await stagesOf(a));
      const bOpen = openIds(await stagesOf(b));
      const response = await reorder(b, [...bOpen.slice(1), aOpen[0] ?? '']);
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response)[0]?.code).toBe('stage_order_mismatch');
      expect(openIds(await stagesOf(a))).toEqual(aOpen);
    });

    it('an empty list is refused by the contract', async () => {
      const admin = await signUpAdmin(app, 'Stages Empty Order Co');
      const response = await reorder(admin, []);
      expect(response.statusCode).toBe(400);
      expect(fieldsOf(response).map((field) => field.path)).toEqual(['ids']);
    });
  });

  describe('deactivate and activate', () => {
    it('deactivates and activates an OPEN stage, keeping its leads; each audited once', async () => {
      const admin = await signUpAdmin(app, 'Stages Active Co');
      const qualified = await stageNamed(admin, 'Qualified');
      await addLead(admin, { personName: 'Kept', source: 'PHONE', stageId: qualified.id });

      const off = await setActive(admin, qualified.id, false);
      expect(off.statusCode, off.body).toBe(200);
      expect(leadStageSchema.parse(off.json())).toMatchObject({ isActive: false, leadCount: 1 });
      // Already inactive: no change, no second row.
      expect((await setActive(admin, qualified.id, false)).statusCode).toBe(200);
      const deactivated = await audits(admin.session.company.id, 'crm.leadStage.deactivate');
      expect(deactivated).toHaveLength(1);
      expect(deactivated[0]).toMatchObject({
        entityId: qualified.id,
        changes: { isActive: { from: true, to: false } },
      });
      // Still listed (inactive), in its place.
      expect((await stagesOf(admin)).map((stage) => stage.name)).toContain('Qualified');

      const on = await setActive(admin, qualified.id, true);
      expect(leadStageSchema.parse(on.json()).isActive).toBe(true);
      expect(await audits(admin.session.company.id, 'crm.leadStage.activate')).toHaveLength(1);
    });

    it('Won and Lost are always active: deactivate and activate are 409', async () => {
      const admin = await signUpAdmin(app, 'Stages Closed Co');
      const stages = await stagesOf(admin);
      for (const stage of stages.filter((row) => row.kind !== 'OPEN')) {
        for (const active of [false, true]) {
          const response = await setActive(admin, stage.id, active);
          expect(response.statusCode, `${stage.name} ${String(active)}`).toBe(409);
          expect(errorOf(response).code).toBe('not_allowed');
        }
      }
      expect((await stagesOf(admin)).every((stage) => stage.isActive)).toBe(true);
    });

    it('the last active OPEN stage cannot be deactivated (409); the others can', async () => {
      const admin = await signUpAdmin(app, 'Stages Last Open Co');
      const open = (await stagesOf(admin)).filter((stage) => stage.kind === 'OPEN');
      const last = open.at(-1);
      if (!last) throw new Error('no open stage');
      for (const stage of open.slice(0, -1)) {
        expect((await setActive(admin, stage.id, false)).statusCode, stage.name).toBe(200);
      }
      const refused = await setActive(admin, last.id, false);
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused)).toMatchObject({ code: 'not_allowed' });
      expect(errorOf(refused).message).toContain(last.name);
      expect((await stageNamed(admin, last.name)).isActive).toBe(true);
      // A new lead starts in the only active OPEN stage left.
      const lead = await addLead(admin, { personName: 'Starts Last', source: 'PHONE' });
      expect(lead.stage).toEqual({ id: last.id, name: last.name, kind: 'OPEN' });
    });
  });

  describe('permissions', () => {
    it('every write needs masters.company.edit (403, nothing changed); reading does not', async () => {
      const admin = await signUpAdmin(app, 'Stages Perm Co');
      await addRole(admin, 'Company Viewer', ['masters.company.view', 'crm.lead.edit']);
      const viewer = await signInWithRole(app, admin, 'Company Viewer');
      const stages = await stagesOf(viewer);
      const open = openIds(stages);
      const first = open[0] ?? '';

      expect((await create(viewer, 'Nope')).statusCode).toBe(403);
      expect((await rename(viewer, first, 'Nope')).statusCode).toBe(403);
      expect((await reorder(viewer, [...open].reverse())).statusCode).toBe(403);
      expect((await setActive(viewer, first, false)).statusCode).toBe(403);
      expect((await setActive(viewer, first, true)).statusCode).toBe(403);
      expect(await stagesOf(admin)).toEqual(stages);

      await addRole(admin, 'Company Editor', ['masters.company.view', 'masters.company.edit']);
      const editor = await signInWithRole(app, admin, 'Company Editor');
      expect((await create(editor, 'Allowed')).statusCode).toBe(201);
    });
  });

  describe('dashboard pipeline widget follows the stages', () => {
    async function pipelinePoints(as: SignedInUser) {
      const response = await as.browser.get('/api/dashboard/widgets/pipeline');
      expect(response.statusCode, response.body).toBe(200);
      return chartWidgetDataSchema.parse(response.json()).points;
    }

    it('open leads’ value per OPEN stage, in the new stage order, renamed, Won / Lost left out', async () => {
      const admin = await signUpAdmin(app, 'Stages Pipeline Co');
      const stages = await stagesOf(admin);
      const id = (name: string) => stages.find((stage) => stage.name === name)?.id ?? '';
      await addLead(admin, { personName: 'P1', source: 'PHONE', expectedValue: '100' });
      await addLead(admin, { personName: 'P2', source: 'PHONE', expectedValue: '50.25' });
      await addLead(admin, {
        personName: 'P3',
        source: 'PHONE',
        stageId: id('Negotiation'),
        expectedValue: '700',
      });
      await addLead(admin, {
        personName: 'P4',
        source: 'PHONE',
        stageId: id('Won'),
        expectedValue: '9999',
      });
      await addLead(admin, {
        personName: 'P5',
        source: 'PHONE',
        stageId: id('Lost'),
        expectedValue: '8888',
      });
      await reorder(admin, [
        id('Negotiation'),
        id('New'),
        id('Contacted'),
        id('Qualified'),
        id('Proposal'),
      ]);
      await rename(admin, id('Contacted'), 'Called');

      expect(await pipelinePoints(admin)).toEqual([
        { key: id('Negotiation'), label: 'Negotiation', value: '700.00' },
        { key: id('New'), label: 'New', value: '150.25' },
        { key: id('Contacted'), label: 'Called', value: '0.00' },
        { key: id('Qualified'), label: 'Qualified', value: '0.00' },
        { key: id('Proposal'), label: 'Proposal', value: '0.00' },
      ]);
    });

    it('an inactive OPEN stage shows only while leads are still in it', async () => {
      const admin = await signUpAdmin(app, 'Stages Pipeline Inactive Co');
      const stages = await stagesOf(admin);
      const id = (name: string) => stages.find((stage) => stage.name === name)?.id ?? '';
      await addLead(admin, {
        personName: 'Q1',
        source: 'PHONE',
        stageId: id('Qualified'),
        expectedValue: '10',
      });
      await setActive(admin, id('Qualified'), false);
      await setActive(admin, id('Proposal'), false);
      const labels = (await pipelinePoints(admin)).map((point) => point.label);
      expect(labels).toEqual(['New', 'Contacted', 'Qualified', 'Negotiation']);

      const other = await signUpAdmin(app, 'Stages Pipeline Other Co');
      expect((await pipelinePoints(other)).every((point) => point.value === '0.00')).toBe(true);
    });
  });

  describe('isolation', () => {
    it("company B cannot rename, deactivate or activate company A's stage (404)", async () => {
      const a = await signUpAdmin(app, 'Stages Iso A Co');
      const b = await signUpAdmin(app, 'Stages Iso B Co');
      const aStages = await stagesOf(a);
      const target = aStages.find((stage) => stage.name === 'Contacted');
      if (!target) throw new Error('no Contacted stage');

      expect((await rename(b, target.id, 'Stolen')).statusCode).toBe(404);
      expect((await setActive(b, target.id, false)).statusCode).toBe(404);
      expect((await setActive(b, target.id, true)).statusCode).toBe(404);
      expect(await stagesOf(a)).toEqual(aStages);

      const bIds = new Set((await stagesOf(b)).map((stage) => stage.id));
      expect(aStages.some((stage) => bIds.has(stage.id))).toBe(false);
    });

    it("each company's names are its own: B renames and adds without touching A", async () => {
      const a = await signUpAdmin(app, 'Stages Names A Co');
      const b = await signUpAdmin(app, 'Stages Names B Co');
      expect((await create(a, 'Demo')).statusCode).toBe(201);
      // The same name in another company is allowed.
      expect((await create(b, 'Demo')).statusCode).toBe(201);
      const bNew = (await stagesOf(b)).find((stage) => stage.name === 'New');
      expect((await rename(b, bNew?.id ?? '', 'Fresh')).statusCode).toBe(200);
      expect((await stagesOf(a)).map((stage) => stage.name)).toEqual([
        'New',
        'Contacted',
        'Qualified',
        'Proposal',
        'Negotiation',
        'Demo',
        'Won',
        'Lost',
      ]);
      // A's lead counts never include B's leads.
      await addLead(b, { personName: 'B Lead', source: 'PHONE' });
      expect((await stagesOf(a)).every((stage) => stage.leadCount === 0)).toBe(true);
    });
  });
});
