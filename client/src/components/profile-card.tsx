import type { ReactNode } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

export function ProfileCard({
  avatar,
  name,
  caption,
  children,
  actions,
}: {
  avatar: string;
  name: string;
  caption: ReactNode;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <article className="m-auto w-full max-w-xl min-w-0 shrink-0 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-8">
      <header className="mb-6 flex min-w-0 items-center gap-4">
        <Avatar className="size-16 shrink-0 rounded-2xl ring-2 ring-primary/20 ring-offset-4 ring-offset-card sm:size-20">
          <AvatarImage src={avatar || undefined} alt="" />
          <AvatarFallback className="text-2xl">
            {name.charAt(0).toUpperCase() || "?"}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">{caption}</p>
          <h1 className="text-xl font-semibold wrap-anywhere">{name}</h1>
        </div>
      </header>
      <dl className="divide-y divide-border text-sm text-foreground">{children}</dl>
      <footer className="mt-6 flex flex-wrap gap-2 max-[375px]:flex-col max-[375px]:[&>button]:w-full">
        {actions}
      </footer>
    </article>
  );
}

export function InfoLine({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3 py-2.5 sm:grid-cols-[6rem_minmax(0,1fr)]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere whitespace-pre-wrap">{value || "—"}</dd>
    </div>
  );
}
