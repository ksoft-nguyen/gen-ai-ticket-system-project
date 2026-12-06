import { useId } from "react";
import Markdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
export function MarkdownDocumentReader({
  content,
  className = "document",
  allowLinks = true,
}: {
  content: string;
  className?: string;
  allowLinks?: boolean;
}) {
  const prefix = useId().replaceAll(":", "");
  const anchor = (offset: number | undefined) =>
    prefix + "-heading-" + (offset ?? 0);
  const outline: { title: string; offset: number }[] = [];
  let offset = 0;
  let fence = "";
  for (const line of content.split("\n")) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1]!;
      else if (marker[1]![0] === fence[0] && marker[1]!.length >= fence.length)
        fence = "";
    } else if (!fence) {
      const heading = line.match(/^#{1,3} +(.+?) *#*$/);
      if (heading) outline.push({ title: heading[1]!, offset });
    }
    offset += line.length + 1;
  }
  return (
    <article className={className} tabIndex={0} aria-label="Markdown document">
      {outline.length > 2 && (
        <details className="document-outline">
          <summary>Document contents</summary>
          <ul>
            {outline.map(({ title, offset }, i) => (
              <li key={i}>
                <a href={"#" + anchor(offset)}>{title}</a>
              </li>
            ))}
          </ul>
        </details>
      )}
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={{
          h1: ({ children, node }) => (
            <h2 tabIndex={-1} id={anchor(node?.position?.start.offset)}>
              {children}
            </h2>
          ),
          h2: ({ children, node }) => (
            <h3 tabIndex={-1} id={anchor(node?.position?.start.offset)}>
              {children}
            </h3>
          ),
          h3: ({ children, node }) => (
            <h4 tabIndex={-1} id={anchor(node?.position?.start.offset)}>
              {children}
            </h4>
          ),
          input: ({ checked }) => (
            <input
              type="checkbox"
              checked={checked ?? false}
              disabled
              aria-label="Document acceptance criterion"
            />
          ),
          a: ({ children, href }) =>
            allowLinks ? (
              <a href={href} rel="noreferrer noopener">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
        }}
      >
        {content}
      </Markdown>
    </article>
  );
}
