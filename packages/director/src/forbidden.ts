/** Static scan: tokens that must never appear in any Luau we ship. Comments count too. */
export const FORBIDDEN_TOKENS = [
  "SavePlace", "Publish", "HttpService", "DataStore", "MarketplaceService", "TeleportService",
  "require(", "loadstring", "Instance.new", ":Destroy()", "setfenv", "getfenv", "ScriptContext",
  "InsertService", "AssetService", "PolicyService", "MessagingService", "CloudService",
] as const;

export function scanForbidden(source: string): string[] {
  return FORBIDDEN_TOKENS.filter((t) => source.includes(t));
}
