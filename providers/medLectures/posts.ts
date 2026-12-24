import { Post, ProviderContext } from "../types";
import {
  BASE_URL,
  DEFAULT_IMAGE,
  absUrl,
  buildHeaders,
  fetchAuthedPage,
  getSession,
  isLoginPage,
} from "./auth";

const GENERIC_LINK_TEXT =
  /^(read more|apply now|start learning|watch|watch now|view|view course|open|continue|continue learning|details|more|enter|go to course|enroll|register|ابدأ الآن|المزيد|مشاهدة|عرض)$/i;

function isCourseOrClassHref(href: string): boolean {
  if (!href) return false;
  if (/facebook\.com|twitter\.com|linkedin\.com|whatsapp\.com|t\.me/i.test(href)) {
    return false;
  }
  if (/live-cancel-coupon|validate-coupon|sharer|share\?/i.test(href)) {
    return false;
  }
  return (
    /\/(?:en|ar)?\/?course\/(?!my-courses|all-|featured|on-demand|live)/i.test(href) ||
    /\/(?:en|ar)?\/?classes\/view\//i.test(href)
  );
}

function safeDecode(str: string): string {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

function canonicalKey(fullUrl: string): string {
  // Deduplicate /en/course/<slug> and /en/course/view/content/<slug>
  const courseMatch = fullUrl.match(/\/course\/(?:view\/content\/)?([^?#]+)/i);
  if (courseMatch) {
    return "course:" + safeDecode(courseMatch[1]).replace(/\/+$/, "");
  }
  const classMatch = fullUrl.match(/\/classes\/view\/(?:content\/)?([^?#]+)/i);
  if (classMatch) {
    return "class:" + safeDecode(classMatch[1]).replace(/\/+$/, "");
  }
  return fullUrl.split("#")[0].replace(/\/+$/, "");
}

function extractImageFromContainer($: any, container: any): string {
  const imgs = container.find("img");
  for (let i = 0; i < imgs.length; i++) {
    const img = $(imgs[i]);
    const src =
      img.attr("data-src") ||
      img.attr("data-original") ||
      img.attr("data-lazy-src") ||
      img.attr("src") ||
      "";
    if (
      src &&
      !/\.svg(?:$|\?)/i.test(src) &&
      !/avatar|logo|icon|star|placeholder/i.test(src)
    ) {
      return absUrl(src);
    }
  }
  const bgEl = container.find("[style*='background-image']").first();
  if (bgEl.length) {
    const style = bgEl.attr("style") || "";
    const m = style.match(/url\(['"]?([^'")]+)['"]?\)/i);
    if (m && m[1]) return absUrl(m[1]);
  }
  return DEFAULT_IMAGE;
}

function extractTitleFromContainer($: any, anchor: any, container: any): string {
  const attrTitle = (anchor.attr("title") || "").replace(/\s+/g, " ").trim();
  if (attrTitle && !GENERIC_LINK_TEXT.test(attrTitle)) {
    return attrTitle;
  }

  const anchorText = anchor.text().replace(/\s+/g, " ").trim();
  if (anchorText && anchorText.length >= 3 && !GENERIC_LINK_TEXT.test(anchorText)) {
    return anchorText;
  }

  const selectors = [
    "a.title",
    ".title",
    ".course-title",
    ".card-title",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "strong",
  ];
  for (const sel of selectors) {
    const text = container.find(sel).first().text().replace(/\s+/g, " ").trim();
    if (text && text.length >= 3 && !GENERIC_LINK_TEXT.test(text)) {
      return text;
    }
  }

  const alt = container.find("img[alt]").first().attr("alt") || "";
  if (alt && alt.trim().length >= 3 && !/^course$/i.test(alt.trim())) {
    return alt.trim();
  }

  return "";
}

function extractPostsFromHtml($: any): Post[] {
  const byKey = new Map<string, Post>();

  const upsert = (href: string, title: string, image: string) => {
    const fullUrl = absUrl(href);
    if (!fullUrl || !isCourseOrClassHref(fullUrl)) return;
    if (!title || title.length < 2) return;

    const key = canonicalKey(fullUrl);
    const existing = byKey.get(key);
    const isContentLink = /\/view\/content\//i.test(fullUrl);

    if (!existing) {
      byKey.set(key, {
        title,
        link: fullUrl,
        image: image || DEFAULT_IMAGE,
      });
    } else {
      // Prefer direct content link if we found both /course/<slug> and /course/view/content/<slug>
      if (isContentLink && !/\/view\/content\//i.test(existing.link)) {
        existing.link = fullUrl;
      }
      if (existing.image === DEFAULT_IMAGE && image && image !== DEFAULT_IMAGE) {
        existing.image = image;
      }
      if (title.length > existing.title.length && !GENERIC_LINK_TEXT.test(title)) {
        existing.title = title;
      }
    }
  };

  // 1. Standard VMA card links (a.title inside .content-block / .head)
  $("a.title[href]").each((_: number, el: any) => {
    const a = $(el);
    const href = a.attr("href") || "";
    if (!isCourseOrClassHref(href)) return;
    const card = a.closest(
      ".card, .item, .course-card, .class-card, .activity-card, .box, [class*='col-'], li, article",
    );
    const container = card.length ? card : a.parent().parent().parent();
    const title = extractTitleFromContainer($, a, container);
    const image = extractImageFromContainer($, container);
    upsert(href, title, image);
  });

  // 2. Fallback for dashboard / My Courses cards with any course/class anchor
  $("a[href]").each((_: number, el: any) => {
    const a = $(el);
    const href = a.attr("href") || "";
    if (!isCourseOrClassHref(href)) return;
    const card = a.closest(
      ".card, .item, .course-card, .class-card, .activity-card, .box, .course-item, tr, li, article, [class*='col-']",
    );
    const container = card.length ? card : a.parent().parent();
    const title = extractTitleFromContainer($, a, container);
    const image = extractImageFromContainer($, container);
    upsert(href, title, image);
  });

  return Array.from(byKey.values());
}

function findMyCoursesSubLinks($: any, currentUrl: string): string[] {
  const found = new Set<string>();
  $("a[href]").each((_: number, el: any) => {
    const a = $(el);
    const href = absUrl(a.attr("href"));
    if (!href || !href.startsWith(BASE_URL)) return;
    if (href === currentUrl) return;
    const text = a.text().replace(/\s+/g, " ").trim();
    const combined = `${href} ${text}`;
    if (
      /(my[- ]?(courses|learning|activities|classes|registrations|programs)|enrolled|دوراتي|مقرراتي)/i.test(
        combined,
      ) &&
      !/\/(all-activity-list|all-classes-list|featured-activity-list|login|logout|signup|wishlist|cart)/i.test(
        href,
      )
    ) {
      found.add(href);
    }
  });
  return Array.from(found).slice(0, 4);
}

export const getPosts = async function ({
  filter,
  page,
  providerValue: _providerValue,
  signal,
  providerContext,
}: {
  filter: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const { axios, cheerio, kvStore } = providerContext;

  if (filter === "/my-courses") {
    if (page > 1) {
      return [];
    }

    const configuredPath =
      (await kvStore?.get<string>("myCoursesPath"))?.trim() || "/en/dashboard";
    const startUrl = absUrl(configuredPath) || `${BASE_URL}/en/dashboard`;

    const firstPage = await fetchAuthedPage(providerContext, startUrl, signal, true);
    if (!firstPage.html || isLoginPage(firstPage.html, firstPage.url)) {
      return [];
    }

    const $ = cheerio.load(firstPage.html);
    const merged = new Map<string, Post>();
    const addAll = (items: Post[]) => {
      for (const item of items) {
        const key = canonicalKey(item.link);
        if (!merged.has(key)) merged.set(key, item);
      }
    };

    addAll(extractPostsFromHtml($));

    // Also follow any "My Courses" / "My Activities" / "My Classes" tabs linked from the dashboard
    const subLinks = findMyCoursesSubLinks($, firstPage.url);
    const session = firstPage.session || (await getSession(providerContext));
    for (const subUrl of subLinks) {
      try {
        const res = await axios.get(subUrl, {
          headers: buildHeaders(providerContext, session, firstPage.url),
          signal,
        });
        const html = typeof res.data === "string" ? res.data : String(res.data || "");
        if (html && !isLoginPage(html)) {
          addAll(extractPostsFromHtml(cheerio.load(html)));
        }
      } catch {
        // Ignore optional tab fetch errors
      }
    }

    return Array.from(merged.values());
  }

  // Public catalog / specialty pages
  const basePath = absUrl(filter);
  const sep = basePath.includes("?") ? "&" : "?";
  const url = `${basePath}${sep}page=${page}`;
  const session = await getSession(providerContext);

  const res = await axios.get(url, {
    headers: buildHeaders(providerContext, session, BASE_URL + "/en"),
    signal,
  });
  const html = typeof res.data === "string" ? res.data : String(res.data || "");
  if (!html) return [];

  return extractPostsFromHtml(cheerio.load(html));
};

export const getSearchPosts = async function ({
  searchQuery,
  page,
  providerValue: _providerValue,
  signal,
  providerContext,
}: {
  searchQuery: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const { axios, cheerio } = providerContext;
  const session = await getSession(providerContext);
  const url = `${BASE_URL}/en/search?search-input=${encodeURIComponent(
    searchQuery,
  )}&page=${page}`;

  const res = await axios.get(url, {
    headers: buildHeaders(providerContext, session, BASE_URL + "/en"),
    signal,
  });
  const html = typeof res.data === "string" ? res.data : String(res.data || "");
  if (!html) return [];

  return extractPostsFromHtml(cheerio.load(html));
};
