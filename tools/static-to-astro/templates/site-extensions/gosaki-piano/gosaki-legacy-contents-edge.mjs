/** Local and staging only. Default off. Production Save does not read this flag. */
export const GOSAKI_LEGACY_CONTENTS_EDGE_ENV = "PUBLIC_GOSAKI_LEGACY_CONTENTS_EDGE_ENABLED";

/**
 * @param {Record<string, unknown> | undefined} env
 * @returns {boolean}
 */
export function isGosakiLegacyContentsEdgeEnabled(env) {
  return String(env?.[GOSAKI_LEGACY_CONTENTS_EDGE_ENV] ?? "").trim() === "true";
}

/**
 * @param {Record<string, unknown> | undefined} env
 * @param {unknown} fromEnv
 * @param {string} fallback
 * @returns {string}
 */
export function resolveLegacyContentsEdgeEndpoint(env, fromEnv, fallback) {
  if (!isGosakiLegacyContentsEdgeEnabled(env)) return "";
  const value = String(fromEnv ?? "").trim();
  return value || fallback;
}
