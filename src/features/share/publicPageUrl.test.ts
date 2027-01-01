import { expect, it } from "vitest";
import { publicPageUrl } from "./publicPageUrl";

it.each(["ko", "en"])("%s 임베드 주소를 일반 웹 주소로 바꾸고 인증 정보를 버린다", lang => {
  expect(publicPageUrl(`https://orider.co.kr/${lang}/embed/courses/c1?contractVersion=1#handoff=secret`, "/course/c1"))
    .toBe(`https://orider.co.kr/${lang}/course/c1`);
});
