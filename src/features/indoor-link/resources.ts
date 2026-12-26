import i18n from "../../i18n";
import ko from "../../i18n/resources/ko/indoorLink.json";
import en from "../../i18n/resources/en/indoorLink.json";
import ja from "../../i18n/resources/ja/indoorLink.json";
import zhTW from "../../i18n/resources/zh-TW/indoorLink.json";
import ptBR from "../../i18n/resources/pt-BR/indoorLink.json";
import es from "../../i18n/resources/es/indoorLink.json";

// 광고로 처음 온 사람이 문구를 따로 내려받지 않게 화면 조각에 함께 싣는다.
for (const [language, resources] of Object.entries({ ko, en, ja, "zh-TW": zhTW, "pt-BR": ptBR, es })) {
  if (!i18n.hasResourceBundle(language, "indoorLink")) i18n.addResourceBundle(language, "indoorLink", resources);
}
