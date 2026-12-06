/**
 * Sidebar groups this plugin adds to the Mercur admin's settings menu.
 *
 * Declares a "Communication" group, placed after the built-in General group
 * (rank 0) and before Developer (rank 1). The Zoho CPaaS page joins it through
 * `group: "communication"` in its route config. Another plugin can declare the
 * same id to share the heading.
 *
 * Medusa's own admin doesn't read this file; there the page is listed under
 * Extensions. Only a type is imported from Mercur's SDK (erased at build time),
 * so Medusa stores don't need Mercur installed.
 */
import type { NavigationConfig } from "@mercurjs/dashboard-sdk"

const navigation: NavigationConfig<"communication"> = {
  groups: [
    {
      id: "communication",
      label: "zohoCpaas.navGroup",
      translationNs: "translation",
      rank: 0.5,
    },
  ],
}

export default navigation
