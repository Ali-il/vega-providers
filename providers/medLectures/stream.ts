import { ProviderContext, Stream } from "../types";
import {
  BASE_URL,
  VmaSession,
  absUrl,
  buildHeaders,
  fetchAuthedPage,
  saveSession,
} from "./auth";

function detectStreamType(url: string): "m3u8" | "mp4" {
  if (/\.m3u8(?:[?#]|$)/i.test(url)) return "m3u8";
  return "mp4";
}

function detectQuality(url: string, label?: string): string {
  const combined = `${label || ""} ${url}`;
  const m = combined.match(/\b(2160|1440|1080|720|480|360)p?\b/i);
  return m ? m[1] : "1080";
}

function normalizeUrlCandidate(raw: string): string {
  if (!raw) return "";
  const unescaped = raw
    .replace(/\\u002F/gi, "/")
    .replace(/\\\//g, "/")
    .replace(/&amp;/g, "&")
    .trim();
  return absUrl(unescaped);
}

function isIgnorableUrl(url: string): boolean {
  if (!url) return true;
  if (/^(data:|blob:)/i.test(url)) return true;
  if (
    /googletagmanager|google-analytics|doubleclick|facebook\.com|tiktok|zdassets|zendesk/i.test(
      url,
    )
  ) {
    return true;
  }
  return false;
}

function extractStreamsFromHtml(
  cheerio: ProviderContext["cheerio"],
  html: string,
  streamHeaders: Record<string, string>,
): { streams: Stream[]; iframes: string[] } {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const streams: Stream[] = [];
  const iframes: string[] = [];

  const pushStream = (rawUrl: string, serverLabel: string, qualityHint?: string) => {
    const url = normalizeUrlCandidate(rawUrl);
    if (!url || isIgnorableUrl(url) || seen.has(url)) return;
    seen.add(url);
    streams.push({
      server: serverLabel,
      link: url,
      type: detectStreamType(url),
      quality: detectQuality(url, qualityHint),
      headers: streamHeaders,
    });
  };

  // 1. VMA .content-item[data-source] JSON (direct CDN .mp4)
  $(".content-item[data-source]").each((_: number, el: any) => {
    try {
      const ds = JSON.parse($(el).attr("data-source") || "{}");
      if (typeof ds?.data === "string" && /\.(?:mp4|m3u8)(?:[?#]|$)/i.test(ds.data)) {
        pushStream(ds.data, ds.title ? `VMA - ${String(ds.title).slice(0, 32)}` : "VMA CDN");
      }
    } catch {
      // ignore
    }
  });

  // 2. HTML5 MediaElement player (#ctrlVideoPlayer / #ctrlVideoPlayer_from_mejs)
  $("#ctrlVideoPlayer, #ctrlVideoPlayer_from_mejs, video").each(
    (_: number, vid: any) => {
      const v = $(vid);
      const vSrc = v.attr("src") || v.attr("data-src") || "";
      if (vSrc) pushStream(vSrc, "VMA Video");

      v.find("source").each((__: number, srcEl: any) => {
        const s = $(srcEl);
        const u = s.attr("src") || s.attr("data-src") || "";
        const label = s.attr("label") || s.attr("title") || s.attr("res") || "";
        if (u) pushStream(u, label ? `VMA (${label})` : "VMA Video", label);
      });
    },
  );

  // 3. Scan raw HTML & inline scripts for direct .m3u8 / .mp4 URLs
  const mediaRegex =
    /(?:https?:\\?\/\\?\/|\/)[^"'`\s<>\\]+?\.(?:m3u8|mp4)(?:\?[^"'`\s<>\\]*)?/gi;
  const matches = html.match(mediaRegex) || [];
  for (const raw of matches) {
    pushStream(raw, "VMA Stream");
  }

  // 4. Collect non-tracker iframes
  $("iframe").each((_: number, el: any) => {
    const src = normalizeUrlCandidate(
      $(el).attr("src") || $(el).attr("data-src") || "",
    );
    if (src && !isIgnorableUrl(src) && !iframes.includes(src)) {
      iframes.push(src);
    }
  });

  return { streams, iframes };
}

async function sniffStreamViaWebView(
  providerContext: ProviderContext,
  url: string,
  session: VmaSession | null,
): Promise<{ urls: string[]; session: VmaSession | null }> {
  const injectedJavaScript = `
    (function() {
      if (window.__vmaStreamSniffer) return;
      window.__vmaStreamSniffer = true;

      function collectUrls() {
        var found = [];
        function add(u) {
          if (u && typeof u === "string" && !/^(blob:|data:)/i.test(u) && found.indexOf(u) === -1) {
            found.push(u);
          }
        }
        var items = document.querySelectorAll(".content-item[data-source]");
        for (var m = 0; m < items.length; m++) {
          try {
            var ds = JSON.parse(items[m].getAttribute("data-source") || "{}");
            if (ds && typeof ds.data === "string" && /\\.(mp4|m3u8)(?:[?#]|$)/i.test(ds.data)) {
              add(ds.data);
            }
          } catch (e) {}
        }
        var videos = document.querySelectorAll("#ctrlVideoPlayer, #ctrlVideoPlayer_from_mejs, video");
        for (var i = 0; i < videos.length; i++) {
          var v = videos[i];
          add(v.currentSrc);
          add(v.getAttribute("src"));
          var sources = v.querySelectorAll("source");
          for (var j = 0; j < sources.length; j++) {
            add(sources[j].getAttribute("src") || sources[j].getAttribute("data-src"));
          }
        }
        try {
          var entries = performance.getEntriesByType("resource") || [];
          for (var k = 0; k < entries.length; k++) {
            var name = entries[k].name || "";
            if (/\\.(m3u8|mp4)(?:[?#]|$)/i.test(name)) add(name);
          }
        } catch (e) {}
        return found;
      }

      var tries = 0;
      var timer = setInterval(function() {
        tries++;
        var path = (window.location && window.location.pathname) || "";
        if (/\\/login/i.test(path)) return;

        if (tries === 3) {
          var btn = document.querySelector(".mejs__overlay-button, .mejs__play button");
          if (btn && btn.click) {
            try { btn.click(); } catch (e) {}
          }
        }

        var urls = collectUrls();
        if (urls.length > 0 || tries >= 40) {
          clearInterval(timer);
          if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
            window.ReactNativeWebView.postMessage(JSON.stringify({
              __waf: true,
              data: JSON.stringify({ urls: urls })
            }));
          }
        }
      }, 500);
    })();
    true;
  `;

  const result = await providerContext.openWebView(url, {
    title: "Loading Medical Academy Video",
    description:
      "If prompted, sign in or tap Play — Vega will grab the video stream automatically.",
    headers: session?.cookies ? { Cookie: session.cookies } : undefined,
    timeoutMs: 120000,
    injectedJavaScript,
  });

  let updatedSession = session;
  if (result.cookies) {
    updatedSession = {
      cookies: result.cookies,
      userAgent: result.userAgent || session?.userAgent,
    };
    await saveSession(providerContext, updatedSession);
  }

  const urls: string[] = [];
  try {
    const parsed = JSON.parse(result.data || "{}");
    if (Array.isArray(parsed.urls)) {
      for (const u of parsed.urls) {
        if (typeof u === "string") urls.push(u);
      }
    }
  } catch {
    // ignore
  }

  return { urls, session: updatedSession };
}

export const getStream = async function ({
  link,
  type: _type,
  signal,
  providerContext,
  isDownload,
}: {
  link: string;
  type: string;
  signal?: AbortSignal;
  providerContext: ProviderContext;
  isDownload?: boolean;
}): Promise<Stream[]> {
  const { axios, cheerio } = providerContext;
  const targetUrl = absUrl(link);

  // Direct MP4 / M3U8 URL from .content-item[data-source] — zero extra requests needed!
  if (/\.(?:m3u8|mp4|webm|mov)(?:[?#]|$)/i.test(targetUrl)) {
    return [
      {
        server: "VMA CDN",
        link: targetUrl,
        type: detectStreamType(targetUrl),
        quality: detectQuality(targetUrl),
        headers: {
          Referer: BASE_URL + "/",
        },
      },
    ];
  }

  const pageRes = await fetchAuthedPage(providerContext, targetUrl, signal, true);
  let session = pageRes.session;
  const streamHeaders = buildHeaders(providerContext, session, targetUrl);

  const { streams, iframes } = extractStreamsFromHtml(
    cheerio,
    pageRes.html,
    streamHeaders,
  );

  if (streams.length === 0 && iframes.length > 0) {
    for (const iframeUrl of iframes.slice(0, 3)) {
      try {
        const res = await axios.get(iframeUrl, {
          headers: buildHeaders(providerContext, session, targetUrl),
          signal,
        });
        const iframeHtml =
          typeof res.data === "string" ? res.data : String(res.data || "");
        if (iframeHtml) {
          const nested = extractStreamsFromHtml(cheerio, iframeHtml, {
            ...streamHeaders,
            Referer: iframeUrl,
          });
          streams.push(...nested.streams);
        }
      } catch {
        // continue
      }
    }
  }

  if (streams.length === 0) {
    try {
      const sniffed = await sniffStreamViaWebView(
        providerContext,
        targetUrl,
        session,
      );
      session = sniffed.session;
      const freshHeaders = buildHeaders(providerContext, session, targetUrl);
      for (const u of sniffed.urls) {
        const normalized = normalizeUrlCandidate(u);
        if (normalized && !isIgnorableUrl(normalized)) {
          streams.push({
            server: "VMA Player",
            link: normalized,
            type: detectStreamType(normalized),
            quality: detectQuality(normalized),
            headers: freshHeaders,
          });
        }
      }
    } catch {
      // ignore
    }
  }

  streams.sort((a, b) => {
    if (isDownload) {
      return (a.type === "mp4" ? 0 : 1) - (b.type === "mp4" ? 0 : 1);
    }
    return (a.type === "m3u8" ? 0 : 1) - (b.type === "m3u8" ? 0 : 1);
  });

  return streams;
};
