import { useMutation } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Paperclip, Send, Smile, Square } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useDropzone } from "react-dropzone";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { useIsTouch } from "@/lib/use-is-mobile";
import { cn } from "@/lib/utils";
import type { SlashCommand } from "@/service/agent-schemas";
import { MessageType } from "@/service/schemas";
import { uploadInChunks, type UploadProgress } from "@/service/upload";
import { getFileSize } from "@/utils/format";

const extensions = [
  StarterKit.configure({
    blockquote: false,
    bold: false,
    bulletList: false,
    code: false,
    codeBlock: false,
    heading: false,
    horizontalRule: false,
    italic: false,
    link: false,
    listItem: false,
    listKeymap: false,
    orderedList: false,
    strike: false,
    trailingNode: false,
    underline: false,
  }),
];

const EMOJIS = [
  "😀",
  "😂",
  "🥹",
  "😍",
  "🤔",
  "😴",
  "🥳",
  "😭",
  "👍",
  "👏",
  "🙏",
  "💪",
  "🤝",
  "👀",
  "🔥",
  "✨",
  "❤️",
  "💔",
  "🎉",
  "🎁",
  "☕",
  "🍺",
  "🌙",
  "⭐",
  "✅",
  "❌",
  "⚡",
  "🚀",
  "🐛",
  "📌",
  "💡",
  "🧠",
];

export interface ComposerPayload {
  type: number;
  content: string;
  url: string;
  file_name: string;
  file_size: string;
  file_type: string;
}

interface MessageComposerProps {
  disabled?: boolean;
  onSend: (payload: ComposerPayload) => void;
  commands?: SlashCommand[];
  streaming?: boolean;
  onStop?: () => void;
  allowAttachments?: boolean;
  placeholder?: string;
}

function messageTypeFor(mime: string): number {
  if (mime.startsWith("image/")) return MessageType.Image;
  if (mime.startsWith("video/")) return MessageType.Video;
  return MessageType.File;
}

export function MessageComposer({
  disabled,
  onSend,
  commands = [],
  streaming = false,
  onStop,
  allowAttachments = true,
  placeholder = "Type a message — markdown supported",
}: MessageComposerProps) {
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const isTouch = useIsTouch();
  const sendOnEnterRef = useRef(!isTouch);
  const sendRef = useRef<() => void>(() => {});
  const menuKeyRef = useRef<(event: KeyboardEvent) => boolean>(() => false);

  const activeUpload = useRef<AbortController | null>(null);
  useEffect(() => () => activeUpload.current?.abort(), []);
  const upload = useMutation({
    mutationFn: (source: File) => {
      const controller = new AbortController();
      activeUpload.current = controller;
      return uploadInChunks(source, setProgress, controller.signal);
    },
    onSuccess: (result, source) => {
      if (activeUpload.current?.signal.aborted) return;
      onSend({
        type: messageTypeFor(source.type),
        content: "",
        url: result.url,
        file_name: result.file_name || source.name,
        file_size: getFileSize(Number(result.file_size) || source.size),
        file_type: source.type.slice(0, 64),
      });
    },
    onSettled: () => setProgress(null),
  });

  const editor = useEditor({
    extensions,
    editorProps: {
      attributes: {
        class:
          "min-h-12 max-h-[min(10rem,calc(var(--app-height,100dvh)*0.25))] overflow-y-auto overscroll-contain px-3 py-3 text-base leading-relaxed wrap-anywhere outline-none md:min-h-16 md:text-sm",
        role: "textbox",
        "aria-label": "Message",
        "aria-multiline": "true",
      },
      handleKeyDown: (_view, event) => {
        if (event.isComposing || event.keyCode === 229) return false;
        if (menuKeyRef.current(event)) return true;
        if (sendOnEnterRef.current && event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          sendRef.current();
          return true;
        }
        return false;
      },
    },
  });

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  const isEmpty = useEditorState({
    editor,
    selector: ({ editor: instance }) => instance?.isEmpty ?? true,
  });

  const text = useEditorState({
    editor,
    selector: ({ editor: instance }) => instance?.getText() ?? "",
  });

  const [dismissedQuery, setDismissedQuery] = useState<string | null>(null);
  const [pick, setPick] = useState<{ query: string | null; index: number }>({
    query: null,
    index: 0,
  });

  const query = /^\/\S*$/.test(text) ? text.slice(1) : null;
  const matches =
    query === null
      ? []
      : commands.filter((command) => command.name.toLowerCase().startsWith(query.toLowerCase()));
  const menuOpen = matches.length > 0 && dismissedQuery !== query;
  const active = pick.query === query ? Math.min(pick.index, matches.length - 1) : 0;

  const applyCommand = (name: string) => {
    editor?.chain().focus().clearContent().insertContent(`/${name} `).run();
  };

  const menuRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line react-hooks/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: matches.length,
    getScrollElement: () => menuRef.current,
    estimateSize: () => 56,
    overscan: 8,
  });

  const keyboardScrollRef = useRef<number | null>(null);

  useEffect(() => {
    const target = keyboardScrollRef.current;
    if (target === null) return;
    keyboardScrollRef.current = null;
    const row = menuRef.current?.querySelector(`[data-index="${target}"]`);
    if (row) {
      row.scrollIntoView({ block: "nearest" });
    } else {
      rowVirtualizer.scrollToIndex(target);
    }
  });

  useEffect(() => {
    if (query !== null && matches.length > 0) rowVirtualizer.scrollToIndex(0);
  }, [query, matches.length, rowVirtualizer]);

  const sendText = () => {
    if (!editor || disabled) return;
    const value = editor.getText({ blockSeparator: "\n\n" }).trim();
    if (!value) return;
    onSend({
      type: MessageType.Text,
      content: value,
      url: "",
      file_name: "",
      file_size: "",
      file_type: "",
    });
    editor.commands.clearContent(true);
  };

  useEffect(() => {
    sendOnEnterRef.current = !isTouch;
    sendRef.current = sendText;
    menuKeyRef.current = (event) => {
      if (!menuOpen) return false;
      switch (event.key) {
        case "ArrowDown": {
          event.preventDefault();
          const next = (active + 1) % matches.length;
          keyboardScrollRef.current = next;
          setPick({ query, index: next });
          return true;
        }
        case "ArrowUp": {
          event.preventDefault();
          const next = (active - 1 + matches.length) % matches.length;
          keyboardScrollRef.current = next;
          setPick({ query, index: next });
          return true;
        }
        case "Tab":
        case "Enter":
          event.preventDefault();
          if (matches[active]) applyCommand(matches[active].name);
          return true;
        case "Escape":
          event.preventDefault();
          setDismissedQuery(query);
          return true;
        default:
          return false;
      }
    };
  });

  const { getRootProps, getInputProps, open, isDragActive } = useDropzone({
    noClick: true,
    noKeyboard: true,
    multiple: false,
    disabled: !allowAttachments || disabled || upload.isPending,
    onDrop: (accepted) => {
      const [source] = accepted;
      if (source) upload.mutate(source);
    },
  });

  const dropProps = allowAttachments ? getRootProps() : {};

  const insertEmoji = (emoji: string) => editor?.chain().focus().insertContent(emoji).run();

  return (
    <div
      {...dropProps}
      className={cn(
        "relative flex min-w-0 shrink-0 flex-col border-t border-border bg-card px-2 pt-2 sm:px-4 sm:pt-3",
        isDragActive && "ring-2 ring-primary/50 ring-inset",
      )}
    >
      {allowAttachments && <input {...getInputProps()} />}

      <AnimatePresence>
        {isDragActive && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-primary/5 text-sm font-medium text-primary-ink"
          >
            Drop a file to send
          </motion.div>
        )}
      </AnimatePresence>

      {menuOpen && (
        <div
          ref={menuRef}
          role="listbox"
          aria-label="Slash commands"
          className="absolute bottom-full left-2 z-20 mb-1 max-h-[min(15rem,calc(var(--app-height,100dvh)*0.4))] w-80 max-w-[calc(100%-1rem)] overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-1 shadow-lg"
        >
          <div className="relative w-full" style={{ height: rowVirtualizer.getTotalSize() }}>
            {rowVirtualizer.getVirtualItems().map((row) => {
              const command = matches[row.index];
              if (!command) return null;
              return (
                <button
                  key={command.name}
                  ref={rowVirtualizer.measureElement}
                  data-index={row.index}
                  type="button"
                  role="option"
                  aria-selected={row.index === active}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    applyCommand(command.name);
                  }}
                  onMouseEnter={() => setPick({ query, index: row.index })}
                  className={cn(
                    "absolute top-0 left-0 flex min-h-11 w-full cursor-pointer flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left",
                    row.index === active && "bg-accent",
                  )}
                  style={{ transform: `translateY(${row.start}px)` }}
                >
                  <span className="font-mono text-xs font-medium">/{command.name}</span>
                  {command.description && (
                    <span className="line-clamp-2 text-xs text-muted-foreground">
                      {command.description}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="relative rounded-xl border border-transparent bg-muted/40 transition-colors focus-within:border-ring/50">
        <EditorContent editor={editor} />
        {isEmpty && (
          <span className="pointer-events-none absolute top-3 right-3 left-3 line-clamp-1 text-base text-muted-foreground/70 md:text-sm">
            {placeholder}
          </span>
        )}
      </div>

      {progress && (
        <div className="flex items-center gap-2 px-3 pb-1">
          <Progress value={(progress.completed / progress.total) * 100} className="flex-1" />
          <span className="text-[10px] text-muted-foreground tabular-nums">
            {progress.phase === "hashing" ? "Hashing" : "Uploading"} {progress.completed}/
            {progress.total}
          </span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-11 text-muted-foreground md:size-8"
                  aria-label="Insert emoji"
                  disabled={disabled}
                />
              }
            >
              <Smile className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="max-h-[min(16rem,50dvh)] w-64 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain p-2"
            >
              <div className="grid grid-cols-5 gap-1 sm:grid-cols-8 pointer-coarse:grid-cols-5">
                {EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="flex min-h-9 cursor-pointer items-center justify-center rounded-md text-xl leading-none hover:bg-accent pointer-coarse:min-h-11"
                    onClick={() => insertEmoji(emoji)}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>

          {allowAttachments && (
            <Button
              variant="ghost"
              size="icon"
              className="size-11 text-muted-foreground md:size-8"
              aria-label="Attach a file"
              disabled={disabled || upload.isPending}
              onClick={open}
            >
              <Paperclip className="size-4" />
            </Button>
          )}
        </div>

        <span className="hidden flex-1 text-right text-[11px] text-muted-foreground/70 lg:block pointer-coarse:hidden">
          Enter to send · Shift+Enter for a new line
        </span>

        <div className="flex items-center gap-1.5">
          {streaming && onStop && (
            <Button
              size="sm"
              variant="outline"
              className="h-11 px-3 md:h-8 md:px-2.5"
              onClick={onStop}
            >
              <Square className="size-3.5" />
              Stop
            </Button>
          )}
          <Button
            size="sm"
            className="h-11 rounded-xl px-4 md:h-8 md:rounded-lg md:px-3"
            disabled={disabled || isEmpty}
            onClick={sendText}
          >
            <Send className="size-3.5" />
            Send
          </Button>
        </div>
      </div>
    </div>
  );
}
