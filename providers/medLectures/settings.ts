import { ProviderContext, SettingsField } from "../types";

export const getSettingsSchema = async function ({
  providerContext: _providerContext,
}: {
  providerContext: ProviderContext;
}): Promise<SettingsField[]> {
  return [
    {
      key: "showAllCourses",
      type: "toggle",
      label: "Show Non-Video / Live-Only Courses",
      description:
        "Off by default so only courses with recorded On-Demand lectures appear in My Courses.",
      defaultValue: false,
    },
    {
      key: "manualCookie",
      type: "text",
      label: "Manual Session Cookie (Optional)",
      description:
        "Leave empty to sign in via Vega's built-in browser. Only needed if you prefer pasting a Cookie header manually.",
      placeholder: "_identity-frontend=...; advanced-frontend=...",
      defaultValue: "",
    },
    {
      key: "resetSession",
      type: "toggle",
      label: "Sign Out / Re-Login Next Time",
      description:
        "Turn ON to clear the saved medicalacademy.org session and prompt login again.",
      defaultValue: false,
    },
  ];
};
