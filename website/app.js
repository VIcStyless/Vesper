"use strict";
// Vesper website: language switching, OS detection, live release downloads, theme showcase, lightbox.
(() => {
  const REPO = "VIcStyless/Vesper";
  const RELEASES = `https://github.com/${REPO}/releases`;

  const ES = {
    "nav.features": "Funciones", "nav.screenshots": "Capturas", "nav.download": "Descargar", "nav.faq": "Preguntas", "nav.credits": "Créditos",
    "hero.pill": "Libre y de código abierto · Windows, macOS, Linux",
    "hero.title1": "El launcher de Minecraft,", "hero.title2": "reinventado.",
    "hero.lead": "Instala cualquier versión con Fabric, Quilt, Forge o NeoForge. Descubre mods y modpacks, entiende los fallos en lenguaje claro, vuelve atrás con snapshots… y personaliza cada píxel.",
    "hero.download": "Descargar Vesper", "hero.explore": "Ver funciones", "hero.fine": "Sin cuenta para explorar. Sin telemetría. GPL-3.0.",
    "float.snapshot": "Snapshot guardado: 312 archivos", "float.crash": "Fallo explicado: falta la dependencia «sodium»",
    "strip.works": "Compatible con",
    "features.title": "Todo lo que necesitas. Nada que sobre.",
    "features.sub": "Un núcleo nativo en Rust con una interfaz preciosa: arranca rápido, consume poco y es honesto con lo que hace.",
    "f1.t": "Juega a cualquier versión", "f1.d": "Desde las alfas antiguas hasta las últimas versiones, con Fabric, Quilt, Forge y NeoForge. Todo se verifica y el Java correcto se descarga solo.",
    "f2.t": "Mods sin líos", "f2.d": "Busca en Modrinth y CurseForge, revisa las dependencias antes de instalar, actualiza con un clic y vuelve atrás cualquier mod.",
    "f3.t": "Fallos explicados", "f3.d": "Qué ocurrió, la causa probable, el mod sospechoso, la confianza del diagnóstico y cómo arreglarlo.",
    "f4.t": "Snapshots y vuelta atrás", "f4.d": "Guarda el estado completo de una instancia, compara snapshots, recupera un mod o una configuración borrada o restaura todo.",
    "f5.t": "Analizador de conflictos", "f5.d": "Encuentra mods duplicados, dependencias que faltan o no coinciden, loaders equivocados y combinaciones problemáticas, con soluciones.",
    "f6.t": "Hazlo tuyo", "f6.d": "12 temas, editor de temas en directo, fondos animados o tus capturas, panel arrastrable y paleta de comandos.",
    "f7.t": "Estudio de modpacks", "f7.d": "Convierte una instancia en un modpack, crea versiones, compáralas y publícalas en Modrinth.",
    "f8.t": "Mundos y servidores", "f8.d": "Haz copias y mueve mundos entre instancias, sigue el estado de tus servidores y entra directamente a jugar.",
    "f9.t": "Trae tus instancias", "f9.d": "Importa desde Prism Launcher, MultiMC, el launcher oficial, CurseForge, .mrpack y exportaciones .zip.",
    "themes.title": "Un launcher, mil estilos.", "themes.sub": "Cambia entre los temas incluidos o diseña el tuyo: colores, fuentes, bordes, desenfoque, animaciones y fondos. Los temas son solo datos, así que es seguro compartirlos.",
    "shots.title": "Échale un vistazo", "shots.library": "Tu biblioteca", "shots.mods": "Gestor de mods", "shots.discover": "Descubre mods y modpacks", "shots.themes": "Temas", "shots.worlds": "Mundos", "shots.spanish": "Inglés y español",
    "dl.title": "Descarga Vesper", "dl.loading": "Buscando la última versión…",
    "dl.previewTitle": "Versión preliminar",
    "dl.previewBody": "Microsoft solo permite iniciar sesión en Minecraft a aplicaciones aprobadas, y el ID de aplicación de Vesper aún no está aprobado. Ya puedes instalar versiones, mods y modpacks y usar todas las herramientas; para jugar hace falta un ID de aplicación aprobado.",
    "dl.winReq": "Windows 10 u 11 (64 bits)", "dl.winHint": "Aún sin firma de código: en SmartScreen pulsa «Más información → Ejecutar de todas formas».",
    "dl.macReq": "Intel y Apple Silicon (universal)", "dl.macHint": "Sin firmar: la primera vez, clic derecho en la app y «Abrir».",
    "dl.linuxReq": "x86_64 · AppImage, Debian/Ubuntu, Fedora", "dl.linuxHint": "AppImage: dale permiso de ejecución (chmod +x) y ábrelo. En Arch/CachyOS el AppImage va genial.",
    "dl.all": "Todas las versiones y notas →",
    "faq.title": "Preguntas",
    "q1": "¿Vesper es gratis?", "a1": "Sí: libre y de código abierto bajo la GPL-3.0. Sin anuncios, sin telemetría y sin cuenta para explorar.",
    "q2": "¿Es seguro?", "a2": "Todo el código es público. Las descargas se verifican, las credenciales se guardan en el llavero del sistema, los temas no pueden ejecutar código y las extensiones funcionan aisladas, sin red ni acceso a archivos.",
    "q3": "¿Por qué aún no puedo iniciar sesión?", "a3": "Microsoft exige que cada launcher use un ID de aplicación aprobado para Minecraft, y el de Vesper está pendiente. Vesper nunca ofrecerá cuentas «no premium» ni se saltará la comprobación de propiedad.",
    "q4": "¿Funcionarán mis mods y mundos?", "a4": "Importa instancias de Prism Launcher, MultiMC, el launcher oficial y CurseForge, o modpacks en .mrpack/zip. Los archivos se copian, así que tu otro launcher no se toca.",
    "q5": "¿Qué versiones de Minecraft admite?", "a5": "Todas las versiones de Java Edition de la lista oficial de Mojang (versiones, snapshots e históricas), con el Java adecuado descargado automáticamente.",
    "q7": "¿Cómo funcionan las actualizaciones?", "a7": "Cuando sale una versión nueva, Vesper muestra un botón Actualizar. Con un clic descarga el paquete de tu sistema, comprueba su firma con la clave incluida en la app, lo instala y reinicia Vesper. Nada se instala sin tu clic, y espera a que cierres Minecraft. Vesper 0.1.0 es anterior al actualizador, así que desde esa versión hay que descargar una vez.",
    "q8": "¿Qué es Vesper Lite?", "a8": "Una edición más ligera para PCs antiguos o de gama baja. Mantiene lo necesario para jugar (instancias, versiones y cargadores de mods, mods y modpacks, descargas, ayuda con cierres inesperados, Java y cuentas) y deja fuera las partículas, los efectos de cristal, el panel personalizable y las herramientas extra. Comparte las mismas instancias que Vesper (solo puede estar abierta una de las dos a la vez) y se actualiza igual.",
    "q9": "¿Puedo jugar sin una cuenta premium?", "a9": "Una cuenta de Microsoft sin Minecraft puede jugar la demo oficial. Los perfiles sin conexión (un jugador y LAN con cualquier nombre) se desbloquean cuando hay una cuenta de Microsoft con Minecraft: Java Edition. Vesper no ofrece jugar al juego completo en modo \"no premium\" o pirata.",
    "f10.t": "Partículas y efectos", "f10.d": "Estrellas, brasas, nieve, pétalos y más flotan detrás del launcher, a juego con cada tema. Se pausan mientras juegas.",
    "f11.t": "Vesper Lite", "f11.d": "Una edición más ligera para PCs antiguos: solo lo esencial, sin efectos y con menos memoria. Comparte tus instancias con Vesper.",
    "f12.t": "Premium y sin conexión", "f12.d": "Inicia sesión con Microsoft para jugar en línea. Si tienes el juego, también puedes añadir perfiles sin conexión para un jugador y LAN con cualquier nombre.",
    "shots.accounts": "Premium y perfiles sin conexión", "shots.lite": "Vesper Lite", "shots.credits": "Acerca de y créditos",
    "dl.mobileTitle": "En tu móvil", "dl.mobileSub": "Vesper para Android e iOS se basa en Amethyst, el proyecto de la comunidad que ejecuta Minecraft: Java Edition en móviles y tabletas.",
    "dl.androidReq": "Android 7+ (recomendado 8+ y 4 GB de RAM)", "dl.androidGet": "Descargar (la mayoría de móviles)", "dl.androidAll": "Otros dispositivos", "dl.androidHint": "Permite instalar desde tu navegador cuando Android lo pida.",
    "dl.iosReq": "iOS 14–18 · instalación manual · necesita JIT", "dl.iosGet": "Muy pronto", "dl.iosHint": "No está en la App Store: instálalo con SideStore, AltStore o TrollStore. iOS 26 y posteriores aún no pueden ejecutarlo.",
    "q6": "¿Dónde se guardan mis datos?", "a6": "En tu carpeta de datos de usuario, separada de la app, así que actualizar o reinstalar nunca toca tus instancias. La base de datos se copia a diario.",
    "credits.title": "Hecho por VicStyles",
    "credits.bio": "Vesper está creado y diseñado por VicStyles, estudiante y desarrollador de España apasionado por Linux, los PCs y crear cosas. Sígueme:",
    "credits.links": "Todos mis enlaces →",
    "footer.legal": "Minecraft es una marca de Mojang Studios. Vesper no está afiliado ni respaldado por Mojang ni Microsoft.",
  };
  const DYN = {
    en: { downloadFor: "Download for {os}", detected: "Your system", latest: "Latest version: {v} · released {d}", none: "The first release is being built — check back soon, or build from source on GitHub.", failed: "Couldn't reach GitHub. See all downloads on the releases page.", pending: "Coming soon", mobile: "On a phone? Vesper for Android and iPhone is further down this page.", exe: "Installer (.exe)", msi: "MSI package (.msi)", dmg: "Disk image (.dmg)", fullDesc: "The complete launcher: every tool, themes, particles and effects.", liteDesc: "For older or low-end PCs: only the essentials, no effects, lower memory use. Shares your instances with Vesper.", downloadLite: "Download Vesper Lite for {os}" },
    es: { downloadFor: "Descargar para {os}", detected: "Tu sistema", latest: "Última versión: {v} · publicada el {d}", none: "La primera versión se está compilando. Vuelve pronto o compílala desde el código en GitHub.", failed: "No se pudo contactar con GitHub. Mira todas las descargas en la página de versiones.", pending: "Muy pronto", mobile: "¿Desde el móvil? Vesper para Android e iPhone está más abajo en esta página.", exe: "Instalador (.exe)", msi: "Paquete MSI (.msi)", dmg: "Imagen de disco (.dmg)", fullDesc: "El launcher completo: todas las herramientas, temas, partículas y efectos.", liteDesc: "Para PCs antiguos o de gama baja: solo lo esencial, sin efectos y con menos memoria. Comparte tus instancias con Vesper.", downloadLite: "Descargar Vesper Lite para {os}" },
  };

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const english = new Map($$("[data-i18n]").map((el) => [el.dataset.i18n, el.textContent]));
  const stored = localStorage.getItem("vesper-lang");
  let lang = stored === "es" || stored === "en" ? stored : (navigator.language || "en").toLowerCase().startsWith("es") ? "es" : "en";
  const fmt = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => (k in v ? v[k] : `{${k}}`));
  const tt = (k, v) => fmt(DYN[lang][k], v);

  // ---- OS detection
  const ua = navigator.userAgent || "";
  const plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
  const os = /android|iphone|ipad|ipod/i.test(ua) ? "mobile" : /win/i.test(plat) || /windows/i.test(ua) ? "windows" : /mac/i.test(plat) || /mac os/i.test(ua) ? "mac" : /linux|x11|cros/i.test(plat + ua) ? "linux" : "unknown";
  const OS_NAME = { windows: "Windows", mac: "macOS", linux: "Linux" };

  let release = null; // null = loading, false = failed, {} = release
  let edition = localStorage.getItem("vesper-edition") === "lite" ? "lite" : "full";
  // Vesper Lite's files are named after its product name, "Vesper Lite" (GitHub shows the space as a dot).
  const editionOf = (name) => (/^vesper[ ._-]?lite[_-]/i.test(name) ? "lite" : "full");

  function render() {
    document.documentElement.lang = lang;
    $$("[data-i18n]").forEach((el) => { el.textContent = lang === "es" ? ES[el.dataset.i18n] ?? english.get(el.dataset.i18n) : english.get(el.dataset.i18n); });
    $("#lang").textContent = lang === "es" ? "EN" : "ES";
    if (OS_NAME[os]) $("#hero-download-label").textContent = tt(edition === "lite" ? "downloadLite" : "downloadFor", { os: OS_NAME[os] });
    $$(".edition-switch button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.edition === edition)));
    $("#edition-desc").textContent = tt(edition === "lite" ? "liteDesc" : "fullDesc");
    if (os === "mobile") $("#hero-fine").textContent = tt("mobile");
    $$(".platform").forEach((p) => {
      p.classList.toggle("detected", p.dataset.os === os || (os === "mobile" && p.dataset.os === (/android/i.test(ua) ? "android" : "ios")));
      p.dataset.badge = tt("detected");
    });
    renderAssets();
  }

  function sizeOf(bytes) {
    return bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function classify(name) {
    const n = name.toLowerCase();
    if (n.endsWith(".sig") || n.endsWith(".json") || (n.endsWith(".tar.gz") && n.includes(".app"))) return null;
    if (editionOf(name) !== edition) return null;
    if (n.endsWith("-setup.exe")) return ["windows", tt("exe"), 0];
    if (n.endsWith(".msi")) return ["windows", tt("msi"), 1];
    if (n.endsWith(".dmg")) return ["mac", tt("dmg"), 0];
    if (n.endsWith(".appimage")) return ["linux", "AppImage", 0];
    if (n.endsWith(".deb")) return ["linux", "Debian / Ubuntu (.deb)", 1];
    if (n.endsWith(".rpm")) return ["linux", "Fedora / openSUSE (.rpm)", 2];
    return null;
  }

  function renderAssets() {
    const groups = { windows: [], mac: [], linux: [] };
    if (release && release.assets) {
      for (const a of release.assets) {
        const c = classify(a.name);
        if (c) groups[c[0]].push({ label: c[1], order: c[2], url: a.browser_download_url, size: a.size });
      }
    }
    for (const [kind, list] of Object.entries(groups)) {
      const box = $(`.assets[data-kind="${kind}"]`);
      box.textContent = "";
      list.sort((a, b) => a.order - b.order);
      if (list.length === 0) {
        const a = document.createElement("a");
        a.className = "asset placeholder";
        a.href = RELEASES;
        a.textContent = release === null ? "…" : tt("pending");
        box.appendChild(a);
        continue;
      }
      list.forEach((item, i) => {
        const a = document.createElement("a");
        a.className = `asset${i === 0 ? " primary" : ""}`;
        a.href = item.url;
        const label = document.createElement("span");
        label.textContent = item.label;
        const size = document.createElement("small");
        size.textContent = sizeOf(item.size);
        a.append(label, size);
        box.appendChild(a);
      });
      if (kind === os) $("#hero-download").href = list[0].url;
    }
    const v = $("#dl-version");
    if (release === null) return;
    if (release === false) v.textContent = tt("failed");
    else if (!release.tag_name) v.textContent = tt("none");
    else {
      const date = new Date(release.published_at).toLocaleDateString(lang === "es" ? "es-ES" : "en-US", { year: "numeric", month: "long", day: "numeric" });
      v.textContent = tt("latest", { v: release.tag_name, d: date });
      $("#version-pill").textContent = `${release.tag_name} · ${lang === "es" ? ES["hero.pill"] : english.get("hero.pill")}`;
    }
  }

  async function loadRelease() {
    try {
      const cached = sessionStorage.getItem("vesper-release");
      if (cached) { release = JSON.parse(cached); render(); return; }
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
      if (r.status === 404) release = {};
      else if (!r.ok) throw new Error(String(r.status));
      else release = await r.json();
      sessionStorage.setItem("vesper-release", JSON.stringify({ tag_name: release.tag_name, published_at: release.published_at, assets: (release.assets || []).map((a) => ({ name: a.name, size: a.size, browser_download_url: a.browser_download_url })) }));
    } catch {
      release = false;
    }
    render();
  }

  // ---- edition switch
  $$(".edition-switch button").forEach((b) => b.addEventListener("click", () => {
    edition = b.dataset.edition === "lite" ? "lite" : "full";
    localStorage.setItem("vesper-edition", edition);
    render();
  }));

  // ---- language toggle
  $("#lang").addEventListener("click", () => {
    lang = lang === "es" ? "en" : "es";
    localStorage.setItem("vesper-lang", lang);
    render();
  });

  // ---- theme showcase
  const shot = $("#theme-shot");
  $$(".theme-tabs button").forEach((b) => b.addEventListener("click", () => {
    $$(".theme-tabs button").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    shot.classList.add("fading");
    const img = new Image();
    img.onload = () => { shot.src = img.src; shot.alt = `Vesper with the ${b.textContent} theme`; shot.classList.remove("fading"); };
    img.src = `assets/screens/${b.dataset.shot}.webp`;
  }));

  // ---- lightbox
  const lb = $("#lightbox");
  $$(".gallery img").forEach((img) => img.addEventListener("click", () => { $("img", lb).src = img.src; $("img", lb).alt = img.alt; lb.hidden = false; }));
  lb.addEventListener("click", () => { lb.hidden = true; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") lb.hidden = true; });

  render();
  void loadRelease();
})();
