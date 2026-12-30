"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AudioLines, LogOut } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useStorage } from "@/components/storage/StorageProvider";
import type { AuthUserProfile } from "@/lib/auth";
import { cn } from "@/lib/utils";

function isLessonsRoute(pathname: string): boolean {
  if (pathname === "/") return true;
  return (
    pathname.startsWith("/books") ||
    pathname.startsWith("/answer-dictation") ||
    pathname.startsWith("/practice") ||
    pathname.startsWith("/spelling") ||
    pathname.startsWith("/numbers") ||
    pathname.startsWith("/answer-only")
  );
}

function getUserDisplayName(user: AuthUserProfile): string {
  const name = user.name?.trim();
  if (name) return name;
  const email = user.email?.trim();
  if (email) return email.split("@")[0] || email;
  return "Account";
}

function getUserInitial(user: AuthUserProfile): string {
  return getUserDisplayName(user).charAt(0).toUpperCase() || "A";
}

function UserAccountMenu({
  user,
  onSignOut,
}: {
  user: AuthUserProfile;
  onSignOut: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const displayName = getUserDisplayName(user);

  const handleLogOut = async () => {
    setSigningOut(true);
    try {
      await onSignOut();
      setOpen(false);
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-2 py-1 text-sm font-medium text-foreground transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {user.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={user.image}
            alt=""
            referrerPolicy="no-referrer"
            className="size-6 rounded-full object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-semibold text-primary"
          >
            {getUserInitial(user)}
          </span>
        )}
        <span className="max-w-[120px] truncate">{displayName}</span>
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute top-full right-0 z-50 mt-2 w-[220px] rounded-xl border border-border bg-card p-1.5 shadow-lg"
        >
          <div className="border-b border-border px-2.5 py-2">
            <p className="truncate text-sm font-medium text-foreground">
              {displayName}
            </p>
            {user.email ? (
              <p className="truncate text-[13px] text-muted-foreground">
                {user.email}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            role="menuitem"
            disabled={signingOut}
            onClick={() => void handleLogOut()}
            className="mt-1 flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-60"
          >
            <LogOut className="size-4 text-muted-foreground" />
            <span>{signingOut ? "Logging out..." : "Log out"}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function TopBar() {
  const pathname = usePathname() ?? "/";
  const { summary, authUser, signOut } = useStorage();

  const unresolvedCount = summary.unresolvedMistakesCount;

  const navItems = [
    {
      href: "/",
      label: "Lessons",
      active: isLessonsRoute(pathname),
      badgeCount: 0,
    },
    {
      href: "/progress",
      label: "Progress",
      active: pathname.startsWith("/progress"),
      badgeCount: 0,
    },
    {
      href: "/mistakes",
      label: "Mistakes",
      active: pathname.startsWith("/mistakes"),
      badgeCount: unresolvedCount,
    },
  ] as const;

  const authControls = authUser ? (
    <UserAccountMenu user={authUser} onSignOut={signOut} />
  ) : (
    /* Guest progress stays in localStorage/IndexedDB and migrates into the account on first sign-in */
    <div className="flex items-center gap-2">
      <Button asChild variant="ghost" size="sm">
        <Link href="/login">Log in</Link>
      </Button>
      <Button asChild size="sm">
        <Link href="/register">Register</Link>
      </Button>
    </div>
  );

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-card/95 backdrop-blur supports-backdrop-filter:bg-card/85">
      {/* Desktop single-row bar */}
      <div className="mx-auto hidden h-16 w-full max-w-[820px] items-center justify-between gap-4 px-4 sm:flex sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="flex items-center gap-2 rounded-lg py-1 pr-1 text-foreground transition-colors duration-120 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-accent text-primary">
              <AudioLines className="size-4" />
            </span>
            <span className="font-heading text-lg font-bold tracking-tight">
              Cadence
            </span>
          </Link>

          <nav aria-label="Primary" className="flex items-center gap-1">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={item.active ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  item.active
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                )}
              >
                <span>{item.label}</span>
                {item.badgeCount > 0 ? (
                  <Badge
                    variant="secondary"
                    className="h-4 min-w-5 bg-warning-bg px-1.5 text-[11px] font-semibold text-warning-ink tabular-nums"
                  >
                    {item.badgeCount}
                  </Badge>
                ) : null}
              </Link>
            ))}
          </nav>
        </div>

        {authControls}
      </div>

      {/* Mobile two-row compact bar */}
      <div className="sm:hidden">
        <div className="mx-auto flex h-14 w-full max-w-[820px] items-center justify-between gap-3 px-4">
          <Link
            href="/"
            className="flex items-center gap-2 rounded-lg py-1 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-accent text-primary">
              <AudioLines className="size-4" />
            </span>
            <span className="font-heading text-base font-bold tracking-tight">
              Cadence
            </span>
          </Link>

          {authControls}
        </div>

        <nav
          aria-label="Mobile primary"
          className="mx-auto flex w-full max-w-[820px] items-center gap-1 border-t border-border/70 px-3 py-1.5"
        >
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={cn(
                "inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-medium transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                item.active
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              )}
            >
              <span>{item.label}</span>
              {item.badgeCount > 0 ? (
                <Badge
                  variant="secondary"
                  className="h-4 min-w-5 bg-warning-bg px-1.5 text-[11px] font-semibold text-warning-ink tabular-nums"
                >
                  {item.badgeCount}
                </Badge>
              ) : null}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
