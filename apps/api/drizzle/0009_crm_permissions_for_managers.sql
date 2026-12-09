-- CRM screens were added to the permission registry (2026-12-09). New companies get them through
-- DEFAULT_ROLES at sign-up (Manager = every non-settings permission). Existing companies' default
-- Manager role gets the same CRM permissions here; Admin needs nothing (it has every permission);
-- Staff and custom roles are left to the company admin.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES
  ('crm.lead.view'),
  ('crm.lead.create'),
  ('crm.lead.edit'),
  ('crm.lead.export'),
  ('crm.contact.view'),
  ('crm.contact.create'),
  ('crm.contact.edit'),
  ('crm.contact.deactivate'),
  ('crm.contact.export'),
  ('crm.followUp.view'),
  ('crm.followUp.create'),
  ('crm.followUp.edit'),
  ('crm.followUp.export'),
  ('crm.opportunity.view'),
  ('crm.opportunity.create'),
  ('crm.opportunity.edit'),
  ('crm.opportunity.export')
) AS p("permission")
WHERE r."name" = 'Manager' AND r."is_default"
ON CONFLICT DO NOTHING;
