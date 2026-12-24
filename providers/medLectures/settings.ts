import { ProviderContext, SettingsField } from "../types";

export const getSettingsSchema = async function ({
  providerContext: _providerContext,
}: {
  providerContext: ProviderContext;
}): Promise<SettingsField[]> {
  return [
    {
      key: "myCoursesPath",
      type: "text",
      label: "My Courses Page URL or Path",
      description:
        "Leave default (/en/dashboard) unless your enrolled courses live at another path on medicalacademy.org",
      placeholder: "/en/dashboard",
      defaultValue: "/en/dashboard",
    },
    {
      key: "manualCookie",
      type: "text",
      label: "Manual Session Cookie (Optional)",
      description:
        "Leave empty to sign in via Vega's built-in browser. Only needed if you prefer pasting a Cookie header manually.",
      placeholder: "advanced-frontend=...",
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
