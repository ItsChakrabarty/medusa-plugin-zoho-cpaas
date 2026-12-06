/**
 * Admin entry for Medusa's own admin (`exports["./admin"]` in package.json).
 *
 * The plugin's screens are built once, by `mercurjs plugin:build`, into
 * `.medusa/server/src/admin/index.mjs`. The Mercur admin reads that file
 * directly. Medusa's admin reads this file instead and expects a few more
 * sections, so this re-exports the same build in Medusa's shape:
 * - `formModule` and `displayModule` must exist (the plugin adds no custom
 *   fields or displays, so they're empty);
 * - translations sit under `i18nModule.resources`.
 *
 * Mercur-only sections (sidebar groups, layout preferences) are left out;
 * Medusa's admin lists the plugin's settings page under Extensions.
 */
import layer from "./.medusa/server/src/admin/index.mjs"

export default {
  routeModule: layer.routeModule ?? { routes: [] },
  menuItemModule: layer.menuItemModule ?? { menuItems: [] },
  widgetModule: layer.widgetModule ?? { widgets: [] },
  formModule: { customFields: {} },
  displayModule: { displays: {} },
  i18nModule: { resources: layer.i18nModule ?? {} },
}
