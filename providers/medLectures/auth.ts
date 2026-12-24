import { ProviderContext } from "../types";

export const BASE_URL = "https://medicalacademy.org";
export const LOGIN_LANDING_URL = `${BASE_URL}/en/my-active-learning`;
export const DEFAULT_IMAGE =
  "https://medicalacademy.org/cdn/1706545094_65b7cfc677e4c/1710187479_65ef63d7a61b5/1710187557_65ef642518bf3/1772740157_69a9de3d32c6d/1772740157_69a9de3d32b10.png";

const SESSION_KEY = "vma_session_v1";

export interface VmaSession {
  cookies: string;
  userAgent?: string;
}

export function absUrl(href?: string | null): string {
  if (!href) return "";
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith("#") || /^javascript:/i.test(trimmed)) {
    return "";
  }
  let full: string;
  if (/^https?:\/\//i.test(trimmed)) full = trimmed;
  else if (trimmed.startsWith("//")) full = "https:" + trimmed;
  else if (trimmed.startsWith("/")) full = BASE_URL + trimmed;
  else full = BASE_URL + "/" + trimmed;

  // Percent-encode non-ASCII characters (e.g. Arabic slugs) for React Native/OkHttp compatibility
  if (/[^\x00-\x7F]/.test(full)) {
    try {
      full = encodeURI(full);
    } catch {
      // keep as-is
    }
  }
  return full;
}

export function isLoginPage(html: string, finalUrl?: string): boolean {
  if (finalUrl && /\/login(?:[/?#]|$)/i.test(finalUrl)) {
    return true;
  }
  if (!html) return false;
  return (
    html.includes('id="login_form"') ||
    html.includes("LoginForm[email]") ||
    html.includes("LoginForm[password]")
  );
}

export async function getSession(
  providerContext: ProviderContext,
): Promise<VmaSession | null> {
  const { kvStore } = providerContext;
  if (!kvStore) return null;

  const shouldReset = await kvStore.get<boolean>("resetSession");
  if (shouldReset) {
    await kvStore.delete(SESSION_KEY);
    await kvStore.set("resetSession", false);
  }

  const manualCookie = (await kvStore.get<string>("manualCookie"))?.trim();
  if (manualCookie) {
    return { cookies: manualCookie };
  }

  const saved = await kvStore.get<VmaSession>(SESSION_KEY);
  if (saved && saved.cookies) {
    return saved;
  }
  return null;
}

export async function saveSession(
  providerContext: ProviderContext,
  session: VmaSession,
): Promise<void> {
  if (!providerContext.kvStore || !session.cookies) return;
  await providerContext.kvStore.set(SESSION_KEY, session);
}

export function buildHeaders(
  providerContext: ProviderContext,
  session: VmaSession | null,
  referer?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    ...providerContext.commonHeaders,
    Referer: referer || BASE_URL + "/en",
  };
  if (session?.userAgent) {
    headers["User-Agent"] = session.userAgent;
  }
  if (session?.cookies) {
    headers["Cookie"] = session.cookies;
  }
  return headers;
}

function parseWebViewData(raw: string, fallbackUrl: string): {
  html: string;
  url: string;
} {
  if (!raw) return { html: "", url: fallbackUrl };
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed?.html === "string") {
        return {
          html: parsed.html,
          url: typeof parsed.url === "string" ? parsed.url : fallbackUrl,
        };
      }
    } catch {
      // Raw HTML
    }
  }
  return { html: raw, url: fallbackUrl };
}

export async function loginViaWebView(
  providerContext: ProviderContext,
  targetUrl?: string,
): Promise<{ html: string; url: string; session: VmaSession }> {
  // Always open the same login landing URL so Vega coalesces parallel catalog requests
  // into a single login dialog instead of opening two modals.
  const webViewUrl = targetUrl || LOGIN_LANDING_URL;
  const injectedJavaScript = `
    (function() {
      if (window.__vmaLoginHooked) return;
      window.__vmaLoginHooked = true;
      function checkLoggedIn() {
        var path = (window.location && window.location.pathname) || "";
        var hasLoginForm = !!document.getElementById("login_form") ||
          !!document.querySelector('input[name="LoginForm[email]"]');
        if (!/\\/login/i.test(path) && !hasLoginForm && document.body && document.body.innerHTML.length > 200) {
          setTimeout(function() {
            if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
              window.ReactNativeWebView.postMessage(JSON.stringify({
                __waf: true,
                data: JSON.stringify({
                  url: window.location.href,
                  html: document.documentElement.outerHTML
                })
              }));
            }
          }, 800);
          return true;
        }
        return false;
      }
      if (!checkLoggedIn()) {
        var tries = 0;
        var timer = setInterval(function() {
          tries++;
          if (checkLoggedIn() || tries > 300) clearInterval(timer);
        }, 600);
      }
    })();
    true;
  `;

  const result = await providerContext.openWebView(webViewUrl, {
    title: "Sign in to Virtual Medical Academy",
    description:
      "Log in once — Vega will save your session automatically.",
    timeoutMs: 180000,
    injectedJavaScript,
  });

  const session: VmaSession = {
    cookies: result.cookies || "",
    userAgent: result.userAgent || undefined,
  };
  if (session.cookies) {
    await saveSession(providerContext, session);
  }

  const parsed = parseWebViewData(result.data, result.url || webViewUrl);
  return {
    html: parsed.html,
    url: parsed.url,
    session,
  };
}

export async function fetchAuthedPage(
  providerContext: ProviderContext,
  url: string,
  signal?: AbortSignal,
  allowWebView = true,
): Promise<{ html: string; url: string; session: VmaSession | null }> {
  const { axios } = providerContext;
  const session = await getSession(providerContext);

  if (session?.cookies) {
    try {
      const res = await axios.get(url, {
        headers: buildHeaders(providerContext, session, BASE_URL + "/en"),
        signal,
      });
      const html = typeof res.data === "string" ? res.data : String(res.data || "");
      const finalUrl =
        (res as any)?.request?.res?.responseUrl ||
        (res as any)?.request?.responseURL ||
        url;
      if (!isLoginPage(html, finalUrl)) {
        return { html, url: finalUrl, session };
      }
    } catch {
      // Fall through to WebView login
    }
  }

  if (!allowWebView) {
    const res = await axios.get(url, {
      headers: buildHeaders(providerContext, session, BASE_URL + "/en"),
      signal,
    });
    const html = typeof res.data === "string" ? res.data : String(res.data || "");
    const finalUrl =
      (res as any)?.request?.res?.responseUrl ||
      (res as any)?.request?.responseURL ||
      url;
    return { html, url: finalUrl, session };
  }

  const webRes = await loginViaWebView(providerContext, LOGIN_LANDING_URL);
  if (webRes.session.cookies) {
    try {
      const res = await axios.get(url, {
        headers: buildHeaders(providerContext, webRes.session, webRes.url),
        signal,
      });
      const html = typeof res.data === "string" ? res.data : String(res.data || "");
      const finalUrl =
        (res as any)?.request?.res?.responseUrl ||
        (res as any)?.request?.responseURL ||
        url;
      if (html && !isLoginPage(html, finalUrl)) {
        return { html, url: finalUrl, session: webRes.session };
      }
    } catch {
      // Fallback below
    }
  }

  return webRes;
}
