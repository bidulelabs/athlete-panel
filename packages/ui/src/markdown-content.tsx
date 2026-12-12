'use client';

import { Component, createContext, useContext, useId, useMemo, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { canRenderMarkdown, markdownUrl } from './markdown';

export const PublicDemoContext = createContext(false);

const EXTERNAL_LINK_PATTERN = /^(?:https?:|mailto:|[/\\]{2})/i;

function MarkdownFallback({ source }: { source: string }) {
  return <div className="ui-markdown-fallback">{source}</div>;
}

class MarkdownBoundary extends Component<
  { source: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? (
      <MarkdownFallback source={this.props.source} />
    ) : (
      this.props.children
    );
  }
}

function markdownComponents(prefix: string, publicDemo: boolean): Components {
  return {
    // Content headings live below the surrounding page/dialog and field headings.
    h1: ({ children }) => <h4 className="ui-markdown-heading-1">{children}</h4>,
    h2: ({ children, id, className = '' }) => (
      <h5
        id={id === 'footnote-label' ? `${prefix}footnote-label` : id}
        className={`ui-markdown-heading-2 ${className}`}
      >
        {children}
      </h5>
    ),
    h3: ({ children }) => <h6>{children}</h6>,
    h4: ({ children }) => <h6>{children}</h6>,
    h5: ({ children }) => <h6>{children}</h6>,
    h6: ({ children }) => <h6>{children}</h6>,
    img: ({ alt }) => <>{alt}</>,
    a: ({ node: _node, href, children, ...props }) => {
      if (!href) return <>{children}</>;
      const trimmedHref = href.trim();
      if (publicDemo && EXTERNAL_LINK_PATTERN.test(trimmedHref)) {
        const text =
          typeof children === 'string'
            ? children.trim()
            : Array.isArray(children) && children.length === 1 && typeof children[0] === 'string'
              ? children[0].trim()
              : null;
        const matchesHref =
          text !== null &&
          (text === trimmedHref || trimmedHref.toLowerCase() === `mailto:${text.toLowerCase()}`);
        return matchesHref ? (
          <span>{children}</span>
        ) : (
          <span>
            {children} ({trimmedHref})
          </span>
        );
      }
      const external = /^(?:https?:|[/\\]{2})/i.test(href);
      return (
        <a
          {...props}
          aria-describedby={
            props['aria-describedby'] === 'footnote-label'
              ? `${prefix}footnote-label`
              : props['aria-describedby']
          }
          href={href}
          target={external ? '_blank' : undefined}
          rel={external ? 'noopener noreferrer' : undefined}
        >
          {children}
        </a>
      );
    },
    table: ({ children }) => (
      <div className="ui-markdown-scroll" role="region" aria-label="Table" tabIndex={0}>
        <table>{children}</table>
      </div>
    ),
    pre: ({ children }) => (
      <pre tabIndex={0} aria-label="Code block">
        {children}
      </pre>
    ),
  };
}

/** Read-only Markdown. The source stays in the feature's existing string field. */
export function MarkdownContent({
  source,
  className = '',
  publicDemo,
}: {
  source: string;
  className?: string;
  publicDemo?: boolean;
}) {
  const id = useId();
  const prefix = `markdown-${id}-`;
  const contextPublicDemo = useContext(PublicDemoContext);
  const isPublicDemo = publicDemo ?? contextPublicDemo;
  const canRender = useMemo(() => canRenderMarkdown(source), [source]);
  return (
    <div className={`ui-markdown ${className}`}>
      {canRender ? (
        <MarkdownBoundary key={source} source={source}>
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkBreaks]}
            remarkRehypeOptions={{ clobberPrefix: prefix }}
            urlTransform={markdownUrl}
            components={markdownComponents(prefix, isPublicDemo)}
          >
            {source}
          </ReactMarkdown>
        </MarkdownBoundary>
      ) : (
        <MarkdownFallback source={source} />
      )}
    </div>
  );
}
