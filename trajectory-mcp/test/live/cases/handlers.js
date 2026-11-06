import { identityCases } from "./identity-cases.js";
import { protocolCases } from "./protocol-cases.js";
import { rolloutCases } from "./rollout-cases.js";
import { sqliteCases } from "./sqlite-cases.js";
import { budgetCases } from "./budget-cases.js";
import { transportCases } from "./transport-cases.js";

export const handlers = {
  ...protocolCases,
  ...identityCases,
  ...rolloutCases,
  ...sqliteCases,
  ...budgetCases,
  ...transportCases,
};
