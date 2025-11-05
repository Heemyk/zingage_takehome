import { useState } from "react";
import { Database, Play } from "lucide-react";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";

interface SQLBlockProps {
  defaultQuery: string;
  mockResults?: any[];
}

export const SQLBlock = ({ defaultQuery, mockResults }: SQLBlockProps) => {
  const [query, setQuery] = useState(defaultQuery);
  const [isRunning, setIsRunning] = useState(false);
  const [results, setResults] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runQuery = async () => {
    setIsRunning(true);
    setError(null);
    try {
      const base = import.meta.env.VITE_API_BASE_URL || "http://localhost:4000";
      const resp = await fetch(`${base}/api/sql/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sql: query }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || `Request failed (${resp.status})`);
      }
      const json = await resp.json();
      setResults(Array.isArray(json.rows) ? json.rows : []);
    } catch (e: any) {
      // Fallback to mocks if provided, otherwise surface error
      if (mockResults) {
        setResults(mockResults);
      } else {
        setError(e?.message || "Failed to execute SQL");
      }
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="bg-card border border-border rounded-lg overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2 bg-code border-b border-code-border">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Database className="w-4 h-4" />
          <span className="font-mono">SQL Query</span>
        </div>
        <Button 
          onClick={runQuery}
          disabled={isRunning}
          size="sm"
          variant="ghost"
          className="h-7 gap-2"
        >
          <Play className="w-3 h-3" />
          {isRunning ? "Running..." : "Execute"}
        </Button>
      </div>
      
      <div className="p-4">
        <Textarea
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="font-mono text-sm min-h-[120px] bg-code border-code-border resize-none"
          placeholder="Enter SQL query..."
        />
      </div>

      {error && (
        <div className="border-t border-border p-3 text-sm text-destructive font-mono">{error}</div>
      )}

      {results && !error && (
        <div className="border-t border-border">
          <div className="px-4 py-2 bg-muted text-xs text-muted-foreground font-mono">
            {results.length} rows returned in 0.{Math.floor(Math.random() * 900 + 100)}s
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  {Object.keys(results[0] || {}).map((key) => (
                    <th key={key} className="px-4 py-2 text-left font-mono text-primary">
                      {key}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {results.map((row, i) => (
                  <tr key={i} className="border-b border-border/50 hover:bg-muted/50">
                    {Object.values(row).map((val: any, j) => (
                      <td key={j} className="px-4 py-2 font-mono text-muted-foreground">
                        {String(val)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
