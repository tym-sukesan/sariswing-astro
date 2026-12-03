/**
 * Gosaki Link HTTP auth and GitHub handoff.
 * Site is fixed to gosaki-piano. can_write_site runs with the caller JWT.
 * GitHub is not contacted until that check succeeds. This does not start a deploy.
 */

const GOSAKI_LINK_WRITE_SITE_SLUG = "gosaki-piano";

export async function handleGosakiLinkSaveHttp(req, deps) {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: deps.corsHeaders });
  }
  if (req.method !== "POST") {
    return deps.jsonResponse({ error: "Method not allowed", retry: false }, 405);
  }

  const hostError = deps.assertGosakiLinkSupabaseHost(deps.getEnv("SUPABASE_URL"));
  if (hostError) {
    return deps.jsonResponse({ error: hostError, retry: false }, 403);
  }

  const authorizationHeader = req.headers.get("Authorization");
  if (!deps.extractBearerToken(authorizationHeader)) {
    return deps.jsonResponse({ error: "Unauthorized", detail: "Missing Authorization header", retry: false }, 401);
  }

  const supabaseUrl = deps.getEnv("SUPABASE_URL") ?? "";
  const anonKey = deps.getEnv("SUPABASE_ANON_KEY") ?? "";
  if (!anonKey) {
    return deps.jsonResponse({ error: "Server configuration error", retry: false }, 500);
  }

  let client;
  try {
    client = deps.createUserJwtSupabaseClient({
      supabaseUrl,
      anonKey,
      authorizationHeader: authorizationHeader ?? "",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "auth client failed";
    const status = /Bearer token is required|SUPABASE_ANON_KEY/i.test(message) ? 401 : 403;
    return deps.jsonResponse({ error: "Unauthorized", detail: message, retry: false }, status);
  }

  let userResult;
  try {
    userResult = await client.auth.getUser();
  } catch {
    return deps.jsonResponse({ error: "Unauthorized", detail: "Invalid session", retry: false }, 401);
  }
  const user = userResult?.data?.user;
  if (userResult?.error || !user || typeof user.id !== "string" || !user.id.trim()) {
    return deps.jsonResponse(
      { error: "Unauthorized", detail: userResult?.error?.message ?? "Invalid session", retry: false },
      401,
    );
  }

  const write = await deps.assertCanWriteSiteForSiteSlug(client, GOSAKI_LINK_WRITE_SITE_SLUG);
  if (!write.ok) {
    return deps.jsonResponse(
      {
        error: write.status === 401 ? "Unauthorized" : "Forbidden",
        detail: write.errors?.[0] ?? "Forbidden",
        retry: false,
      },
      write.status,
    );
  }

  const auth = deps.getGitHubContentsAuth();
  if (!auth || auth.repo !== deps.expectedRepo) {
    return deps.jsonResponse({ error: "GitHub repo is not configured for Gosaki", retry: false }, 403);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return deps.jsonResponse({ error: "Invalid JSON body", retry: false }, 400);
  }

  let result;
  try {
    result = await deps.handleGosakiLinkRequest({
      user,
      body,
      repo: auth.repo,
      github: {
        get: (input) => deps.getGithubContentsFile({ path: input.path, ref: input.ref, auth }),
        update: (input) =>
          deps.updateGithubContentsFile({
            path: input.path,
            branch: input.branch,
            sha: input.sha,
            contentText: input.contentText,
            message: input.message,
            auth,
          }),
      },
    });
  } catch {
    return deps.jsonResponse(
      { error: "save outcome unknown", indeterminate: true, retry: false },
      502,
    );
  }

  const status = typeof result.httpStatus === "number" ? result.httpStatus : result.ok ? 200 : 400;
  const { httpStatus: _drop, contentText: _body, ...payload } = result;
  return deps.jsonResponse(payload, status);
}
