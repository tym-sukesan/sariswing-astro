/**
 * Gosaki Link editor.
 * Remote mode reads and saves through gosaki-link-save.
 * Mock mode is only for an explicit local check. No deploy is started from here.
 */
import {
  assertGosakiLinkEndpoint,
  executeLinkSave,
  postGosakiLinkEdge,
  serializeLinkDocument,
  validateLinkDocument,
  createLinkRemoteLoadGate,
  GOSAKI_LINK_GOSAKI_PROJECT_REF,
  GOSAKI_LINK_SITE_SLUG,
} from "../../../../../supabase/functions/_shared/gosaki-link-document.mjs";

type LinkItem = {
  id: string;
  name: string;
  url: string;
  description: string;
  target: "_blank" | "_self";
  sortOrder: number;
  published: boolean;
};

type LinkDocument = {
  siteSlug: string;
  items: LinkItem[];
};

type SaveResult = {
  ok?: boolean;
  httpStatus?: number;
  error?: string;
  sha?: string;
  saveReadiness?: string;
  retry?: boolean;
  currentSha?: string;
};

const BASELINE_SHA = "local-build";
const DEFAULT_LINK_ENDPOINT = `https://${GOSAKI_LINK_GOSAKI_PROJECT_REF}.supabase.co/functions/v1/gosaki-link-save`;

function cloneDocument(document: LinkDocument): LinkDocument {
  return {
    siteSlug: GOSAKI_LINK_SITE_SLUG,
    items: document.items.map((item) => ({ ...item })),
  };
}

function sortedItems(document: LinkDocument): LinkItem[] {
  return [...document.items].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id),
  );
}

function newId(document: LinkDocument): string {
  const used = new Set(document.items.map((item) => item.id));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const id = `link-${Math.random().toString(36).slice(2, 10)}`;
    if (!used.has(id)) return id;
  }
  return `link-${Date.now().toString(36)}`;
}

export function initGosakiLinkEditor(root: HTMLElement): void {
  const configNode = root.querySelector("[data-gosaki-link-config]");
  const mode = root.getAttribute("data-gosaki-link-save-mode") === "mock" ? "mock" : "remote";
  const parsed = validateLinkDocument(
    JSON.parse(configNode?.textContent || "{}"),
  );
  if (!parsed.ok && mode === "mock") {
    const status = root.querySelector("[data-link-status]");
    if (status) status.textContent = `リンクデータを読み込めません。${parsed.error}`;
    return;
  }

  let document = parsed.ok
    ? cloneDocument(parsed.document as LinkDocument)
    : { siteSlug: GOSAKI_LINK_SITE_SLUG, items: [] };
  let baseline = cloneDocument(document);
  const endpoint = (root.getAttribute("data-gosaki-link-endpoint") || DEFAULT_LINK_ENDPOINT).trim();
  let expectedSha = "";
  let ready = false;
  const loadGate = createLinkRemoteLoadGate();
  const remote = {
    sha: BASELINE_SHA,
    text: serializeLinkDocument(baseline),
  };
  let user: { id: string } | null = mode === "mock" ? { id: "local-preview" } : null;
  let saving = false;
  let updateCalls = 0;

  const list = root.querySelector("[data-link-list]");
  const preview = root.querySelector("[data-link-preview]");
  const review = root.querySelector("[data-link-review-output]");
  const status = root.querySelector("[data-link-status]");
  const savedSha = root.querySelector("[data-link-saved-sha]");
  const baselineSha = root.querySelector("[data-link-baseline-sha]");
  const baselineJson = root.querySelector("[data-link-baseline-json]");
  const latestJson = root.querySelector("[data-link-latest-json]");
  const saveButton = root.querySelector("[data-link-save]");

  function setStatus(message: string, kind: "info" | "error" | "ok" = "info") {
    if (!(status instanceof HTMLElement)) return;
    status.textContent = message;
    status.dataset.kind = kind;
  }

  function showVersions() {
    if (baselineSha) baselineSha.textContent = expectedSha || "未取得";
    if (savedSha) savedSha.textContent = expectedSha || "未取得";
    if (baselineJson) baselineJson.textContent = serializeLinkDocument(baseline);
    if (latestJson) latestJson.textContent = remote.text;
  }

  function render() {
    if (!(list instanceof HTMLElement) || !(preview instanceof HTMLElement)) return;
    const items = sortedItems(document);
    list.replaceChildren();
    items.forEach((item, index) => {
      const article = window.document.createElement("article");
      article.className = "gosaki-link-item";
      article.dataset.linkId = item.id;
      article.innerHTML = `
        <div class="gosaki-link-item__head">
          <strong>${index + 1}</strong>
          <span class="gosaki-link-item__badge" data-published="${item.published ? "true" : "false"}">${item.published ? "掲載中" : "非掲載"}</span>
          <code>${item.id}</code>
        </div>
        <label>リンク名<input data-field="name" type="text" value=""></label>
        <label>URL<input data-field="url" type="url" inputmode="url" value=""></label>
        <label>紹介文<textarea data-field="description" rows="3"></textarea></label>
        <label>開き方
          <select data-field="target">
            <option value="_blank">別タブ</option>
            <option value="_self">同じタブ</option>
          </select>
        </label>
        <div class="gosaki-link-item__actions">
          <button type="button" data-action="up" ${index === 0 ? "disabled" : ""}>上へ</button>
          <button type="button" data-action="down" ${index === items.length - 1 ? "disabled" : ""}>下へ</button>
          <button type="button" data-action="publish">${item.published ? "非掲載" : "再掲載"}</button>
        </div>
      `;
      const name = article.querySelector('[data-field="name"]');
      const url = article.querySelector('[data-field="url"]');
      const description = article.querySelector('[data-field="description"]');
      const target = article.querySelector('[data-field="target"]');
      if (name instanceof HTMLInputElement) name.value = item.name;
      if (url instanceof HTMLInputElement) url.value = item.url;
      if (description instanceof HTMLTextAreaElement) description.value = item.description;
      if (target instanceof HTMLSelectElement) target.value = item.target;
      list.append(article);
    });

    preview.replaceChildren();
    items
      .filter((item) => item.published)
      .forEach((item) => {
        const row = window.document.createElement("li");
        const anchor = window.document.createElement("a");
        anchor.href = item.url;
        anchor.target = item.target;
        anchor.rel = "noreferrer noopener";
        anchor.textContent = item.name;
        const copy = window.document.createElement("p");
        copy.textContent = item.description;
        row.append(anchor, copy);
        preview.append(row);
      });
    showVersions();
  }

  function readForm(): LinkDocument {
    const items = sortedItems(document).map((item) => {
      const article = list?.querySelector(`[data-link-id="${CSS.escape(item.id)}"]`);
      const name = article?.querySelector('[data-field="name"]');
      const url = article?.querySelector('[data-field="url"]');
      const description = article?.querySelector('[data-field="description"]');
      const target = article?.querySelector('[data-field="target"]');
      return {
        ...item,
        name: name instanceof HTMLInputElement ? name.value : item.name,
        url: url instanceof HTMLInputElement ? url.value : item.url,
        description: description instanceof HTMLTextAreaElement ? description.value : item.description,
        target: target instanceof HTMLSelectElement && target.value === "_self" ? "_self" : "_blank",
      } satisfies LinkItem;
    });
    return { siteSlug: GOSAKI_LINK_SITE_SLUG, items };
  }

  function rememberForm() {
    document = readForm();
  }

  async function githubGet() {
    return {
      ok: true,
      file: {
        path: "tools/static-to-astro/config/sites/gosaki-piano-link.json",
        sha: remote.sha,
        contentText: remote.text,
      },
    };
  }

  async function githubUpdate(input: { sha: string; contentText: string; path: string }) {
    updateCalls += 1;
    if (input.path !== "tools/static-to-astro/config/sites/gosaki-piano-link.json") {
      return { ok: false, httpStatus: 403, error: "path mismatch" };
    }
    if (input.sha !== remote.sha) {
      return { ok: false, httpStatus: 409, conflict: true, error: "SHA conflict" };
    }
    remote.text = input.contentText;
    remote.sha = `mock-${updateCalls}-${input.contentText.length}`;
    return {
      ok: true,
      result: { contentSha: remote.sha, commitSha: `mock-commit-${updateCalls}` },
    };
  }

  async function sessionAccessToken(): Promise<string | null> {
    const page = root.ownerDocument;
    const body = page.body;
    const supabaseUrl = body?.dataset.gosakiSupabaseUrl || "";
    const anonKey = body?.dataset.gosakiSupabaseAnonKey || "";
    if (!supabaseUrl || !anonKey) return null;
    const pageWindow = page.defaultView as (Window & {
      supabase?: { createClient?: Function };
      __gosakiAdminSupabaseClient?: {
        auth?: { getSession?: () => Promise<{ data?: { session?: { access_token?: string } } }> };
      };
    }) | null;
    if (!pageWindow?.supabase?.createClient) return null;
    const client = pageWindow.__gosakiAdminSupabaseClient
      ?? pageWindow.supabase.createClient(supabaseUrl, anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
    pageWindow.__gosakiAdminSupabaseClient = client;
    const session = await client.auth?.getSession?.();
    const token = session?.data?.session?.access_token;
    return typeof token === "string" && token.trim() ? token : null;
  }

  async function callEdge(body: Record<string, unknown>): Promise<SaveResult & { document?: LinkDocument }> {
    const endpointError = assertGosakiLinkEndpoint(endpoint);
    if (endpointError) {
      return { ok: false, httpStatus: 403, error: endpointError, retry: false };
    }
    const token = await sessionAccessToken();
    const page = root.ownerDocument;
    const anonKey = page.body?.dataset.gosakiSupabaseAnonKey || "";
    const result = await postGosakiLinkEdge({
      endpoint,
      token,
      anonKey,
      body,
      fetchImpl: (url, init) => fetch(url, init),
    });
    return result;
  }

  async function loadRemote(): Promise<boolean> {
    const ticket = loadGate.requestLoad();
    if (!ticket.start) return false;
    ready = false;
    expectedSha = "";
    if (saveButton instanceof HTMLButtonElement) saveButton.disabled = true;
    setStatus("GitHub の最新データを読み込んでいます…");
    const result = await callEdge({ siteSlug: GOSAKI_LINK_SITE_SLUG, action: "read" });
    const settled = loadGate.settleLoad(
      ticket.epoch,
      Boolean(result.ok && result.sha && result.document),
    );
    if (!settled.apply || !result.sha || !result.document) {
      if (!settled.apply) return false;
      document = { siteSlug: GOSAKI_LINK_SITE_SLUG, items: [] };
      expectedSha = "";
      ready = false;
      render();
      const message = result.httpStatus === 401
        ? "ログインが必要です。最新データを取得できないため保存できません。"
        : `最新データを取得できません。保存できません。${result.error || ""}`;
      setStatus(message, "error");
      showVersions();
      return false;
    }
    document = cloneDocument(result.document);
    baseline = cloneDocument(result.document);
    expectedSha = result.sha;
    ready = true;
    if (saveButton instanceof HTMLButtonElement) saveButton.disabled = false;
    render();
    showVersions();
    setStatus("GitHub の最新内容です。保存しても公開サイトは更新されません。");
    return true;
  }

  async function save(): Promise<SaveResult & { document?: LinkDocument }> {
    rememberForm();
    const checked = validateLinkDocument(document);
    if (!checked.ok) {
      return { ok: false, httpStatus: 422, error: checked.error, retry: false };
    }
    if (mode === "mock") {
      return executeLinkSave({
        user,
        body: {
          siteSlug: GOSAKI_LINK_SITE_SLUG,
          action: "save",
          expectedSha: expectedSha || remote.sha,
          document,
        },
        repo: "tym-sukesan/sariswing-astro",
        github: { get: githubGet, update: githubUpdate },
      });
    }
    if (!loadGate.allowSave() || !ready || !expectedSha) {
      return { ok: false, httpStatus: 401, error: "ログインが必要です。保存していません。", retry: false };
    }
    const shaAtSave = expectedSha;
    const saved = await callEdge({
      siteSlug: GOSAKI_LINK_SITE_SLUG,
      action: "save",
      expectedSha: shaAtSave,
      document,
    });
    if (!loadGate.allowSave()) {
      ready = false;
      expectedSha = "";
      return {
        ok: false,
        httpStatus: 401,
        error: "ログイン状態が変わったため保存しません。",
        retry: false,
      };
    }
    if (!saved.ok) return saved;
    const refreshed = await callEdge({ siteSlug: GOSAKI_LINK_SITE_SLUG, action: "read" });
    if (!refreshed.ok || !refreshed.sha || !refreshed.document || !loadGate.allowSave()) {
      ready = false;
      expectedSha = "";
      return {
        ok: false,
        httpStatus: 502,
        error: "保存後の最新データを確認できません。成功とは表示しません。再読み込みしてください。",
        indeterminate: true,
        retry: false,
      };
    }
    return { ...saved, sha: refreshed.sha, document: refreshed.document };
  }

  root.addEventListener("click", async (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const action = target.dataset.action;
    const article = target.closest("[data-link-id]");
    if (action && article instanceof HTMLElement) {
      rememberForm();
      const id = article.dataset.linkId || "";
      const items = sortedItems(document);
      const index = items.findIndex((item) => item.id === id);
      if (action === "up" && index > 0) {
        const [item] = items.splice(index, 1);
        items.splice(index - 1, 0, item);
      }
      if (action === "down" && index >= 0 && index < items.length - 1) {
        const [item] = items.splice(index, 1);
        items.splice(index + 1, 0, item);
      }
      if (action === "publish" && index >= 0) {
        items[index].published = !items[index].published;
      }
      items.forEach((item, itemIndex) => {
        item.sortOrder = (itemIndex + 1) * 10;
      });
      document.items = items;
      render();
      return;
    }
    if (target.matches("[data-link-add]")) {
      rememberForm();
      const maxOrder = document.items.reduce((max, item) => Math.max(max, item.sortOrder), 0);
      document.items.push({
        id: newId(document),
        name: "",
        url: "https://",
        description: "",
        target: "_blank",
        sortOrder: maxOrder + 10,
        published: true,
      });
      render();
      setStatus("リンクを追加しました。名前と URL を入力してから確認してください。");
      return;
    }
    if (target.matches("[data-link-check]")) {
      rememberForm();
      const checked = validateLinkDocument(document);
      render();
      if (!checked.ok) {
        setStatus(`入力を確認してください。${checked.error}`, "error");
        if (review) review.textContent = "";
        return;
      }
      const before = new Map(baseline.items.map((item) => [item.id, item]));
      const lines: string[] = [];
      for (const item of sortedItems(document)) {
        const previous = before.get(item.id);
        if (!previous) {
          lines.push(`追加: ${item.name || item.id}`);
          continue;
        }
        if (previous.name !== item.name || previous.url !== item.url || previous.description !== item.description || previous.target !== item.target) {
          lines.push(`編集: ${item.name || item.id}`);
        }
        if (previous.published !== item.published) {
          lines.push(item.published ? `再掲載: ${item.name}` : `非掲載: ${item.name}`);
        }
        if (previous.sortOrder !== item.sortOrder) lines.push(`表示順: ${item.name || item.id}`);
      }
      if (review) review.textContent = lines.length ? lines.join("\n") : "変更はありません。";
      setStatus("変更内容を確認しました。問題なければ保存してください。", "ok");
      return;
    }
    if (!target.matches("[data-link-save]") || saving || (mode !== "mock" && !loadGate.allowSave())) return;
    saving = true;
    if (saveButton instanceof HTMLButtonElement) {
      saveButton.disabled = true;
      saveButton.textContent = "保存しています…";
    }
    setStatus("保存しています…");
    try {
      const result = await save();
      if (result.ok && result.saveReadiness === "saved" && result.document && result.sha) {
        document = cloneDocument(result.document);
        baseline = cloneDocument(result.document);
        expectedSha = result.sha;
        render();
        setStatus("保存しました。公開サイトはまだ更新していません。", "ok");
      } else if (result.ok && result.document && result.sha) {
        document = cloneDocument(result.document);
        baseline = cloneDocument(result.document);
        expectedSha = result.sha;
        render();
        setStatus("変更がないため、保存先は更新していません。", "ok");
      } else if (result.ok && mode === "mock" && result.saveReadiness === "saved") {
        baseline = cloneDocument(document);
        expectedSha = result.sha || expectedSha;
        setStatus("保存しました。公開サイトはまだ更新していません。", "ok");
      } else if (result.ok && mode === "mock") {
        setStatus("変更がないため、保存先は更新していません。", "ok");
      } else if (result.httpStatus === 409) {
        setStatus("他の保存と競合しました。最新の内容を確認してから、もう一度やりなおしてください。自動では再試行しません。", "error");
      } else if (result.httpStatus === 401) {
        setStatus("ログインが必要です。保存していません。", "error");
      } else {
        setStatus(`保存できませんでした。${result.error || "エラー"}`, "error");
      }
      showVersions();
    } finally {
      saving = false;
      if (saveButton instanceof HTMLButtonElement) {
        saveButton.disabled = mode !== "mock" && !loadGate.allowSave();
        saveButton.textContent = "保存";
      }
    }
  });

  if (mode === "mock") {
    Object.defineProperty(root, "__gosakiLinkDebug", {
      value: {
        setRemoteSha(sha: string) {
          remote.sha = sha;
          showVersions();
        },
        setUser(next: { id: string } | null) {
          user = next;
        },
        updateCalls() {
          return updateCalls;
        },
      },
    });
  }

  if (mode === "mock") {
    expectedSha = remote.sha;
    ready = true;
    render();
    setStatus("ローカル確認中です。保存はモックだけで、GitHub には書き込みません。");
    return;
  }
  const endpointError = assertGosakiLinkEndpoint(endpoint);
  if (endpointError) {
    if (saveButton instanceof HTMLButtonElement) saveButton.disabled = true;
    render();
    setStatus(`${endpointError} 保存できたようには表示しません。`, "error");
    return;
  }
  document = { siteSlug: GOSAKI_LINK_SITE_SLUG, items: [] };
  render();
  const pageWindow = root.ownerDocument.defaultView;
  pageWindow?.addEventListener("gosaki-admin-auth-changed", ((event: Event) => {
    const signedIn = (event as CustomEvent<{ signedIn?: boolean }>).detail?.signedIn === true;
    if (!signedIn) {
      loadGate.onSignedOut();
      ready = false;
      expectedSha = "";
      if (saveButton instanceof HTMLButtonElement) saveButton.disabled = true;
      showVersions();
      setStatus("ログアウトしました。保存できません。", "error");
      return;
    }
    void loadRemote();
  }) as EventListener);
  void (async () => {
    const token = await sessionAccessToken();
    if (loadGate.pending() || loadGate.allowSave()) return;
    if (!token) {
      ready = false;
      expectedSha = "";
      if (saveButton instanceof HTMLButtonElement) saveButton.disabled = true;
      showVersions();
      setStatus("ログインが必要です。最新データを取得できないため保存できません。", "error");
      return;
    }
    await loadRemote();
  })();
}
