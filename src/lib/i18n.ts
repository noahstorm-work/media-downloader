import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import en from "./locales/en.json";

// Keep the document language in sync with the language the UI actually
// resolved to (the fallback when the system language has no pack yet), so
// screen readers and hyphenation never announce a language that is not shown.
function syncDocumentLanguage(language?: string) {
  document.documentElement.lang = i18n.resolvedLanguage || language || "en";
}

i18n.on("languageChanged", syncDocumentLanguage);

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
    },
    fallbackLng: "en",
    interpolation: {
      escapeValue: false,
    },
  })
  .then(() => syncDocumentLanguage(i18n.language));

export default i18n;
