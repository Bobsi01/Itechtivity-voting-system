import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { MotionProvider } from "@/components/public/motion-provider";
import { PublicMenu } from "@/components/public/public-menu";
import { Wordmark } from "@/components/public/wordmark";
import theme from "@/components/public/public-theme.module.css";
import { publicFontVariables } from "./public-fonts";
import styles from "./validate/validate.module.css";

export const metadata: Metadata = {
  title: "Page not found | Itechtivity 2027",
};

export default function NotFound() {

  return (
    <MotionProvider>
      <main className={`${publicFontVariables} ${theme.theme} ${styles.page}`}>
        <header className={styles.masthead}>
          <div className={styles.topRow}>
            <Link href="/" className={styles.homeLink} aria-label="Itechtivity 2027 home"><Wordmark /></Link>
            {/* No menu entry has an empty address, so every page link is listed. */}
            <PublicMenu currentHref="" />
          </div>
          <div className={styles.intro}>
            <h1>Page not found</h1>
            <p>This address does not match any page. Check it, or start from one of these.</p>
          </div>
        </header>

        <div className="mx-auto w-full max-w-[760px] flex-1 px-5 pt-7 sm:px-10 lg:px-0 lg:pt-10">
          <div className="grid gap-3 sm:flex">
            <Link href="/" className={theme.primaryAction}>Home <ArrowRight size={18} aria-hidden="true" /></Link>
            <Link href="/projects" className={theme.secondaryAction}>Projects</Link>
          </div>
        </div>
      </main>
    </MotionProvider>
  );
}
