// Shows language codes like "en" or "pt-BR" as readable names.
const display = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" });
  } catch {
    return null;
  }
})();

export function langName(code: string): string {
  if (code === "all") return "Multi-language";
  if (code === "other") return "Other";
  try {
    return display?.of(code) ?? code;
  } catch {
    return code;
  }
}
