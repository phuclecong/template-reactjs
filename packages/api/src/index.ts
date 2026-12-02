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
  isPageSlug,
  isReservedSlug,
  PAGE_DESCRIPTION_MAX,
  PAGE_ICON_NAMES,
  PAGE_ORDER_MAX,
  PAGE_ORDER_MIN,
  PAGE_SECTIONS,
  PAGE_SEEDED_SLUGS,
  PAGE_SLUG_PATTERN,
  PAGE_STATUSES,
  PAGE_TITLE_MAX,
  RESERVED_SLUGS,
  resolveLocalizedText,
} from "./page-definition"
export type {
  LocalizedDescription,
  LocalizedText,
  PageIconName,
  PageSection,
  PageStatus,
} from "./page-definition"
export {
  effectivePageAccess,
  findEffectivePageAccess,
  isPageAdmin,
  PAGE_IDS,
  pageSubjectKey,
  resolveHomePageId,
} from "./page-access"
export { endpointAllows, requireEndpoint } from "./page-endpoint-access"
export type {
  EndpointGuard,
  EndpointRequestTarget,
} from "./page-endpoint-access"
export type {
  EndpointClaim,
  EndpointLevel,
  ManifestEndpointClaim,
  PageManifestInput,
} from "./page-endpoint-manifest"
export { PAGE_ENDPOINTS } from "./generated/page-endpoints"
export type { GeneratedPageEndpointClaim } from "./generated/page-endpoints"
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
