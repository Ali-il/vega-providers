import { Info, Link, ProviderContext } from "../types";
import {
  DEFAULT_IMAGE,
  absUrl,
  buildHeaders,
  fetchAuthedPage,
  getSession,
  isLoginPage,
} from "./auth";

interface DirectLecture {
  title: string;
  link: string;
  description?: string;
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function formatDuration(seconds: unknown): string {
  const sec = Number(seconds);
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => (n < 10 ? "0" + n : String(n));
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
  return `${m}:${pad(s)}`;
}

function isPlayableMediaUrl(raw: string): boolean {
  if (!raw) return false;
  return (
    /\.(?:mp4|m3u8|webm|mov)(?:[?#]|$)/i.test(raw) ||
    /vimeo\.com|youtu\.be|youtube\.com/i.test(raw)
  );
}

function extractContentItems($: any): DirectLecture[] {
  const items: DirectLecture[] = [];
  const seen = new Set<string>();

  $(".content-item[data-source]").each((_: number, el: any) => {
    const raw = $(el).attr("data-source");
    if (!raw) return;
    try {
      const ds = JSON.parse(raw);
      const dataUrl = typeof ds?.data === "string" ? ds.data.trim() : "";
      if (!dataUrl || !isPlayableMediaUrl(dataUrl)) return;

      const mediaUrl = absUrl(dataUrl);
      if (!mediaUrl || seen.has(mediaUrl)) return;
      seen.add(mediaUrl);

      const rawTitle = cleanText(ds.title || $(el).text() || "");
      const dur = formatDuration(ds.duration);
      const num = items.length + 1;
      const title = dur ? `${num}. ${rawTitle} (${dur})` : `${num}. ${rawTitle}`;

      items.push({
        title: title || `Lecture ${num}`,
        link: mediaUrl,
        description: dur ? `Duration: ${dur}` : undefined,
      });
    } catch {
      // Ignore malformed data-source JSON
    }
  });

  return items;
}

function extractClassLectureLinks($: any): DirectLecture[] {
  const items: DirectLecture[] = [];
  const seen = new Set<string>();

  $('#lecture a[href*="/classes/view/content/"], a[href*="/classes/view/content/"]').each(
    (_: number, el: any) => {
      const a = $(el);
      const full = absUrl(a.attr("href") || "");
      if (!full || seen.has(full)) return;
      seen.add(full);
      const title = cleanText(a.text() || a.attr("title") || "") || `Lecture ${items.length + 1}`;
      items.push({ title, link: full });
    },
  );

  return items;
}

function guessContentUrl(url: string): string | null {
  const m = url.match(/^(https?:\/\/[^/]+)\/(en|ar)\/course(?:-about)?\/([^/?#]+)$/i);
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
  const isProtected = /\/view\/content\/|\/course-about\//i.test(targetUrl);

  const pageRes = await fetchAuthedPage(
    providerContext,
    targetUrl,
    undefined,
    isProtected,
  );
  let $ = cheerio.load(pageRes.html || "");

  let title =
    cleanText($("h1").first().text()) ||
    cleanText($('meta[property="og:title"]').attr("content") || "") ||
    cleanText($("title").text().replace(/Virtual Medical Academy\s*[-|–]?\s*/i, "")) ||
    "Medical Lecture";

  const rawImg =
    $('meta[property="og:image"]').attr("content") ||
    $(".img-block img, .thumb-wrap img").first().attr("data-src") ||
    $(".img-block img, .thumb-wrap img").first().attr("src") ||
    $("img[src*='/cdn/']").first().attr("src") ||
    "";
  const image = rawImg && !/\.svg(?:$|\?)/i.test(rawImg) ? absUrl(rawImg) : DEFAULT_IMAGE;

  let synopsis =
    cleanText($('meta[property="og:description"]').attr("content") || "") ||
    cleanText($('meta[name="description"]').attr("content") || "") ||
    "";

  // 1. Primary: extract all direct video lectures from .content-item[data-source]
  let lectures = extractContentItems($);

  // 2. If we landed on /course/<slug> or /course-about/<slug>, try fetching /course/view/content/<slug>
  const guessedContent = guessContentUrl(targetUrl);
  if (lectures.length === 0 && guessedContent) {
    const session = pageRes.session || (await getSession(providerContext));
    if (session?.cookies) {
      try {
        const cRes = await axios.get(guessedContent, {
          headers: buildHeaders(providerContext, session, targetUrl),
        });
        const cHtml = typeof cRes.data === "string" ? cRes.data : String(cRes.data || "");
        if (cHtml && !isLoginPage(cHtml)) {
          const $c = cheerio.load(cHtml);
          const found = extractContentItems($c);
          if (found.length > 0) {
            lectures = found;
            const cTitle = cleanText($c("h1").first().text());
            if (cTitle) title = cTitle;
          }
        }
      } catch {
        // Ignore fallback failure
      }
    }
  }

  // 3. Library classes (/en/classes/view/<slug>)
  if (lectures.length === 0) {
    lectures = extractClassLectureLinks($);
  }

  if (!synopsis) {
    synopsis =
      lectures.length > 0
        ? `${lectures.length} recorded lecture${lectures.length > 1 ? "s" : ""} on Virtual Medical Academy.`
        : "Virtual Medical Academy course.";
  }

  let linkList: Link[];
  let type: "movie" | "series";

  if (lectures.length > 1) {
    type = "series";
    linkList = [
      {
        title: `Lectures (${lectures.length})`,
        quality: "HD",
        directLinks: lectures.map((lec) => ({
          title: lec.title,
          link: lec.link,
          description: lec.description,
          type: "series",
        })),
      },
    ];
  } else if (lectures.length === 1) {
    type = "movie";
    linkList = [
      {
        title: "Watch Lecture",
        quality: "HD",
        directLinks: [
          {
            title: lectures[0].title,
            link: lectures[0].link,
            description: lectures[0].description,
            type: "movie",
          },
        ],
      },
    ];
  } else {
    type = "movie";
    linkList = [
      {
        title: "Course Video",
        quality: "HD",
        directLinks: [
          {
            title: title,
            link: guessedContent || targetUrl,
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
  };
};
