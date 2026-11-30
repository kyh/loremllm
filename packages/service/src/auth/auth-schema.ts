import { authMetadata } from "@repo/contract/organization/organization-schema";

import { zJsonString } from "./utils.ts";

export const authMetadataSchema = zJsonString.pipe(authMetadata);
