# User Plugin Packages

Prime Mark supports trusted local single-file Lattice plugins.

## Location

```text
macOS: ~/Library/Application Support/Prime Mark/plugins
Windows: %AppData%/Prime Mark/plugins
Linux: ~/.config/Prime Mark/plugins
```

The exact directory is available from `Plugins & Status > Open Folder`. Plugin files created
under the old `md-editor-desktop` directory are moved to `Prime Mark` on first launch after the rename.

## Package Format

```json
{
  "schemaVersion": 1,
  "id": "example-plugin",
  "name": "Example Plugin",
  "version": "1.0.0",
  "description": "Example plugin.",
  "layer": "business",
  "inject": ["markdown"],
  "async": false,
  "entry": "ctx => { ctx.provide('exampleService', { ping: () => 'pong' }); }"
}
```

`entry` is executed as a trusted JavaScript function with the Lattice plugin context.

## Lifecycle

- Install imports a package and rebuilds the Lattice runtime.
- Upgrade requires the same plugin id and a higher version.
- Uninstall removes the user package and rebuilds the runtime.
- Protected built-in plugins cannot be replaced, upgraded, or uninstalled.
- Enable and disable choices are persisted and restored on the next startup.

Only install plugins you trust. User plugins run with application privileges.

A complete example is available at `frontend/public/plugin-example.json`.
