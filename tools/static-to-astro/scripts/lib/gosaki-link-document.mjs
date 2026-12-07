/**
 * Node entry for the Gosaki Link document.
 * The Edge Function loads supabase/functions/_shared/gosaki-link-document.mjs.
 */
export {
  GOSAKI_LINK_SITE_SLUG,
  GOSAKI_LINK_GITHUB_FILE_PATH,
  GOSAKI_LINK_GITHUB_BRANCH,
  GOSAKI_LINK_GITHUB_REPO,
  GOSAKI_LINK_GOSAKI_PROJECT_REF,
  GOSAKI_LINK_SARISWING_PROJECT_REF,
  GOSAKI_LINK_RICH_TEXT_ID,
  assertGosakiLinkSupabaseHost,
  assertGosakiLinkEndpoint,
  validateHttpsUrl,
  validateLinkDocument,
  acceptLinkEditorDocument,
  parseLinkDocumentText,
  serializeLinkDocument,
  renderPublishedLinkInnerHtml,
  replaceElementInnerHtml,
  readLinkDocument,
  executeLinkSave,
  handleGosakiLinkRequest,
  postGosakiLinkEdge,
  embedJsonForHtmlScript,
  createLinkRemoteLoadGate,
  describeLinkLoadFailure,
} from "../../../../supabase/functions/_shared/gosaki-link-document.mjs";
