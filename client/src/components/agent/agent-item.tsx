import {
  AlertTriangle,
  Brain,
  Check,
  ChevronRight,
  CircleCheck,
  FileText,
  Info,
  Loader2,
  Search,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { lazy, Suspense } from "react";

import { AgentPermissionCard } from "@/components/agent/agent-permission-card";
import { AgentQuestionCard } from "@/components/agent/agent-question-card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import type {
  AgentItem,
  AgentNoticeItem,
  AgentStreamItem,
  AgentThinkingItem,
  AgentToolItem,
  ToolArgs,
} from "@/service/agent-schemas";

const MessageContent = lazy(() =>
  import("@/components/message-content").then((module) => ({
    default: module.MessageContent,
  })),
);

const OUTPUT_LIMIT = 5000;

function argsPreview(args: ToolArgs): string {
  if (!args) return "";
  for (const key of ["command", "file_path", "pattern", "path", "url"]) {
    const value = args[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return "";
}

function ToolIcon({ name, className }: { name: string; className?: string }) {
  if (name === "Bash") return <Terminal className={className} />;
  if (name === "Grep" || name === "Glob" || name === "WebSearch") {
    return <Search className={className} />;
  }
  if (
    name.startsWith("Read") ||
    name.startsWith("Write") ||
    name.startsWith("Edit")
  ) {
    return <FileText className={className} />;
  }
  return <Wrench className={className} />;
}

function StreamBlock({ item }: { item: AgentStreamItem }) {
  return (
    <div className="max-w-full min-w-0 rounded-2xl rounded-bl-md border border-border bg-card px-3.5 py-2.5 text-sm leading-relaxed wrap-anywhere text-foreground shadow-sm sm:max-w-[85%]">
      <Suspense
        fallback={<p className="whitespace-pre-wrap">{item.content}</p>}
      >
        <MessageContent content={item.content} />
      </Suspense>
      {item.streaming && (
        <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-primary align-text-bottom" />
      )}
    </div>
  );
}

function ThinkingBlock({ item }: { item: AgentThinkingItem }) {
  return (
    <Collapsible>
      <CollapsibleTrigger
        className={cn(
          "group flex min-h-11 w-full items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground md:min-h-8",
          "cursor-pointer",
        )}
      >
        <ChevronRight className="size-3 transition-transform group-data-panel-open:rotate-90" />
        <Brain className="size-3.5" />
        <span className={cn(!item.done && "animate-pulse")}>
          {item.done ? "Thought" : "Thinking…"}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="mt-1.5 ml-2 border-l border-border pl-3 text-xs wrap-anywhere whitespace-pre-wrap text-muted-foreground italic">
          {item.content}
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
}

function ToolBlock({ item }: { item: AgentToolItem }) {
  const preview = argsPreview(item.args);
  const output =
    item.output.length > OUTPUT_LIMIT
      ? `${item.output.slice(0, OUTPUT_LIMIT)}\n… (truncated)`
      : item.output;

  return (
    <Collapsible className="max-w-full min-w-0 rounded-lg border border-border bg-card/60 sm:max-w-[85%]">
      <CollapsibleTrigger className="group flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left md:min-h-8">
        <ChevronRight className="size-3 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90" />
        <ToolIcon
          name={item.toolName}
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <span className="shrink-0 font-mono text-xs font-medium text-foreground">
          {item.toolName}
        </span>
        {preview && (
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
            {preview}
          </span>
        )}
        <span className="ml-auto shrink-0">
          {item.status === "running" && (
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
          )}
          {item.status === "ok" && (
            <span className="flex items-center gap-1 text-xs text-emerald-600 tabular-nums dark:text-emerald-400">
              <Check className="size-3.5" />
              {item.elapsed.toFixed(1)}s
            </span>
          )}
          {item.status === "error" && (
            <X className="size-3.5 text-destructive" />
          )}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-2 border-t border-border px-2.5 py-2">
          {item.args && (
            <pre className="max-h-40 overflow-auto font-mono text-[11px] whitespace-pre-wrap text-muted-foreground">
              {JSON.stringify(item.args, null, 2)}
            </pre>
          )}
          {output && (
            <pre
              className={cn(
                "max-h-60 overflow-auto font-mono text-[11px] whitespace-pre-wrap",
                item.status === "error"
                  ? "text-destructive"
                  : "text-foreground/80",
              )}
            >
              {output}
            </pre>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function NoticeBlock({ item }: { item: AgentNoticeItem }) {
  const Icon =
    item.tone === "error"
      ? AlertTriangle
      : item.tone === "done"
        ? CircleCheck
        : Info;
  return (
    <div
      className={cn(
        "flex items-start gap-1.5 text-xs",
        item.tone === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      <Icon className="mt-0.5 size-3.5 shrink-0" />
      {item.markdown ? (
        <div className="min-w-0 flex-1 text-xs text-muted-foreground">
          <Suspense
            fallback={
              <span className="whitespace-pre-wrap">{item.content}</span>
            }
          >
            <MessageContent content={item.content} />
          </Suspense>
        </div>
      ) : (
        <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">
          {item.content}
        </span>
      )}
    </div>
  );
}

export function AgentItemView({ item }: { item: AgentItem }) {
  switch (item.kind) {
    case "stream":
      return <StreamBlock item={item} />;
    case "thinking":
      return <ThinkingBlock item={item} />;
    case "tool":
      return <ToolBlock item={item} />;
    case "notice":
      return <NoticeBlock item={item} />;
    case "permission":
      return <AgentPermissionCard item={item} />;
    case "question":
      return <AgentQuestionCard item={item} />;
  }
}

export function AgentItemList({ items }: { items: AgentItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-4 flex min-w-0 flex-col gap-2 sm:pl-11">
      {items.map((item) => (
        <AgentItemView key={item.id} item={item} />
      ))}
    </div>
  );
}
