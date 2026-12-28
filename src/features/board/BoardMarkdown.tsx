import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useTranslation } from 'react-i18next';
import { normalizeUserContentUrl } from '../../utils/userContentUrl';
import { BoardImage, isBoardStorageImage } from './BoardImage';
import '../../pages/BoardDetail.css';

/** 게시글 본문 마크다운 — 상세와 목록 펼침이 같은 링크·이미지 주소 검증을 쓴다. */
export function BoardMarkdown({ content, imageUrls, className = '' }: {
  content: string;
  imageUrls?: string[];
  className?: string;
}) {
  const { t } = useTranslation('board');
  // 비공개 첨부(gs://)는 이 글에 등록된 것만 읽는다.
  const safeImageSrc = (src: string | undefined) =>
    isBoardStorageImage(src) && imageUrls?.includes(src) ? src : normalizeUserContentUrl(src);

  // prose-invert 는 다크 테마 전용이라 쓰지 않고, 헤딩·strong·code 색을 CSS 변수로 지정해 양쪽 테마를 맞춘다.
  return (
    <div className={`board-post-body prose max-w-none text-[var(--ink-1)] text-[length:var(--fs-sm)] leading-relaxed prose-headings:text-[var(--ink-0)] prose-strong:text-[var(--ink-0)] prose-em:text-[var(--ink-1)] prose-code:text-[var(--ink-0)] prose-blockquote:text-[var(--ink-2)] prose-blockquote:border-[var(--line)] prose-hr:border-[var(--line-soft)] prose-li:text-[var(--ink-1)] prose-a:text-[var(--lime)] prose-a:no-underline hover:prose-a:underline prose-img:rounded-[var(--r-lg)] ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={url => safeImageSrc(url) ?? ""}
        components={{
          a: ({ node: _node, href, children, ...props }) => {
            const safeHref = normalizeUserContentUrl(href);
            if (!safeHref) return <>{children}</>;
            return <a {...props} href={safeHref} target="_blank" rel="noopener noreferrer">{children}</a>;
          },
          img: ({ node: _node, src, ...props }) => {
            const safeSrc = safeImageSrc(src);
            if (!safeSrc) return null;
            return <BoardImage {...props} src={safeSrc} alt={props.alt || t("label.embeddedImage")} referrerPolicy="no-referrer" />;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
