import i18n from "../../i18n";
import ko from "../../i18n/resources/ko/voiceRoom.json";
import en from "../../i18n/resources/en/voiceRoom.json";
import ja from "../../i18n/resources/ja/voiceRoom.json";
import zhTW from "../../i18n/resources/zh-TW/voiceRoom.json";
import ptBR from "../../i18n/resources/pt-BR/voiceRoom.json";
import es from "../../i18n/resources/es/voiceRoom.json";

for (const [language, resources] of Object.entries({ ko, en, ja, "zh-TW": zhTW, "pt-BR": ptBR, es })) {
  if (!i18n.hasResourceBundle(language, "voiceRoom")) i18n.addResourceBundle(language, "voiceRoom", resources);
}
