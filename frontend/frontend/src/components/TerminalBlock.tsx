import { useState } from "react";
import { Terminal, Play } from "lucide-react";
import { Button } from "./ui/button";

interface TerminalBlockProps {
  command: string;
  output?: string;
  autoRun?: boolean;
}

export const TerminalBlock = ({ command, output: initialOutput, autoRun = false }: TerminalBlockProps) => {
  const [isRunning, setIsRunning] = useState(false);
  const [output, setOutput] = useState(initialOutput || "");
  const [hasRun, setHasRun] = useState(autoRun);

  const simulateRun = async () => {
    setIsRunning(true);
    setOutput("");
    
    // Simulate command execution
    await new Promise(resolve => setTimeout(resolve, 800));
    
    const mockOutput = `$ ${command}\n\n${
      initialOutput || 
      `✓ Command executed successfully\n\nProcessing...\nCompleted in 0.${Math.floor(Math.random() * 900 + 100)}s`
    }`;
    
    setOutput(mockOutput);
    setIsRunning(false);
    setHasRun(true);
  };

  return (
    <div className="bg-terminal border border-terminal-border rounded-lg overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2 bg-card border-b border-terminal-border">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Terminal className="w-4 h-4" />
          <span className="font-mono">Terminal</span>
        </div>
        <Button 
          onClick={simulateRun}
          disabled={isRunning}
          size="sm"
          variant="ghost"
          className="h-7 gap-2"
        >
          <Play className="w-3 h-3" />
          {isRunning ? "Running..." : "Run"}
        </Button>
      </div>
      
      <div className="p-4 font-mono text-sm">
        <div className="flex items-start gap-2 mb-2">
          <span className="text-terminal-prompt">$</span>
          <code className="text-foreground">{command}</code>
        </div>
        
        {(hasRun || output) && (
          <pre className="mt-4 text-muted-foreground whitespace-pre-wrap">
            {isRunning ? (
              <span className="animate-pulse">Executing...</span>
            ) : (
              output
            )}
          </pre>
        )}
      </div>
    </div>
  );
};
