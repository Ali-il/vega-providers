import { ProviderContext, SettingsField } from "../types";

export const getSettingsSchema = async function ({
  providerContext: _providerContext,
}: {
  providerContext: ProviderContext;
}): Promise<SettingsField[]> {
  return [
    {
      key: "indexUrl",
      type: "text",
      label: "Private Library Index URL",
      description:
        "Paste your secret media server index URL (e.g. https://your-domain/library-XXXX.html). Saved locally on your device only.",
      placeholder: "https://media.example.com/library-xxxx.html",
      defaultValue: "",
    },
    {
      key: "videoFolderPrefix",
      type: "text",
      label: "Video Folder Filter",
      description:
        "Only show folders starting with this prefix (default: #Video).",
      placeholder: "#Video",
      defaultValue: "#Video",
    },
  ];
};
