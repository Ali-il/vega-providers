import { Post, ProviderContext } from "../types";
import {
  PLACEHOLDER_IMAGE,
  encodeCourseLink,
  encodeVideoLink,
  fetchVideoCourses,
} from "./shared";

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
  if (page > 1) return [];

  const { courses, indexUrl } = await fetchVideoCourses(
    providerContext,
    undefined,
    signal,
  );
  if (!indexUrl || courses.length === 0) return [];

  if (filter === "courses") {
    return courses
      .filter((c) => !c.isSingleBucket)
      .map((c) => ({
        title: c.name,
        link: encodeCourseLink(indexUrl, c.fold),
        image: PLACEHOLDER_IMAGE,
        cornerTag: `${c.videos.length} lectures`,
      }));
  }

  if (filter === "singles") {
    const singles = courses
      .filter((c) => c.isSingleBucket)
      .flatMap((c) => c.videos);
    return singles.map((v) => ({
      title: v.title,
      link: encodeVideoLink(v.url, v.title),
      image: PLACEHOLDER_IMAGE,
    }));
  }

  // "all" — list every video directly
  return courses.flatMap((c) =>
    c.videos.map((v) => ({
      title: c.isSingleBucket ? v.title : `${c.name} — ${v.title}`,
      link: encodeVideoLink(v.url, v.title),
      image: PLACEHOLDER_IMAGE,
    })),
  );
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
  if (page > 1) return [];

  const q = searchQuery.trim().toLowerCase();
  if (!q) return [];

  const { courses, indexUrl } = await fetchVideoCourses(
    providerContext,
    undefined,
    signal,
  );
  if (!indexUrl || courses.length === 0) return [];

  const results: Post[] = [];

  for (const c of courses) {
    if (!c.isSingleBucket && c.name.toLowerCase().includes(q)) {
      results.push({
        title: c.name,
        link: encodeCourseLink(indexUrl, c.fold),
        image: PLACEHOLDER_IMAGE,
        cornerTag: `${c.videos.length} lectures`,
      });
    }
    for (const v of c.videos) {
      if (v.title.toLowerCase().includes(q)) {
        results.push({
          title: c.isSingleBucket ? v.title : `${c.name} — ${v.title}`,
          link: encodeVideoLink(v.url, v.title),
          image: PLACEHOLDER_IMAGE,
        });
      }
    }
  }

  return results;
};
