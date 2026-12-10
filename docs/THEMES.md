# Theme format

Themes are JSON data validated by a strict schema (`src/theme/schema.ts`). Colors must be plain literals (`#rgb`, `#rrggbb[aa]`, `rgb[a]()`, `hsl[a]()`); `url()`, `var()` or anything else is rejected, so a theme can never load resources or run code.

```json
{
  "schema": "vesper-theme/1",
  "id": "my-theme",
  "name": "My Theme",
  "author": "you",
  "version": "1.0.0",
  "description": "…",
  "mode": "dark",
  "tokens": {
    "bg": "#0d0e14", "bgElevated": "#12131b", "surface": "#171925", "surfaceHover": "#1e2130", "border": "rgba(255,255,255,0.08)",
    "text": "#eceef7", "textMuted": "#a3a8bf", "textFaint": "#6b7089",
    "primary": "#7c5cff", "primaryText": "#ffffff", "secondary": "#3d8bff", "accent": "#ffd27a",
    "success": "#3ecf8e", "warning": "#f5b54a", "danger": "#ff5d6c",
    "sidebarBg": "#0f1018", "sidebarText": "#c9cce0", "titlebarBg": "#0d0e14", "cardBg": "#151722", "inputBg": "#10111a",
    "playFrom": "#7c5cff", "playTo": "#3d8bff",
    "shadow": "medium", "radius": 14, "buttonRadius": 10, "fontFamily": "system", "fontSize": 14, "density": "comfortable",
    "animationSpeed": 1, "transparency": 0, "blur": 18,
    "gradient": { "enabled": true, "from": "rgba(124,92,255,0.16)", "to": "rgba(61,139,255,0)", "angle": 160 },
    "iconStyle": "outline"
  },
  "background": { "type": "aurora", "value": "", "dim": 0.5, "blur": 0 }
}
```

`fontFamily` ∈ `system, inter, roboto, noto, ubuntu, fira, jetbrains, serif, rounded`; `shadow` ∈ `none, soft, medium, strong`; `density` ∈ `compact, comfortable, spacious`; `background.type` ∈ `none, aurora, image, video` (image/video must be a file imported through the editor; shared themes never carry file paths).

## Sharing

- Export to a `.json` file, or copy a share code (`VESPER-THEME:…`).
- A **community index** is any HTTPS JSON document set in Settings → Content sources:

```json
{ "name": "My gallery", "themes": [ { "theme": { …theme… }, "downloads": 1234 } ] }
```

Installed themes show an **Update** button when the index offers a different `version`.
