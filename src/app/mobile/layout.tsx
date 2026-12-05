"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import {
  ClipboardList,
  FileText,
  ChartNoAxesColumnIncreasing,
  House,
  UserRound,
  LogOut,
} from "lucide-react";

/**
 * Mobile workspace shell.
 * Place this file at src/app/mobile/layout.tsx (or app/mobile/layout.tsx).
 * Root layout must already provide SessionProvider, as it does for the desktop app.
 * Authentication and route authorization remain in the existing middleware.
 */

type NavItem = {
  href: string;
  label: string;
  icon: typeof House;
  permission?: string;
};

const NAV_ITEMS: NavItem[] = [
  { href: "/mobile", label: "Trang chủ", icon: House },
  { href: "/mobile/tasks", label: "Task", icon: ClipboardList, permission: "MENU_TASKS" },
  { href: "/mobile/requests", label: "Đơn từ", icon: FileText, permission: "MENU_REQUESTS" },
  { href: "/mobile/kpi", label: "KPI", icon: ChartNoAxesColumnIncreasing, permission: "MENU_KPI" },
];

function isActivePath(pathname: string, href: string) {
  if (href === "/mobile") return pathname === "/mobile";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function MobileLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/mobile";
  const { data: session, status } = useSession();
  const currentUser = session?.user as
    | ({ fullName?: string; name?: string; role?: string; permissions?: string[] } & Record<string, unknown>)
    | undefined;

  const grantedPermissions = Array.isArray(currentUser?.permissions)
    ? currentUser.permissions
    : [];

  // Only show authorized links. Middleware remains the authority on access.
  const visibleNav = NAV_ITEMS.filter(
    (item) => !item.permission || grantedPermissions.includes(item.permission),
  );

  const displayName = currentUser?.fullName || currentUser?.name || "Nhân sự";
  const firstName = displayName.trim().split(/\s+/).at(-1) || "Nhân sự";
  const initial = firstName.charAt(0).toLocaleUpperCase("vi");

  const handleLogout = async () => {
    await signOut({ callbackUrl: "/login" });
  };

  return (
    <div className="flex min-h-[100dvh] w-full flex-col bg-slate-50 text-slate-900 antialiased">
      {/* This shell intentionally does not render the desktop sidebar/header. */}
      <header className="sticky top-0 z-40 shrink-0 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between gap-3 px-4">
          <Link href="/mobile" className="inline-flex items-center gap-2 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500" aria-label="Sano WS - Trang chủ">
            <span className="flex size-9 items-center justify-center rounded-xl bg-red-600 text-base font-black text-white shadow-sm">S</span>
            <span className="text-lg font-black tracking-tight text-slate-900">
              Sano <span className="text-red-600">WS</span>
            </span>
          </Link>
          <div className="flex min-w-0 items-center gap-2">
            {status !== "loading" && (
              <div className="min-w-0 text-right">
                <p className="max-w-36 truncate text-xs font-bold text-slate-800" title={displayName}>{firstName}</p>
                <p className="max-w-36 truncate text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {currentUser?.role || "Nhân sự"}
                </p>
              </div>
            )}
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-sm font-extrabold text-slate-600" aria-hidden="true">
              {status === "loading" ? <UserRound size={17} /> : initial}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              disabled={status !== "authenticated"}
              aria-label="Đăng xuất khỏi Sano WS"
              title="Đăng xuất"
              className="flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-red-100 bg-red-50 px-2.5 text-xs font-bold text-red-600 transition-colors hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <LogOut size={16} aria-hidden="true" />
              <span className="hidden min-[390px]:inline">Thoát</span>
            </button>
          </div>
        </div>
      </header>

      <main
        id="mobile-main-content"
        className="mx-auto w-full max-w-3xl min-w-0 flex-1 px-3 pb-6 pt-4 sm:px-5"
        style={{ paddingBottom: "calc(6.5rem + env(safe-area-inset-bottom, 0px))" }}
      >
        {children}
      </main>

      <nav
        aria-label="Điều hướng Sano WS Mobile"
        className="fixed inset-x-0 bottom-0 z-50 border-t border-slate-200 bg-white/95 shadow-[0_-6px_22px_rgba(15,23,42,0.06)] backdrop-blur-xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="mx-auto grid h-[68px] w-full max-w-3xl grid-flow-col auto-cols-fr items-stretch px-1">
          {visibleNav.map((item) => {
            const active = isActivePath(pathname, item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500 ${
                  active ? "text-red-600" : "text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                }`}
              >
                <Icon size={20} strokeWidth={active ? 2.4 : 1.8} aria-hidden="true" />
                <span className={`truncate text-[11px] ${active ? "font-extrabold" : "font-semibold"}`}>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
