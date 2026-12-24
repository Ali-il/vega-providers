import { Info, ProviderContext } from "../types";
import {
  PLACEHOLDER_IMAGE,
  decodeLinkMeta,
  fetchVideoCourses,
} from "./shared";

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = decodeLinkMeta(link);

  if (parsed.kind === "course" && parsed.fold) {
    const { courses } = await fetchVideoCourses(
      providerContext,
      parsed.baseUrl,
    );
    const course = courses.find((c) => c.fold === parsed.fold);
    const videos = course?.videos || [];
    const title = course?.name || parsed.fold;
    const image = course?.image || PLACEHOLDER_IMAGE;

    return {
      title,
      synopsis: `${videos.length} lecture video${videos.length === 1 ? "" : "s"} from your server.`,
      image,
      imdbId: "",
      type: "series",
      linkList: [
        {
          title: `Lectures (${videos.length})`,
          quality: "HD",
          directLinks: videos.map((v) => ({
            title: v.title,
            link: v.url,
            type: "series",
          })),
        },
      ],
    };
  }

  const title = parsed.title || "Lecture Video";
  return {
    title,
    synopsis: "Video lecture hosted on your media server.",
    image: parsed.image || PLACEHOLDER_IMAGE,
    imdbId: "",
    type: "movie",
    linkList: [
      {
        title: "Watch Lecture",
        quality: "HD",
        directLinks: [
          {
            title,
            link: parsed.baseUrl,
            type: "movie",
          },
        ],
      },
    ],
  };
};
