import Link from "next/link";
import { ArrowLeft, LogOut } from "lucide-react";
import { Wordmark } from "@/components/public/wordmark";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { PortalNotice } from "./portal-notice";
import styles from "./staff-shell.module.css";

export interface StaffMastheadTab {
  href: string;
  label: string;
  isCurrent: boolean;
}

interface StaffMastheadProps {
  title: string;
  /** View tabs drawn as stubs along the bottom edge of the band. */
  tabs?: StaffMastheadTab[];
  showNotifications?: boolean;
  showLogout?: boolean;
  /** Width classes matching the page content column, so edges line up. */
  widthClassName?: string;
}

/** Field-green header shared by the staff and booth portals. */
export function StaffMasthead({
  title,
  tabs = [],
  showNotifications = true,
  showLogout = true,
  widthClassName = "max-w-6xl",
}: StaffMastheadProps) {

  const hasTabs = tabs.length > 0;

  return (
    <header className={`${styles.masthead} ${hasTabs ? "" : styles.noTabs}`}>
      <div className={`${styles.inner} mx-auto w-full ${widthClassName}`}>
        <div className={styles.topRow}>
          <div className={styles.identity}>
            <Link href="/" className={styles.fieldButton} aria-label="Back to event home">
              <ArrowLeft aria-hidden="true" />
            </Link>
            <div className={styles.titles}>
              <Wordmark className={styles.wordmark} />
              <h1 className={styles.title}>{title}</h1>
            </div>
          </div>

          <div className={styles.actions}>
            {showNotifications && <NotificationBell tone="field" />}
            {showLogout && (
              <form action="/api/auth/logout" method="POST">
                <button type="submit" className={styles.fieldButton} aria-label="Log out">
                  <LogOut aria-hidden="true" />
                  <span className={styles.fieldButtonLabel}>Log out</span>
                </button>
              </form>
            )}
          </div>
        </div>

        <PortalNotice />

        {hasTabs && (
          <nav aria-label={`${title} views`} className={styles.tabs}>
            {tabs.map((tab) => (
              <Link
                key={tab.href}
                href={tab.href}
                replace
                scroll={false}
                aria-current={tab.isCurrent ? "page" : undefined}
              >
                {tab.label}
              </Link>
            ))}
          </nav>
        )}
      </div>
    </header>
  );
}
