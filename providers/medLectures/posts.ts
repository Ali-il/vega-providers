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
  /^(read more|apply now|start learning|watch|watch now|view|view ondemand|view invoice|mark as archive|details|source|go to page|open|continue|continue learning|more|enter|enroll|register|ابدأ الآن|المزيد|مشاهدة|عرض)$/i;

function safeDecode(str: string): string {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function isCourseOrClassHref(href: string): boolean {
  if (!href) return false;
  if (/facebook\.com|twitter\.com|linkedin\.com|whatsapp\.com|t\.me/i.test(href)) {
    return false;
  }
  if (/live-cancel-coupon|validate-coupon|sharer|share\?|course-invoices|course-completed/i.test(href)) {
    return false;
  }
  return (
    /\/(?:en|ar)?\/?course\/(?!my-learning|my-courses|all-|featured|on-demand|live)/i.test(href) ||
    /\/(?:en|ar)?\/?classes\/view\//i.test(href)
  );
}

function canonicalKey(fullUrl: string): string {
  const courseMatch = fullUrl.match(/\/course(?:\/view\/content|-about)?\/([^?#]+)/i);
  if (courseMatch) {
    return "course:" + safeDecode(courseMatch[1]).replace(/\/+$/, "");
  }
  const classMatch = fullUrl.match(/\/classes\/view\/(?:content\/)?([^?#]+)/i);
  if (classMatch) {
    return "class:" + safeDecode(classMatch[1]).replace(/\/+$/, "");
  }
  return fullUrl.split("#")[0].replace(/\/+$/, "");
}

function extractMyLearningCourses($: any, showAllCourses: boolean): Post[] {
  const posts: Post[] = [];
  const seen = new Set<string>();

  // Real enrolled courses live in .product-item cards (excludes header notifications)
  $(".product-item").each((_: number, el: any) => {
    const card = $(el);

    const contentHref = card.find('a[href*="/course/view/content/"]').first().attr("href") || "";
    const aboutLink = card.find('a[href*="/course-about/"]').first();
    const aboutHref = aboutLink.attr("href") || "";

    // By default only show courses that have recorded On-Demand videos (/course/view/content/)
    if (!contentHref && !showAllCourses) {
      return;
    }

    const link = absUrl(contentHref || aboutHref);
    if (!link) return;

    const key = canonicalKey(link);
    if (seen.has(key)) return;

    const imgEl = card.find(".thumb-wrap img, img.thumb").first();
    const rawImg =
      imgEl.attr("data-src") ||
      imgEl.attr("data-original") ||
      imgEl.attr("src") ||
      "";
    const image =
      rawImg && !/\.svg(?:$|\?)/i.test(rawImg) ? absUrl(rawImg) : DEFAULT_IMAGE;

    let title = cleanText(aboutLink.text() || "");
    if (!title || GENERIC_LINK_TEXT.test(title)) {
      title =
        cleanText(imgEl.attr("alt") || "") ||
        cleanText(card.find(".title, h3, h4, h5").first().text() || "");
    }
    if (!title) return;

    seen.add(key);
    posts.push({
      title,
      link,
      image,
    });
  });

  return posts;
}

function extractPublicPosts($: any): Post[] {
  const byKey = new Map<string, Post>();

  $("a.title[href]").each((_: number, el: any) => {
    const a = $(el);
    const href = a.attr("href") || "";
    if (!isCourseOrClassHref(href)) return;

    const fullUrl = absUrl(href);
    const key = canonicalKey(fullUrl);
    if (byKey.has(key)) return;

    const title = cleanText(a.attr("title") || a.text() || "");
    if (!title || GENERIC_LINK_TEXT.test(title)) return;

    const card = a.closest(".head, .card, .item, [class*='col-'], li, article");
    const container = card.length ? card : a.parent().parent().parent();
    const imgEl = container.find("img").first();
    const rawImg =
      imgEl.attr("data-src") ||
      imgEl.attr("data-original") ||
      imgEl.attr("src") ||
      "";
    const image =
      rawImg && !/\.svg(?:$|\?)/i.test(rawImg) ? absUrl(rawImg) : DEFAULT_IMAGE;

    byKey.set(key, {
      title,
      link: fullUrl,
      image,
    });
  });

  return Array.from(byKey.values());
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

  if (filter === "/my-archived-courses" || filter === "/my-active-courses") {
    const targetPath =
      filter === "/my-archived-courses"
        ? "/en/course/my-learning/archive"
        : "/en/my-active-learning";
    const url =
      page > 1 ? `${BASE_URL}${targetPath}?page=${page}` : `${BASE_URL}${targetPath}`;

    const pageRes = await fetchAuthedPage(providerContext, url, signal, true);
    if (!pageRes.html || isLoginPage(pageRes.html, pageRes.url)) {
      return [];
    }

    const $ = cheerio.load(pageRes.html);
    // Avoid infinite pagination if there is no next page
    if (page > 1 && $(`.pagination a[href*="page=${page}"]`).length === 0) {
      return [];
    }

    const showAll = Boolean(await kvStore?.get<boolean>("showAllCourses"));
    return extractMyLearningCourses($, showAll);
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

  return extractPublicPosts(cheerio.load(html));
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

  return extractPublicPosts(cheerio.load(html));
};
