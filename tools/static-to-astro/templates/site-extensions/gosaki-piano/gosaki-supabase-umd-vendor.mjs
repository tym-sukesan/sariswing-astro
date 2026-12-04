/**
 * Gosaki admin pages load this exact @supabase/supabase-js UMD.
 * The file is copied into the generated site public directory by
 * applyGosakiStagingReadOnlyAdmin. It is not an npm dependency.
 */

export const GOSAKI_SUPABASE_JS_VERSION = "2.50.0";
export const GOSAKI_SUPABASE_UMD_PUBLIC_PATH = "vendor/supabase-js/2.50.0/umd/supabase.js";
export const GOSAKI_SUPABASE_UMD_INTEGRITY =
  "sha384-K0oxqktRvaThvYgGL4G+OK2Ih6VS6Uyu7j3+7WJgp/uWM0Yv6Xi4YEiw0BB+mPfi";

/**
 * @param {string | undefined | null} baseUrl Astro BASE_URL, with or without a trailing slash.
 * @returns {string}
 */
export function gosakiSupabaseUmdSrc(baseUrl) {
  const raw = String(baseUrl ?? "/");
  if (!raw.startsWith("/") || raw.startsWith("//")) {
    throw new Error("Gosaki Supabase UMD base must be a site path");
  }
  const base = raw.endsWith("/") ? raw : `${raw}/`;
  return `${base}${GOSAKI_SUPABASE_UMD_PUBLIC_PATH}`;
}
