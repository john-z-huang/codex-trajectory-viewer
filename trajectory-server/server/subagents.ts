/** 子代理身份、活动证据与关联结果的公共入口。 */
export {
  isGuardianSession,
  subagentMetadataFromSession,
} from "./subagents/identity.js";
export { subagentActivityFromRollout } from "./subagents/activities.js";
export { linkSubagents } from "./subagents/links.js";
