import { adminClient, emailOTPClient, organizationClient } from "better-auth/client/plugins";
import { adminAc, defaultRoles, memberAc } from "better-auth/plugins/organization/access";
import { createAuthClient } from "better-auth/react";

/**
 * Every call returns its data or throws, so a TanStack mutation's `onError` sees every failure.
 * Read a failure with `authFailureOf`, whose message is the server's.
 */
export const authClient = createAuthClient({
  fetchOptions: { throw: true },
  plugins: [
    adminClient(),
    emailOTPClient(),
    organizationClient({
      roles: { ...defaultRoles, admin: adminAc, editor: memberAc, viewer: memberAc },
    }),
  ],
});
