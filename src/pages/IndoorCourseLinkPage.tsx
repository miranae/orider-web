import { useEffect } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import "../features/indoor-link/resources";
import { ORIDER_APP_STORE_URL } from "../constants/appStoreLinks";
import {
  INDOOR_COURSE_SLUGS, detectDevice, indoorAppUrl, indoorCourseSlug, indoorPlayStoreUrl, type IndoorCourseSlug,
} from "../features/indoor-link/links";
import { Card, Stack, Text, buttonClass } from "../theme/components";

const IMAGES: Partial<Record<IndoorCourseSlug, string>> = {
  otgeori: "/about/hero-ride.jpg",
  "jamsil-yangsu": "/about/indoor-yangsu.jpg",
  namsan: "/about/indoor-namsan.jpg",
  bukak: "/about/indoor-bukak.jpg",
  haogogae: "/about/indoor-haogogae.jpg",
};

/** 실내 코스 광고 링크(`/:lang/indoor/:slug`)의 도착 화면. 로그인 없이 보인다. */
export default function IndoorCourseLinkPage() {
  const { lang, slug: rawSlug } = useParams();
  const { search } = useLocation();
  const { t } = useTranslation("indoorLink", { lng: lang });
  const slug = indoorCourseSlug(rawSlug);
  const device = detectDevice(window.navigator);
  const playUrl = indoorPlayStoreUrl(slug, search);
  const title = slug ? t(`courses.${slug}.name`) : t("title");

  useEffect(() => {
    document.title = `${title} | Orider`;
  }, [title]);

  return (
    <main className="mx-auto max-w-2xl p-4">
      <Stack gap="var(--dim-section-gap)">
        <Link to={`/${lang}/`} className={buttonClass({ variant: "ghost", size: "sm", touchHeight: true, flush: "start", className: "self-start" })}>
          {t("home")}
        </Link>
        {slug && IMAGES[slug] && <img src={IMAGES[slug]} alt="" className="w-full" />}
        <Stack gap="var(--space-2)">
          <Text as="h1" variant="pageTitle" tone="primary">{title}</Text>
          {slug && <Text as="p" variant="bodyLarge">{t(`courses.${slug}.description`)}</Text>}
          <Text as="p" variant="body">{t(slug ? "lead" : "pick")}</Text>
        </Stack>

        <Stack gap="var(--space-2)">
          {slug && device !== "desktop" && (
            <a href={indoorAppUrl(slug, device, playUrl)} className={buttonClass({ variant: "primary", size: "lg", block: true, wrap: true })}>
              {t("open")}
            </a>
          )}
          {device !== "android" && (
            <a href={ORIDER_APP_STORE_URL} className={buttonClass({ variant: "outline", size: "lg", block: true, wrap: true })}>
              {t("appStore")}
            </a>
          )}
          {device !== "ios" && (
            <a href={playUrl} className={buttonClass({ variant: "outline", size: "lg", block: true, wrap: true })}>
              {t("playStore")}
            </a>
          )}
        </Stack>

        <Stack gap="var(--space-2)">
          {slug && device !== "desktop" && (
            <>
              <Text as="p" variant="bodySmall">{t(device === "ios" ? "iosNote" : "androidNote")}</Text>
              <Text as="p" variant="bodySmall">{t("openHelp")}</Text>
            </>
          )}
          <Text as="p" variant="bodySmall" tone="tertiary">{t("need")}</Text>
        </Stack>

        <Card title={slug ? t("others") : undefined}>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {INDOOR_COURSE_SLUGS.filter((other) => other !== slug).map((other) => (
              <li key={other}>
                <Link to={`/${lang}/indoor/${other}${search}`} className={buttonClass({ variant: "ghost", block: true, wrap: true, align: "start" })}>
                  {t(`courses.${other}.name`)}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </Stack>
    </main>
  );
}
