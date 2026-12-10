# Extension API (v1)

Extensions add **dashboard widgets** and **pages** built with plain HTML/CSS/JS. They run in sandboxed iframes (`sandbox="allow-scripts"`, opaque origin) served from `vesperext://` with a CSP that forbids network access. They can't touch the launcher DOM, IPC, files or accounts — only the bridge methods below, gated by permissions the user approves when enabling the extension.

## Package

A folder or `.zip` with `manifest.json` at the root (max 20 MB, no executables):

```json
{
  "id": "playtime-goals",
  "name": "Playtime Goals",
  "version": "1.0.0",
  "apiVersion": 1,
  "author": "you",
  "description": "What it does",
  "permissions": ["instances:read", "notifications", "storage"],
  "widgets": [{ "id": "goal", "title": "Playtime goal", "entry": "widget.html", "height": 170 }],
  "pages":   [{ "id": "settings", "title": "Settings", "entry": "page.html" }]
}
```

Install from **Extensions → Install from folder / .zip**. Extensions start disabled; enabling shows the requested permissions.

## Permissions

| Permission | Grants |
|---|---|
| `instances:read` | `instances.list` (names, versions, loaders, playtime) |
| `instances:launch` | `instances.launch` (the user confirms every launch) |
| `notifications` | `notify` |
| `system:read` | `system.metrics` |
| `content:search` | `content.search` (Modrinth, through the launcher) |
| `storage` | `storage.get` / `storage.set` (64 KB per value, namespaced per extension) |

`host.info` and `theme.get` need no permission.

## Calling the bridge

Use **classic scripts** (WebKitGTK doesn't load ES modules over custom schemes). The sample ships a ready-made client, `vesper.js`:

```html
<script src="vesper.js"></script>
<script>
(async () => {
  await vesperTheme();                       // applies the launcher's colors as CSS variables
  const instances = await vesper("instances.list");
  await vesper("notify", { title: "Hello", body: `${instances.length} instances` });
})();
</script>
```

Protocol: post `{ vesper: 1, id, method, params }` to `parent`; the host replies with `{ vesper: 1, id, result }` or `{ vesper: 1, id, error }`. Calls are rate-limited (120/minute per frame).
