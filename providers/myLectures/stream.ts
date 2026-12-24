import { ProviderContext, Stream } from "../types";
import { decodeLinkMeta } from "./shared";

function detectStreamType(url: string): "m3u8" | "mp4" {
  if (/\.m3u8(?:[?#]|$)/i.test(url)) return "m3u8";
  return "mp4";
}

export const getStream = async function ({
  link,
  type: _type,
  signal: _signal,
  providerContext: _providerContext,
  isDownload: _isDownload,
}: {
  link: string;
  type: string;
  signal?: AbortSignal;
  providerContext: ProviderContext;
  isDownload?: boolean;
}): Promise<Stream[]> {
  const { baseUrl } = decodeLinkMeta(link);
  if (!baseUrl) return [];

  return [
    {
      server: "My Server",
      link: baseUrl,
      type: detectStreamType(baseUrl),
      quality: "1080",
    },
  ];
};
