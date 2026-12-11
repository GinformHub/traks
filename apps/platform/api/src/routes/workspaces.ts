import { Hono } from 'hono';
import { z } from 'zod';
import { validate } from '../lib/validate';
import { and, eq, sql } from 'drizzle-orm';
import { requireAuth } from '../middleware/auth';
import { accounts, users, workspaces, workspaceMembers } from '../db/schema';
import { ensureDefaultWorkspace, getMembership } from '../lib/workspaces';
import { roleAllows } from '../lib/permissions';
import type { Bindings, Variables } from '../types';

// Lifecycle (create/rename/delete, invitations, member removal) is handled
// by the Better Auth organization plugin under /api/auth/organization/*.
// These routes are the reads the plugin doesn't provide: the switcher's
// role+siteCount aggregation (plus first-run bootstrap) and a members list
// joined with user identity.
const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const staffSchema = z.object({ email: z.string().trim().toLowerCase().email() });

export const workspacesRoute = app
  // List the caller's workspaces. Also the bootstrap point: guarantees a
  // default workspace exists and legacy sites are adopted into it.
  .get('/', requireAuth, async c => {
    const userId = c.get('userId')!;
    const db = c.get('db')!;

    await ensureDefaultWorkspace(db, userId);

    const rows = await db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        slug: workspaces.slug,
        logo: workspaces.logo,
        role: workspaceMembers.role,
        createdAt: workspaces.createdAt,
        siteCount: sql<number>`(SELECT count(*) FROM sites WHERE sites.workspace_id = ${workspaces.id})`,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .where(eq(workspaceMembers.userId, userId))
      .orderBy(workspaces.createdAt);

    return c.json({ data: rows });
  })

  // List members (owners only - members don't get the workspace roster)
  .get('/:id/members', requireAuth, async c => {
    const userId = c.get('userId')!;
    const workspaceId = c.req.param('id');
    const db = c.get('db')!;

    const membership = await getMembership(db, workspaceId, userId);
    if (!membership) return c.json({ error: 'Not found' }, 404);
    if (!roleAllows(membership.role, { roster: ['read'] })) {
      return c.json({ error: 'Only workspace owners can view members' }, 403);
    }

    const members = await db
      .select({
        userId: workspaceMembers.userId,
        role: workspaceMembers.role,
        email: users.email,
        name: users.name,
        joinedAt: workspaceMembers.createdAt,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .where(eq(workspaceMembers.workspaceId, workspaceId))
      .orderBy(workspaceMembers.createdAt);

    return c.json({ data: members });
  })

  // Add an existing GINFORM staff account (someone who has signed in with
  // Authentik) as an owner of this workspace. Staff SSO users cannot accept
  // email invites - their account is created by the identity provider - so
  // this is how a colleague is given access to a client workspace.
  .post('/:id/staff', requireAuth, validate('json', staffSchema), async c => {
    const userId = c.get('userId')!;
    const workspaceId = c.req.param('id');
    const db = c.get('db')!;

    const membership = await getMembership(db, workspaceId, userId);
    if (!membership) return c.json({ error: 'Not found' }, 404);
    if (!roleAllows(membership.role, { roster: ['read'] })) {
      return c.json({ error: 'Only workspace owners can add staff' }, 403);
    }

    const email = c.req.valid('json').email;

    const [target] = await db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (!target) {
      return c.json(
        {
          error:
            'That person has not signed in with GINFORM yet. Ask them to sign in once, then add them.',
        },
        404
      );
    }
    const [sso] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.userId, target.id), eq(accounts.providerId, 'authentik')))
      .limit(1);
    if (!sso) {
      return c.json(
        {
          error:
            'That email belongs to an email/password account. Staff owners must sign in with GINFORM.',
        },
        409
      );
    }

    await db
      .insert(workspaceMembers)
      .values({ workspaceId, userId: target.id, role: 'owner' })
      .onConflictDoUpdate({
        target: [workspaceMembers.workspaceId, workspaceMembers.userId],
        set: { role: 'owner' },
      });

    return c.json({
      data: { userId: target.id, email: target.email, name: target.name, role: 'owner' },
    });
  });
