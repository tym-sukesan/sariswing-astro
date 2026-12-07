# Gosaki legacy Contents Edge Functions — backup and recovery prep

Status: procedure only. Do not download, delete, deploy, or change Supabase settings in this phase.

Project ref: `kmjqppxjdnwwrtaeqjta` only. Never `vsbvndwuajjhnzpohghh`.

## Functions

These four deployed functions are the retirement targets. They are not the current production Save or Deploy path.

| Function | Repo entry |
| --- | --- |
| `gosaki-youtube-url-dry-run` | `supabase/functions/gosaki-youtube-url-dry-run/index.ts` |
| `gosaki-youtube-url-save` | `supabase/functions/gosaki-youtube-url-save/index.ts` |
| `gosaki-about-content-dry-run` | `supabase/functions/gosaki-about-content-dry-run/index.ts` |
| `gosaki-about-content-save` | `supabase/functions/gosaki-about-content-save/index.ts` |

`verify_jwt` stays `true` in `supabase/config.toml`. Do not change it here.

Shared modules imported by those entries:

- `supabase/functions/_shared/admin-auth.ts`
- `supabase/functions/_shared/gosaki-youtube-url-dry-run.ts`
- `supabase/functions/_shared/gosaki-youtube-url-save.ts`
- `supabase/functions/_shared/gosaki-youtube-github-json.ts`
- `supabase/functions/_shared/gosaki-youtube-items.ts`
- `supabase/functions/_shared/gosaki-about-content-dry-run.ts`
- `supabase/functions/_shared/gosaki-about-content-save.ts`
- `supabase/functions/_shared/gosaki-about-github-json.ts`
- `supabase/functions/_shared/gosaki-about-html-patch.ts`

## What production uses instead

Production Save for YouTube and About uses `gosaki-youtube-supabase-save-dry-run` and `gosaki-about-supabase-save-dry-run`, with `PUBLIC_ADMIN_GOSAKI_YOUTUBE_SUPABASE_PATH_ENABLED` and `PUBLIC_ADMIN_GOSAKI_ABOUT_SUPABASE_PATH_ENABLED` forced on by the production package bake. Deploy uses `gosaki-production-deploy-trigger`. Those paths do not read `PUBLIC_GOSAKI_LEGACY_CONTENTS_EDGE_ENABLED`.

Local and staging admin pages leave the four legacy endpoints empty unless `PUBLIC_GOSAKI_LEGACY_CONTENTS_EDGE_ENABLED=true`.

## Two different sources

Repository source and deployed source are not the same thing.

- Repository source is the files in this git tree, including the table above. It is not the restore source. `3cdf4f5` is an older commit: About functions are absent there, and the YouTube modules differ. Do not restore from `3cdf4f5` or from HEAD.
- Deployed source is the four functions currently running on `kmjqppxjdnwwrtaeqjta`. That download is the restore source. If it differs from the repository, restore the deployed source.

## Backup of the deployed source

Do not download, delete, or deploy in this phase. Before any future delete, download the live functions into a directory outside this repository. `supabase functions download` must not overwrite `supabase/functions/` in this repo.

Keep that download. A `git archive` of this repo may be saved beside it for comparison only. Do not use the archive as the restore source.

## Recovery

Restore only from the downloaded deployed source, after this approval:

```txt
承認します。この操作を1回だけ実行してください。
```

Run the deploy from the backup directory that contains the downloaded functions, with `--project-ref kmjqppxjdnwwrtaeqjta` only:

```txt
supabase functions deploy gosaki-youtube-url-dry-run --project-ref kmjqppxjdnwwrtaeqjta
supabase functions deploy gosaki-youtube-url-save --project-ref kmjqppxjdnwwrtaeqjta
supabase functions deploy gosaki-about-content-dry-run --project-ref kmjqppxjdnwwrtaeqjta
supabase functions deploy gosaki-about-content-save --project-ref kmjqppxjdnwwrtaeqjta
```

Do not add `--no-verify-jwt`. Do not target any other project. Do not deploy the repository copy in place of the downloaded functions. Do not run these commands in this phase.
