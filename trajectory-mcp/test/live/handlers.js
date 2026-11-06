import { protocolCases } from "./protocol-cases.js";
import { recordCases } from "./record-cases.js";
import { transportCases } from "./transport-cases.js";

export const handlers = { ...protocolCases, ...recordCases, ...transportCases };
