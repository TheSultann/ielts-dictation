"use client";

import type { ReactNode } from "react";
import { TopBar } from "@/components/navigation/TopBar";
import { cn } from "@/lib/utils";

export function AppShell({
  children,
  wide = false,
}: {
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <TopBar />
      <main
        className={cn(
          "mx-auto w-full px-4 py-6 pb-24 sm:px-6 sm:py-10 md:pb-12",
          wide ? "max-w-[1280px]" : "max-w-[820px]"
        )}
      >
        {children}
      </main>
    </div>
  );
}
