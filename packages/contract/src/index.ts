import type {
  InferContractRouterInputs,
  InferContractRouterOutputs,
  RouterContractClient,
} from "@orpc/contract";

import { collectionContract } from "./collection/collection-contract.ts";
import { interactionContract } from "./interaction/interaction-contract.ts";
import { organizationContract } from "./organization/organization-contract.ts";
import { waitlistContract } from "./waitlist/waitlist-contract.ts";

/** The API's single source of truth: @repo/service implements it, clients type against it. */
export const contract = {
  collection: collectionContract,
  interaction: interactionContract,
  organization: organizationContract,
  waitlist: waitlistContract,
};

type Contract = typeof contract;

export type ContractClient = RouterContractClient<Contract>;

/**
 * Inference helpers for input types
 * @example
 * type CollectionByIdInput = RouterInputs['collection']['byId']
 *      ^? { collectionId: string }
 *
 * @public
 **/
export type RouterInputs = InferContractRouterInputs<Contract>;

/**
 * Inference helpers for output types
 * @example
 * type CollectionListOutput = RouterOutputs['collection']['list']
 *      ^? CollectionSummary[]
 **/
export type RouterOutputs = InferContractRouterOutputs<Contract>;
