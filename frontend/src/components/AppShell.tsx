"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./AppShell.module.css";
import { computeCurrentStreak } from "@/lib/history-stats";
import { HistoryProvider, useHistory } from "@/lib/history-context";

const TABS = [
  { href: "/", label: "Today" },
  { href: "/history", label: "History" },
] as const;

// The history is shared app-wide through HistoryProvider, so the streak in the
// header and every page read one copy (see history-context.tsx).
export default function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <HistoryProvider>
      <Shell>{children}</Shell>
    </HistoryProvider>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { items, loading, error } = useHistory();
  const streak = loading || error ? null : computeCurrentStreak(items);

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.bar}>
          <h1 className={styles.brandWord}>Daily Rock</h1>
          <nav className={styles.tabs} aria-label="Main">
            {TABS.map(({ href, label }) => {
              const isActive =
                href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={isActive ? "page" : undefined}
                  className={`${styles.tab} ${isActive ? styles.tabActive : ""}`}
                >
                  {label}
                </Link>
              );
            })}
          </nav>
          {streak !== null && streak > 0 && (
            <span className={styles.streak}>
              <span>{streak}</span> day streak
            </span>
          )}
        </div>
      </header>
      <div className={styles.body}>{children}</div>
    </div>
  );
}
