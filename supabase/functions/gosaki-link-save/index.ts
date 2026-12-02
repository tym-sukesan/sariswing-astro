/**
 * Gosaki Link read/save. GitHub Contents only. Does not start a deploy.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeaders, jsonResponse, requireAdminUser } from "../_shared/admin-auth.ts";
import { getGitHubContentsAuth, getGithubContentsFile, updateGithubContentsFile } from "../_shared/github.ts";
import {
  assertGosakiLinkSupabaseHost,
  handleGosakiLinkRequest,
  GOSAKI_LINK_GITHUB_REPO,
} from "../_shared/gosaki-link-document.mjs";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed", retry: false }, 405);
  }

  const hostError = assertGosakiLinkSupabaseHost(Deno.env.get("SUPABASE_URL"));
  if (hostError) {
    return jsonResponse({ error: hostError, retry: false }, 403);
  }

  const adminResult = await requireAdminUser(req);
  if (adminResult instanceof Response) return adminResult;

  const auth = getGitHubContentsAuth();
  if (!auth || auth.repo !== GOSAKI_LINK_GITHUB_REPO) {
    return jsonResponse({ error: "GitHub repo is not configured for Gosaki", retry: false }, 403);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body", retry: false }, 400);
  }

  let result: Record<string, unknown>;
  try {
    result = await handleGosakiLinkRequest({
      user: adminResult.user,
      body,
      repo: auth.repo,
      github: {
        get: (input: { path: string; ref: string }) =>
          getGithubContentsFile({ path: input.path, ref: input.ref, auth }),
        update: (input: {
          path: string;
          branch: string;
          sha: string;
          contentText: string;
          message: string;
        }) =>
          updateGithubContentsFile({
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
    return jsonResponse(
      { error: "save outcome unknown", indeterminate: true, retry: false },
      502,
    );
  }

  const status = typeof result.httpStatus === "number" ? result.httpStatus : result.ok ? 200 : 400;
  const { httpStatus: _drop, contentText: _body, ...payload } = result;
  return jsonResponse(payload, status);
});
