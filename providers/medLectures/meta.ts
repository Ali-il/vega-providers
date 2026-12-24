import { Info, Link, ProviderContext } from "../types";
import {
  BASE_URL,
  DEFAULT_IMAGE,
  absUrl,
  buildHeaders,
  fetchAuthedPage,
  getSession,
  isLoginPage,
} from "./auth";

interface LectureEntry {
  title: string;
  link: string;
  type: "movie" | "series";
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function extractLectureLinks($: any, pageUrl: string): LectureEntry[] {
  const seen = new Set<string>();
  const lectures: LectureEntry[] = [];

  const addLecture = (href: string, rawTitle: string) => {
    const full = absUrl(href);
    if (!full || seen.has(full)) return;
    if (/facebook\.com|twitter\.com|linkedin\.com|whatsapp\.com|\/login/i.test(full)) {
      return;
    }
    const title = cleanText(rawTitle) || `Lecture ${lectures.length + 1}`;
    seen.add(full);
    lectures.push({ title, link: full, type: "series" });
  };

  // 1. Explicit content/lesson links (/classes/view/content/... or /course/view/content/...)
  $(
    '#lecture a[href*="/view/content/"], a[href*="/classes/view/content/"], a[href*="/course/view/content/"]',
  ).each((_: number, el: any) => {
    const a = $(el);
    const href = a.attr("href") || "";
    const text = cleanText(a.text()) || a.attr("title") || "";
    addLecture(href, text);
  });

  // 2. Lecture/lesson sidebar items with query params like ?id= or ?lesson= or ?content_id= or ?session=
  $(
    'a[href*="content_id="], a[href*="lesson_id="], a[href*="lecture_id="], a[href*="video_id="], a[href*="session_id="], .curriculum a[href], .syllabus a[href], .playlist a[href], .course-content a[href]',
  ).each((_: number, el: any) => {
    const a = $(el);
    const href = a.attr("href") || "";
    if (!href || href.startsWith("#") || /^javascript:/i.test(href)) return;
    if (!/content|lesson|lecture|video|session|watch|play|id=/i.test(href)) return;
    const text = cleanText(a.text()) || a.attr("title") || "";
    addLecture(href, text);
  });

  // 3. Direct data-url / onclick lecture items inside the player sidebar
  $("[data-url], [data-href], [data-video-url]").each((_: number, el: any) => {
    const node = $(el);
    const href =
      node.attr("data-video-url") ||
      node.attr("data-url") ||
      node.attr("data-href") ||
      "";
    if (!href || !/content|lesson|lecture|video|session|\.mp4|\.m3u8/i.test(href)) {
      return;
    }
    const text = cleanText(node.text()) || node.attr("title") || "";
    addLecture(href, text);
  });

  // Remove the exact same page URL if other specific sub-lecture links exist
  if (lectures.length > 1) {
    const filtered = lectures.filter(
      (l) => l.link.replace(/\/+$/, "") !== pageUrl.replace(/\/+$/, ""),
    );
    if (filtered.length > 0) return filtered;
  }

  return lectures;
}

function guessContentUrlFromCourseUrl(courseUrl: string): string | null {
  const m = courseUrl.match(/^(https?:\/\/[^/]+)\/(en|ar)\/course\/([^/?#]+)$/i);
  if (m) {
    return `${m[1]}/${m[2]}/course/view/content/${m[3]}`;
  }
  return null;
}

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const { axios, cheerio } = providerContext;
  const targetUrl = absUrl(link);
  const isContentPage = /\/view\/content\//i.test(targetUrl);

  // Fetch main page (use WebView auth only if this is a protected content URL)
  const pageRes = await fetchAuthedPage(
    providerContext,
    targetUrl,
    undefined,
    isContentPage,
  );
  let html = pageRes.html;
  let currentUrl = pageRes.url || targetUrl;
  let $ = cheerio.load(html);

  const title =
    cleanText($("h1").first().text()) ||
    cleanText($('meta[property="og:title"]').attr("content") || "") ||
    cleanText($("title").text().replace(/Virtual Medical Academy\s*[-|–]?\s*/i, "")) ||
    "Medical Lecture";

  const ogImage =
    $('meta[property="og:image"]').attr("content") ||
    $(".img-block img").first().attr("data-src") ||
    $(".img-block img").first().attr("src") ||
    $("img[src*='/cdn/']").first().attr("src") ||
    "";
  const image = absUrl(ogImage) || DEFAULT_IMAGE;

  const synopsis =
    cleanText($('meta[property="og:description"]').attr("content") || "") ||
    cleanText($('meta[name="description"]').attr("content") || "") ||
    cleanText($(".description, .course-description, .about-course").first().text()) ||
    "Virtual Medical Academy lecture";

  let lectures = extractLectureLinks($, currentUrl);

  // If we opened /en/course/<slug> and didn't find lecture links yet, try the course player page
  // (/en/course/view/content/<slug>) when we already have a session cookie.
  const guessedContentUrl = guessContentUrlFromCourseUrl(targetUrl);
  if (lectures.length === 0 && guessedContentUrl) {
    const session = pageRes.session || (await getSession(providerContext));
    if (session?.cookies) {
      try {
        const cRes = await axios.get(guessedContentUrl, {
          headers: buildHeaders(providerContext, session, targetUrl),
        });
        const cHtml =
          typeof cRes.data === "string" ? cRes.data : String(cRes.data || "");
        if (cHtml && !isLoginPage(cHtml)) {
          const $c = cheerio.load(cHtml);
          const contentLectures = extractLectureLinks($c, guessedContentUrl);
          if (contentLectures.length > 0) {
            lectures = contentLectures;
          }
        }
      } catch {
        // Fallback to direct content URL below
      }
    }
  }

  let linkList: Link[];
  let type: "movie" | "series";

  if (lectures.length > 1) {
    type = "series";
    linkList = [
      {
        title: "Lectures",
        directLinks: lectures.map((lec) => ({
          title: lec.title,
          link: lec.link,
          type: "series",
        })),
      },
    ];
  } else {
    type = "movie";
    const playUrl =
      lectures[0]?.link || guessedContentUrl || targetUrl;
    linkList = [
      {
        title: "Watch Lecture",
        directLinks: [
          {
            title: lectures[0]?.title || title,
            link: playUrl,
            type: "movie",
          },
        ],
      },
    ];
  }

  return {
    title,
    synopsis,
    image,
    imdbId: "",
    type,
    linkList,
    webUrl: targetUrl,
  };
};
