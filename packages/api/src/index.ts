export { handlers, specHandlers } from "./handlers"
export { dataHandlers } from "./data-handlers"
export {
  ensureSeedPages,
  ensureSeedRoles,
  ensureSeedUsers,
  pageSeeds,
  pages,
  resetDb,
  resetTokens,
  roleSeeds,
  roles,
  seedDb,
  tasks,
  users,
} from "./collections"
export {
  getUserByAccessToken,
  googleLogin,
  latestPendingResetToken,
  loginUser,
  refreshAccessToken,
  registerUser,
  requestPasswordReset,
  resetPassword,
  toPublicUser,
} from "./service"
export type { AuthResponseBody, PublicUser, ServiceResult } from "./service"
export type {
  ResetTokenEntity,
  ResetTokenRecord,
  RoleEntity,
  RoleRecord,
  RoleStatus,
  RoleSummary,
  TaskEntity,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  UserEntity,
  UserRecord,
  PageEntity,
} from "./collections"
export type { TokenClaims } from "./auth"
export {
  effectivePageAccess,
  findEffectivePageAccess,
  isPageAdmin,
  PAGE_IDS,
  pageSubjectKey,
  resolveHomePageId,
} from "./page-access"
export type {
  EffectivePageAccess,
  PageAccessActor,
  PageAccessMode,
  PageId,
  PagePermissionLevel,
  PagePermissionRef,
  PageRecordShape,
  PageSubjectRef,
  PageSubjectType,
} from "./page-access"
/** Generated contract types (ADR-0001); consumers must not redeclare shapes. */
export type { components, operations, paths } from "./generated/api"
