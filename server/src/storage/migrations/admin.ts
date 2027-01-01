// Steps for the tables of claims, tokens, subject verification, endorsements and both audit logs.
// Append only. Never edit a step that has been released. Names start with "admin-".
// query_indexes.ts shows the shape of a step.
import type { Step } from "./index.js";

export const adminSteps: Step[] = [];
