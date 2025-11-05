import { ReactNode } from "react";

interface BlockMarkdownProps {
  children: ReactNode;
}

export const BlockMarkdown = ({ children }: BlockMarkdownProps) => {
  return (
    <div className="bg-card border border-border rounded-lg p-6">
      <div className="markdown-content prose prose-invert prose-cyan max-w-none">
        {children}
      </div>
      
      <style>{`
        .markdown-content h2 {
          color: hsl(var(--primary));
          font-size: 1.5rem;
          font-weight: 700;
          margin-top: 1.5rem;
          margin-bottom: 1rem;
          border-bottom: 1px solid hsl(var(--border));
          padding-bottom: 0.5rem;
        }
        
        .markdown-content h3 {
          color: hsl(var(--foreground));
          font-size: 1.25rem;
          font-weight: 600;
          margin-top: 1.25rem;
          margin-bottom: 0.75rem;
        }
        
        .markdown-content p {
          color: hsl(var(--muted-foreground));
          line-height: 1.7;
          margin-bottom: 1rem;
        }
        
        .markdown-content code {
          background: hsl(var(--code-background));
          border: 1px solid hsl(var(--code-border));
          padding: 0.2rem 0.4rem;
          border-radius: 0.25rem;
          font-size: 0.875rem;
          color: hsl(var(--primary));
        }
        
        .markdown-content ul {
          list-style-type: disc;
          margin-left: 1.5rem;
          margin-bottom: 1rem;
        }
        
        .markdown-content ol {
          list-style-type: decimal;
          margin-left: 1.5rem;
          margin-bottom: 1rem;
        }
        
        .markdown-content li {
          color: hsl(var(--muted-foreground));
          margin-bottom: 0.5rem;
        }
        
        .markdown-content strong {
          color: hsl(var(--foreground));
          font-weight: 600;
        }
        
        .markdown-content h4 {
          color: hsl(var(--foreground));
          font-size: 1.1rem;
          font-weight: 600;
          margin-top: 1rem;
          margin-bottom: 0.5rem;
        }
      `}</style>
    </div>
  );
};
