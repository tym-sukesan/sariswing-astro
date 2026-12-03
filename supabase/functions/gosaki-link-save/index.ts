/**
 * Gosaki Link read/save. GitHub Contents only. Does not start a deploy.
 * Authorization matches Gosaki production publish: caller JWT and can_write_site(gosaki-piano).
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeaders, jsonResponse } from "../_shared/admin-auth.ts";
import { getGitHubContentsAuth, getGithubContentsFile, updateGithubContentsFile } from "../_shared/github.ts";
import {
  assertGosakiLinkSupabaseHost,
  handleGosakiLinkRequest,
  GOSAKI_LINK_GITHUB_REPO,
} from "../_shared/gosaki-link-document.mjs";
import {
  assertCanWriteSiteForSiteSlug,
  createUserJwtSupabaseClient,
  extractBearerToken,
} from "../_shared/gosaki-production-deploy-auth.ts";
import { handleGosakiLinkSaveHttp } from "./handler.mjs";

Deno.serve((req: Request) =>
  handleGosakiLinkSaveHttp(req, {
    corsHeaders,
    jsonResponse,
    getEnv: (key: string) => Deno.env.get(key),
    assertGosakiLinkSupabaseHost,
    extractBearerToken,
    createUserJwtSupabaseClient,
    assertCanWriteSiteForSiteSlug,
    getGitHubContentsAuth,
    getGithubContentsFile,
    updateGithubContentsFile,
    handleGosakiLinkRequest,
    expectedRepo: GOSAKI_LINK_GITHUB_REPO,
  }),
);
