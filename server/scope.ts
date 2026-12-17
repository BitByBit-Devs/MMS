/** Helpers for building safe SQL with numbered parameters, and the "own groups only" rule. */
import type { Ctx } from './http.js';

export class Params {
  values: unknown[] = [];
  /** Adds a value and returns its placeholder ($1, $2…). Never put user input straight into SQL. */
  add(v: unknown): string {
    this.values.push(v);
    return `$${this.values.length}`;
  }
}

/**
 * For leaders whose role only covers their own groups: people in the departments they lead or assist,
 * the cells they lead or assist, and themselves. Everyone else: no limit.
 */
export function peopleScope(ctx: Ctx, p: Params, alias = 'p'): string {
  const u = ctx.user;
  if (!u || !u.groupScoped) return 'true';
  if (!u.person_id) return 'false';
  const me = p.add(u.person_id);
  return `(${alias}.id = ${me}
    OR ${alias}.id IN (SELECT dm.person_id FROM department_members dm WHERE dm.department_id IN
        (SELECT department_id FROM department_members WHERE person_id = ${me} AND role IN ('leader', 'assistant')))
    OR ${alias}.id IN (SELECT cm.person_id FROM cell_members cm JOIN cells c ON c.id = cm.cell_id
        WHERE c.leader_id = ${me} OR c.assistant_id = ${me}))`;
}

export const CONTACT_FIELDS = ['phone', 'phone2', 'email', 'address', 'digital_address', 'birth_day', 'birth_month', 'birth_year', 'emergency_name', 'emergency_phone'] as const;

/** Removes contact details for people who may not see them. */
export function maskContact<T extends Record<string, unknown>>(ctx: Ctx, row: T): T {
  if (ctx.user?.perms.has('people.contact')) return row;
  const out = { ...row };
  for (const f of CONTACT_FIELDS) if (f in out) (out as Record<string, unknown>)[f] = null;
  return out;
}

export const paging = (ctx: Ctx, maxLimit = 200) => {
  const limit = Math.min(maxLimit, Math.max(1, Number(ctx.query.get('limit')) || 50));
  const page = Math.max(1, Number(ctx.query.get('page')) || 1);
  return { limit, offset: (page - 1) * limit, page };
};
