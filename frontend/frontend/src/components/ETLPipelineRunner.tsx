import { useState, useEffect } from "react";
import { Play, CheckCircle, XCircle, Loader2, ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { ScrollArea } from "./ui/scroll-area";

interface PipelineStage {
  id: string;
  name: string;
  status: "pending" | "running" | "completed" | "error";
  duration?: number;
}

interface ETLPipelineRunnerProps {
  onComplete?: (success: boolean) => void;
}

export const ETLPipelineRunner = ({ onComplete }: ETLPipelineRunnerProps) => {
  const [isRunning, setIsRunning] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const [showLogs, setShowLogs] = useState(true);
  const [logs, setLogs] = useState<string[]>([]);
  const [stages, setStages] = useState<PipelineStage[]>([
    { id: "ingest", name: "CSV Ingestion → Staging", status: "pending" },
    { id: "duplicates", name: "Deduplicate (Exact + Overlap)", status: "pending" },
    { id: "merge_caregivers", name: "Merge Caregivers", status: "pending" },
    { id: "merge_visits", name: "Merge Visits", status: "pending" },
    { id: "resolve", name: "Resolve Orphaned Visits", status: "pending" },
    { id: "merge_visits", name: "Re-Merge Visits (apply resolutions)", status: "pending" },
    { id: "derived", name: "Compute Daily Hours", status: "pending" },
    { id: "anomalies", name: "Anomaly Checks", status: "pending" },
    { id: "freshness", name: "Update Freshness", status: "pending" },
  ]);

  const addLog = (message: string) => {
    setLogs((prev) => [...prev, `[${new Date().toLocaleTimeString()}] ${message}`]);
  };

  const runPipeline = async () => {
    setIsRunning(true);
    setIsComplete(false);
    setLogs([]);
    addLog("🚀 Starting ETL pipeline...");

    try {
      const base = import.meta.env.VITE_API_BASE_URL || "http://localhost:4000";

      // Execute each stage in DAG order to mirror `npm run etl:full`
      for (let i = 0; i < stages.length; i++) {
        const stage = stages[i];
        setStages((prev) => prev.map((s, idx) => (idx === i ? { ...s, status: "running" } : s)));
        addLog(`▶️ Running: ${stage.name}`);

        const resp = await fetch(`${base}/api/etl/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: stage.id }),
        });

        const json = await resp.json().catch(() => ({}));
        const serverLogs: string[] = Array.isArray(json.logs) ? json.logs : [];
        if (serverLogs.length) setLogs((prev) => [...prev, ...serverLogs]);

        const success = !!json.success && resp.ok;
        setStages((prev) => prev.map((s, idx) => (idx === i ? { ...s, status: success ? "completed" : "error" } : s)));
        if (!success) {
          addLog(`❌ Stage failed: ${stage.name}`);
          setIsComplete(false);
          onComplete?.(false);
          return;
        }
      }

      addLog("🎉 Pipeline completed successfully!");
      setIsComplete(true);
      onComplete?.(true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'unknown error';
      addLog(`❌ Pipeline failed: ${msg}`);
      setStages((prev) => prev.map((s) => ({ ...s, status: "error" })));
      setIsComplete(false);
      onComplete?.(false);
    } finally {
      setIsRunning(false);
    }
  };

  const getStatusIcon = (status: PipelineStage["status"]) => {
    switch (status) {
      case "running":
        return <Loader2 className="w-4 h-4 animate-spin text-primary" />;
      case "completed":
        return <CheckCircle className="w-4 h-4 text-success" />;
      case "error":
        return <XCircle className="w-4 h-4 text-destructive" />;
      default:
        return <div className="w-4 h-4 rounded-full border-2 border-muted" />;
    }
  };

  return (
    <Card className="p-6 bg-card border-border">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-lg font-semibold">ETL Pipeline</h3>
          <p className="text-sm text-muted-foreground">
            {isComplete ? "Completed" : isRunning ? "Running..." : "Ready to execute"}
          </p>
        </div>
        <Button
          onClick={runPipeline}
          disabled={isRunning}
          className="gap-2"
        >
          <Play className="w-4 h-4" />
          {isRunning ? "Running..." : isComplete ? "Run Again" : "Start Pipeline"}
        </Button>
      </div>

      {/* Pipeline Stages */}
      <div className="space-y-2 mb-4">
        {stages.map((stage, idx) => (
          <div
            key={stage.id}
            className="flex items-center justify-between p-3 rounded-lg bg-muted/30 border border-border/50"
          >
            <div className="flex items-center gap-3">
              {getStatusIcon(stage.status)}
              <span className="font-mono text-sm">{stage.name}</span>
            </div>
            {stage.duration && (
              <span className="text-xs text-muted-foreground font-mono">
                {(stage.duration / 1000).toFixed(2)}s
              </span>
            )}
          </div>
        ))}
      </div>

      {/* Console Logs */}
      {logs.length > 0 && (
        <div className="border-t border-border pt-4">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowLogs(!showLogs)}
            className="mb-2 w-full justify-between"
          >
            <span className="font-mono text-sm">Console Output</span>
            {showLogs ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </Button>
          
          {showLogs && (
            <ScrollArea className="h-[200px] rounded-lg border border-border bg-terminal p-3">
              <div className="font-mono text-xs space-y-1">
                {logs.map((log, idx) => (
                  <div key={idx} className="text-terminal-foreground">
                    {log}
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </div>
      )}
    </Card>
  );
};
