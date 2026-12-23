/**
 * The quotation stage (owner 2026-12-23): `PUT /api/crm/lead-stages/quotation-stage` marks the
 * OPEN, active stage a lead moves to when a quotation is created for it. New companies start with
 * Proposal; at most one is marked; null clears it; only a real change is audited; the mark stays
 * through a rename, a reorder and a deactivation; `masters.company.edit` and tenant isolation.
 * What a quotation does with the mark is tested in `sales/quotation/quotation-lead.test.ts`.
 */
import { leadStageListResponseSchema, leadStageSchema, type LeadStage } from '@erp/shared';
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
  LEAD_STAGES_URL,
  leadStageNamed,
  leadStagesOf,
  putQuotationStage,
} from '../../sales/quotation/test-support.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import { addRole, fieldsOf } from '../lead/test-support.js';

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

describe.skipIf(testDatabaseUrl() === null)('quotation stage (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const markedNames = (stages: readonly LeadStage[]) =>
    stages.filter((stage) => stage.isQuotationStage).map((stage) => stage.name);

  const markedOf = async (as: SignedInUser) => markedNames(await leadStagesOf(as));

  async function choose(as: SignedInUser, stageId: string | null): Promise<LeadStage[]> {
    const response = await putQuotationStage(as, stageId);
    expect(response.statusCode, response.body).toBe(200);
    return leadStageListResponseSchema.parse(response.json()).items;
  }

  function audits(as: SignedInUser) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, as.session.company.id),
          eq(auditLog.action, 'crm.leadStage.quotationStage'),
        ),
      );
  }

  function setActive(as: SignedInUser, id: string, active: boolean) {
    return as.browser.post(`${LEAD_STAGES_URL}/${id}/${active ? 'activate' : 'deactivate'}`);
  }

  describe('choosing the stage', () => {
    it('a new company starts with Proposal marked, and only Proposal; a new stage is not marked', async () => {
      const admin = await signUpAdmin(app, 'Mark Default Co');
      expect(await markedOf(admin)).toEqual(['Proposal']);
      const added = await admin.browser.post(LEAD_STAGES_URL, { name: 'Site visit' });
      expect(added.statusCode, added.body).toBe(201);
      expect(leadStageSchema.parse(added.json()).isQuotationStage).toBe(false);
      expect(await markedOf(admin)).toEqual(['Proposal']);
    });

    it('moves the mark to another stage, answers the whole pipeline and audits it once', async () => {
      const admin = await signUpAdmin(app, 'Mark Move Co');
      const before = await leadStagesOf(admin);
      const qualified = await leadStageNamed(admin, 'Qualified');
      const after = await choose(admin, qualified.id);
      expect(markedNames(after)).toEqual(['Qualified']);
      // Nothing but the mark changed: same stages, order and active flags.
      expect(after).toEqual(
        before.map((stage) => ({ ...stage, isQuotationStage: stage.id === qualified.id })),
      );
      expect(await leadStagesOf(admin)).toEqual(after);
      const rows = await audits(admin);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        entityType: 'leadStage',
        userId: admin.session.user.id,
        outcome: 'success',
      });
      const proposal = before.find((stage) => stage.name === 'Proposal');
      expect(rows[0]?.changes).toEqual({
        quotationStageId: { from: proposal?.id, to: qualified.id },
      });
    });

    it('the same choice again writes no audit row', async () => {
      const admin = await signUpAdmin(app, 'Mark Same Co');
      const proposal = await leadStageNamed(admin, 'Proposal');
      expect(markedNames(await choose(admin, proposal.id))).toEqual(['Proposal']);
      expect(await audits(admin)).toHaveLength(0);
    });

    it('null clears the mark (audited); clearing again is no change; it can be set again', async () => {
      const admin = await signUpAdmin(app, 'Mark Clear Co');
      const proposal = await leadStageNamed(admin, 'Proposal');
      expect(markedNames(await choose(admin, null))).toEqual([]);
      expect(await audits(admin)).toHaveLength(1);
      expect(markedNames(await choose(admin, null))).toEqual([]);
      expect(await audits(admin)).toHaveLength(1);
      expect(markedNames(await choose(admin, proposal.id))).toEqual(['Proposal']);
      expect(await audits(admin)).toHaveLength(2);
    });

    it('two saves at the same time leave exactly one stage marked', async () => {
      const admin = await signUpAdmin(app, 'Mark Race Co');
      const [contacted, negotiation] = [
        await leadStageNamed(admin, 'Contacted'),
        await leadStageNamed(admin, 'Negotiation'),
      ];
      const responses = await Promise.all([
        putQuotationStage(admin, contacted.id),
        putQuotationStage(admin, negotiation.id),
      ]);
      expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
      const marked = await markedOf(admin);
      expect(marked).toHaveLength(1);
      expect(['Contacted', 'Negotiation']).toContain(marked[0]);
    });
  });

  describe('refused choices', () => {
    it('Won, Lost, an inactive and an unknown stage are field errors on stageId; nothing changes', async () => {
      const admin = await signUpAdmin(app, 'Mark Refuse Co');
      const contacted = await leadStageNamed(admin, 'Contacted');
      expect((await setActive(admin, contacted.id, false)).statusCode).toBe(200);
      const refused = {
        Won: (await leadStageNamed(admin, 'Won')).id,
        Lost: (await leadStageNamed(admin, 'Lost')).id,
        inactive: contacted.id,
        unknown: UNKNOWN_ID,
      };
      for (const [name, stageId] of Object.entries(refused)) {
        const response = await putQuotationStage(admin, stageId);
        expect(response.statusCode, name).toBe(400);
        expect(
          fieldsOf(response).map((field) => field.path),
          name,
        ).toEqual(['stageId']);
      }
      expect(await markedOf(admin)).toEqual(['Proposal']);
      expect(await audits(admin)).toHaveLength(0);
    });

    it('a missing or malformed stageId is refused by the contract, never read as "clear"', async () => {
      const admin = await signUpAdmin(app, 'Mark Body Co');
      for (const payload of [{}, { stageId: 'x' }, { stageId: '' }]) {
        const response = await admin.browser.request({
          method: 'PUT',
          url: `${LEAD_STAGES_URL}/quotation-stage`,
          payload,
        });
        expect(response.statusCode, JSON.stringify(payload)).toBe(400);
        expect(fieldsOf(response).map((field) => field.path)).toEqual(['stageId']);
      }
      expect(await markedOf(admin)).toEqual(['Proposal']);
    });
  });

  describe('the mark belongs to the stage, not to its name, place or state', () => {
    it('stays through a rename and a reorder', async () => {
      const admin = await signUpAdmin(app, 'Mark Rename Co');
      const proposal = await leadStageNamed(admin, 'Proposal');
      const renamed = await admin.browser.request({
        method: 'PATCH',
        url: `${LEAD_STAGES_URL}/${proposal.id}`,
        payload: { name: 'Quote sent' },
      });
      expect(leadStageSchema.parse(renamed.json())).toMatchObject({
        id: proposal.id,
        isQuotationStage: true,
      });
      const open = (await leadStagesOf(admin)).filter((stage) => stage.kind === 'OPEN');
      const reordered = await admin.browser.request({
        method: 'PUT',
        url: `${LEAD_STAGES_URL}/order`,
        payload: { ids: open.map((stage) => stage.id).reverse() },
      });
      expect(reordered.statusCode, reordered.body).toBe(200);
      expect(markedNames(leadStageListResponseSchema.parse(reordered.json()).items)).toEqual([
        'Quote sent',
      ]);
    });

    it('stays while the stage is inactive, and is there when it is active again', async () => {
      const admin = await signUpAdmin(app, 'Mark Inactive Co');
      const proposal = await leadStageNamed(admin, 'Proposal');
      const off = await setActive(admin, proposal.id, false);
      expect(leadStageSchema.parse(off.json())).toMatchObject({
        isActive: false,
        isQuotationStage: true,
      });
      const on = await setActive(admin, proposal.id, true);
      expect(leadStageSchema.parse(on.json())).toMatchObject({
        isActive: true,
        isQuotationStage: true,
      });
      expect(await audits(admin)).toHaveLength(0);
    });
  });

  describe('permissions and isolation', () => {
    it('needs masters.company.edit: 403 without it (CRM rights do not help), 401 anonymous', async () => {
      const admin = await signUpAdmin(app, 'Mark Permission Co');
      const qualified = await leadStageNamed(admin, 'Qualified');
      await addRole(admin, 'Mark CRM', ['masters.company.view', 'crm.lead.view', 'crm.lead.edit']);
      const crm = await signInWithRole(app, admin, 'Mark CRM');
      expect((await putQuotationStage(crm, qualified.id)).statusCode).toBe(403);
      expect((await putQuotationStage(crm, null)).statusCode).toBe(403);
      const anonymous = await new Browser(app).request({
        method: 'PUT',
        url: `${LEAD_STAGES_URL}/quotation-stage`,
        payload: { stageId: null },
      });
      expect(anonymous.statusCode).toBe(401);
      expect(await markedOf(admin)).toEqual(['Proposal']);

      await addRole(admin, 'Mark Editor', ['masters.company.view', 'masters.company.edit']);
      const editor = await signInWithRole(app, admin, 'Mark Editor');
      expect(markedNames(await choose(editor, qualified.id))).toEqual(['Qualified']);
      // Every signed-in user reads which stage is marked.
      expect(await markedOf(crm)).toEqual(['Qualified']);
    });

    it("company B cannot choose A's stage, and B's own choice never touches A", async () => {
      const a = await signUpAdmin(app, 'Mark Iso A Co');
      const b = await signUpAdmin(app, 'Mark Iso B Co');
      const aStages = await leadStagesOf(a);
      const aQualified = await leadStageNamed(a, 'Qualified');

      const refused = await putQuotationStage(b, aQualified.id);
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused).map((field) => field.path)).toEqual(['stageId']);
      expect(refused.body).not.toContain('Qualified');
      expect(await markedOf(b)).toEqual(['Proposal']);

      // A's company id in the body is ignored: B's stage is marked, in B.
      const bContacted = await leadStageNamed(b, 'Contacted');
      const response = await b.browser.request({
        method: 'PUT',
        url: `${LEAD_STAGES_URL}/quotation-stage`,
        payload: {
          stageId: bContacted.id,
          companyId: a.session.company.id,
          company_id: a.session.company.id,
        },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(await markedOf(b)).toEqual(['Contacted']);
      await choose(b, null);
      expect(await leadStagesOf(a)).toEqual(aStages);
      const stored = await tdb.db
        .select({ id: leadStages.id })
        .from(leadStages)
        .where(
          and(
            eq(leadStages.companyId, a.session.company.id),
            eq(leadStages.isQuotationStage, true),
          ),
        );
      expect(stored).toEqual([{ id: (await leadStageNamed(a, 'Proposal')).id }]);
      expect(await audits(a)).toHaveLength(0);
    });
  });
});
