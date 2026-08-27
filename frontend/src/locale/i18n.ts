import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

import en from './en.json'; //English

// Only the fallback locale ships in the entry bundle; every other locale
// loads on demand so visitors never download translations they cannot read.
const localeLoaders: Record<string, () => Promise<{ default: object }>> = {
  es: () => import('./es.json'), //Spanish
  jp: () => import('./jp.json'), //Japanese
  zh: () => import('./zh.json'), //Mandarin
  zhTW: () => import('./zh-TW.json'), //Traditional Chinese
  ru: () => import('./ru.json'), //Russian
  de: () => import('./de.json'), //German
};

async function loadLocale(lng: string): Promise<void> {
  const loader = localeLoaders[lng];
  if (!loader || i18n.hasResourceBundle(lng, 'translation')) return;
  try {
    const mod = await loader();
    i18n.addResourceBundle(lng, 'translation', mod.default);
    // Re-emit so react-i18next re-renders with the freshly loaded bundle.
    if (i18n.language === lng) await i18n.changeLanguage(lng);
  } catch {
    // Fall back to English if the locale chunk fails to load.
  }
}

i18n.on('languageChanged', (lng) => {
  void loadLocale(lng);
});

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: {
        translation: en,
      },
    },
    partialBundledLanguages: true,
    fallbackLng: 'en',
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      lookupLocalStorage: 'docsgpt-locale',
    },
  });

i18n.changeLanguage(i18n.language);

export default i18n;
