import { create } from "zustand";
import en from "./en";
import es from "./es";

export type Dict = Record<string, string>;
export const dictionaries: Record<string, Dict> = { en, es };
export const languages = [
  { code: "en", name: "English" },
  { code: "es", name: "Español" },
];

interface LangState { lang: string; set: (l: string) => void }
export const useLang = create<LangState>((set) => ({
  lang: "en",
  set: (lang) => {
    const l = dictionaries[lang] ? lang : "en";
    document.documentElement.lang = l;
    set({ lang: l });
  },
}));

export function currentLanguage(): string {
  return useLang.getState().lang;
}

export type Vars = Record<string, string | number>;

function interpolate(s: string, vars?: Vars): string {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

export function translate(lang: string, key: string, vars?: Vars): string {
  const dict = dictionaries[lang] ?? en;
  if (vars && typeof vars.count === "number") {
    const rule = new Intl.PluralRules(lang).select(vars.count);
    const plural = dict[`${key}.${rule}`] ?? en[`${key}.${rule}`] ?? dict[`${key}.other`] ?? en[`${key}.other`];
    if (plural) return interpolate(plural, vars);
  }
  const s = dict[key] ?? en[key];
  if (s === undefined) {
    if (import.meta.env.DEV) console.warn(`missing translation: ${key}`);
    return key;
  }
  return interpolate(s, vars);
}

export function t(key: string, vars?: Vars): string {
  return translate(currentLanguage(), key, vars);
}

/** Hook: re-renders on language change. */
export function useT() {
  const lang = useLang((s) => s.lang);
  return (key: string, vars?: Vars) => translate(lang, key, vars);
}
