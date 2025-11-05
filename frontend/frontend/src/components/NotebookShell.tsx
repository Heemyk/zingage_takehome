import { ReactNode } from "react";
import { Book } from "lucide-react";

interface NotebookShellProps {
  title: string;
  description?: string;
  children: ReactNode;
}

export const NotebookShell = ({ title, description, children }: NotebookShellProps) => {
  return (
    <div className="min-h-screen">
      <div className="max-w-5xl mx-auto px-6 py-12">
        <div className="mb-12 pb-6 border-b border-border">
          <div className="flex items-center gap-3 mb-4">
            <Book className="w-8 h-8 text-primary" />
            <h1 className="text-4xl font-bold">{title}</h1>
          </div>
          {description && (
            <p className="text-lg text-muted-foreground">{description}</p>
          )}
        </div>
        
        <div className="space-y-8">
          {children}
        </div>
      </div>
    </div>
  );
};
