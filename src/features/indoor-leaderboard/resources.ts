import i18n from "../../i18n";
import ko from "../../i18n/resources/ko/indoorLeaderboard.json";
import en from "../../i18n/resources/en/indoorLeaderboard.json";
import ja from "../../i18n/resources/ja/indoorLeaderboard.json";
import zhTW from "../../i18n/resources/zh-TW/indoorLeaderboard.json";
import ptBR from "../../i18n/resources/pt-BR/indoorLeaderboard.json";
import es from "../../i18n/resources/es/indoorLeaderboard.json";

for (const [language, resources] of Object.entries({ ko, en, ja, "zh-TW": zhTW, "pt-BR": ptBR, es })) {
  if (!i18n.hasResourceBundle(language, "indoorLeaderboard")) i18n.addResourceBundle(language, "indoorLeaderboard", resources);
}
