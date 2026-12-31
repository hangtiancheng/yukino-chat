import { Outlet } from "react-router-dom";

import { CallDialog } from "@/components/call-dialog";
import { CommandPalette } from "@/components/command-palette";
import { NavBar } from "@/components/nav-bar";
import { Card } from "@/components/ui/card";

export function AppShell() {
  return (
    <div className="app-viewport overflow-hidden bg-background safe-pt safe-px">
      <Card className="size-full min-h-0 flex-col gap-0 overflow-hidden rounded-none border-none p-0 shadow-none md:flex-row">
        <NavBar />
        <Outlet />
      </Card>
      <CommandPalette />
      <CallDialog />
    </div>
  );
}
