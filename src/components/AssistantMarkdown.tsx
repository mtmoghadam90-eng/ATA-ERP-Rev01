import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export default function AssistantMarkdown({ text }: { text: string }) {
  return (
    <div className="space-y-2.5 break-words leading-7 text-slate-800">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        disallowedElements={['img', 'input']}
        components={{
          a: ({ children }) => <>{children}</>,
          h1: ({ children }) => <h3 className="text-base font-bold text-slate-950">{children}</h3>,
          h2: ({ children }) => <h4 className="text-sm font-bold text-slate-950">{children}</h4>,
          h3: ({ children }) => <h5 className="text-sm font-bold text-slate-950">{children}</h5>,
          strong: ({ children }) => <strong className="font-bold text-slate-950">{children}</strong>,
          ul: ({ children }) => <ul className="list-disc space-y-1 pr-5">{children}</ul>,
          ol: ({ children, start }) => <ol start={start} className="list-decimal space-y-1 pr-5">{children}</ol>,
          blockquote: ({ children }) => <blockquote className="border-r-2 border-indigo-300 pr-3 text-slate-600">{children}</blockquote>,
          pre: ({ children }) => <pre dir="ltr" className="overflow-x-auto rounded-lg bg-slate-100 p-2 text-left">{children}</pre>,
          code: ({ children }) => <code dir="ltr" className="rounded bg-slate-100 px-1">{children}</code>,
          table: ({ children }) => (
            <div className="max-w-full overflow-x-auto rounded-lg border border-slate-200 bg-white" tabIndex={0} role="region" aria-label="جدول پاسخ">
              <table className="min-w-full text-right leading-6">{children}</table>
            </div>
          ),
          th: ({ children }) => <th scope="col" className="min-w-20 bg-slate-100 px-3 py-2 font-bold"><bdi>{children}</bdi></th>,
          td: ({ children }) => <td className="border-t border-slate-100 px-3 py-2"><bdi>{children}</bdi></td>,
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
