// Arc-style gradient themes. Each sets the drifting background blobs and the accent colour;
// everything else (glass panels, text, semantic colours) is shared.
export interface Theme {
  id: string;
  name: string;
  /** Background base, from top-left to bottom-right. */
  base: [string, string];
  /** Colours of the three drifting light blobs. */
  blobs: [string, string, string];
  accent: string;
  accent2: string;
  /** Text colour on top of the accent. */
  accentInk: string;
}

export const THEMES: Theme[] = [
  {
    id: "sunset",
    name: "Sunset",
    base: ["#2a1218", "#170d1c"],
    blobs: ["#ff7a59", "#f05a8a", "#8a4bd6"],
    accent: "#ff9478",
    accent2: "#f7a1c4",
    accentInk: "#2b0f0c",
  },
  {
    id: "ocean",
    name: "Ocean",
    base: ["#08182a", "#0b0f24"],
    blobs: ["#1fa2ff", "#12d8c5", "#5b4bff"],
    accent: "#5cc8ff",
    accent2: "#7cf0d8",
    accentInk: "#04131f",
  },
  {
    id: "aurora",
    name: "Aurora",
    base: ["#081a18", "#130b26"],
    blobs: ["#2ee6a6", "#3a7bff", "#c04bff"],
    accent: "#58f0b8",
    accent2: "#9d8cff",
    accentInk: "#04170f",
  },
  {
    id: "lavender",
    name: "Lavender",
    base: ["#1b1430", "#120f22"],
    blobs: ["#a78bfa", "#f0abfc", "#60a5fa"],
    accent: "#c4b5fd",
    accent2: "#f5b4fb",
    accentInk: "#1a1033",
  },
  {
    id: "forest",
    name: "Forest",
    base: ["#0d1a12", "#141a0c"],
    blobs: ["#4ade80", "#d4c85a", "#2f9e8f"],
    accent: "#86efac",
    accent2: "#e7dc7a",
    accentInk: "#06180c",
  },
  {
    id: "mono",
    name: "Mono",
    base: ["#141416", "#0c0c0e"],
    blobs: ["#6b6b78", "#3d3d48", "#8a8a96"],
    accent: "#e8e8ee",
    accent2: "#b8b8c4",
    accentInk: "#111114",
  },
];

export function themeById(id: string | undefined): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

/** Writes the theme's colours into CSS variables on the page. */
export function applyTheme(t: Theme) {
  const s = document.documentElement.style;
  s.setProperty("--base-1", t.base[0]);
  s.setProperty("--base-2", t.base[1]);
  s.setProperty("--blob-1", t.blobs[0]);
  s.setProperty("--blob-2", t.blobs[1]);
  s.setProperty("--blob-3", t.blobs[2]);
  s.setProperty("--accent", t.accent);
  s.setProperty("--accent-2", t.accent2);
  s.setProperty("--accent-ink", t.accentInk);
  document.documentElement.dataset.theme = t.id;
}
