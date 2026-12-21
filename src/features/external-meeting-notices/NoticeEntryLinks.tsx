import { useLocalizedPath } from "../../hooks/useLocalizedNavigate";
import { buttonClass } from "../../theme/components";
import { LocalizedLink } from "../../components/LocalizedLink";
import { useEmbeddedMode } from "../../embedded/EmbeddedNavigationContext";
import { myNoticesPath } from "./paths";
import { useNoticeText } from "./text";

export default function NoticeEntryLinks({ groupId }: { groupId: string }) {
  const embedded = useEmbeddedMode();
  const { text } = useNoticeText();
  const base = myNoticesPath(groupId);
  const create = useLocalizedPath(`${base}/new`);
  const list = useLocalizedPath(base);
  const className = buttonClass({ variant: "secondary", wrap: true });
  if (embedded) return <>
    <a className={className} href={create}>{text.create}</a>
    <a className={className} href={list}>{text.manage}</a>
  </>;
  return <>
    <LocalizedLink className={className} to={`${base}/new`}>{text.create}</LocalizedLink>
    <LocalizedLink className={className} to={base}>{text.manage}</LocalizedLink>
  </>;
}
