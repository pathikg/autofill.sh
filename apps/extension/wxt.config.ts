import { defineConfig } from "wxt";
import { parseSupabaseUrl } from "./features/auth/supabase-url";

export default defineConfig({
  manifest: () => {
    const projectUrl = parseSupabaseUrl(import.meta.env.WXT_SUPABASE_URL);
    const publicKey = import.meta.env.WXT_CHROME_PUBLIC_KEY;
    // Chrome match patterns apply to all ports for the chosen host.
    return {
      name: "autofill.sh",
      description: "Fill selected form fields from your profile.",
      minimum_chrome_version: "116",
      permissions: ["identity", "storage"],
      ...(projectUrl && {
        host_permissions: [`${projectUrl.protocol}//${projectUrl.hostname}/*`],
      }),
      ...(publicKey && { key: publicKey }),
    };
  },
});
