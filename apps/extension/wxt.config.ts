import { defineConfig } from "wxt";
import { parseServiceUrl } from "./features/service-url";

export default defineConfig({
  manifest: () => {
    const projectUrl = parseServiceUrl(import.meta.env.WXT_SUPABASE_URL);
    const apiUrl = parseServiceUrl(import.meta.env.WXT_UPLOAD_API_URL);
    const r2Url = parseServiceUrl(import.meta.env.WXT_R2_ENDPOINT);
    const publicKey = import.meta.env.WXT_CHROME_PUBLIC_KEY;
    // Chrome match patterns apply to all ports for the chosen host.
    return {
      name: "autofill.sh",
      description: "Fill selected form fields from your profile.",
      minimum_chrome_version: "116",
      permissions: ["identity", "storage"],
      host_permissions: [
        ...new Set(
          [projectUrl, apiUrl, r2Url].flatMap((url) =>
            url ? [`${url.protocol}//${url.hostname}/*`] : [],
          ),
        ),
      ],
      ...(publicKey && { key: publicKey }),
    };
  },
});
