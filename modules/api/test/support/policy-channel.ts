/**
 * A customer portal bound to a list of policies in its token (bindsTo:
 * 'policies', ADR 0016), as installations that keep that binding have it. The
 * default customer-channel binds to a customer instead (ADR 0048), so tests of
 * the policies binding use this role.
 */
import { DEFAULT_ROLES, type RoleDefinitions } from '../../src/permissions.ts';
import type { AppDeps } from '../../src/app.ts';

export const POLICY_CHANNEL_ROLES: RoleDefinitions = {
  ...DEFAULT_ROLES,
  'policy-channel': { ...DEFAULT_ROLES['customer-channel']!, bindsTo: 'policies' },
};

/** The installation's dependencies with these roles in place of its stored role settings. */
export function withPolicyChannel<T extends Partial<AppDeps>>(deps: T): Omit<T, 'access'> & { roles: RoleDefinitions } {
  const { access: _access, ...rest } = deps;
  return { ...rest, roles: POLICY_CHANNEL_ROLES };
}
