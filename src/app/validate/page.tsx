import type { Metadata } from "next";
import Link from "next/link";
import { CardValidator } from "@/components/public/card-validator";
import { PublicMenu } from "@/components/public/public-menu";
import { Wordmark } from "@/components/public/wordmark";
import theme from "@/components/public/public-theme.module.css";
import { publicFontVariables } from "../public-fonts";
import styles from "./validate.module.css";
import { MotionProvider } from "@/components/public/motion-provider";

export const metadata: Metadata = {
  title: "Check your card | Itechtivity 2027",
  description: "Check whether an Itechtivity 2027 bingo card is activated and which of its award stubs are still unused.",
};

export default function ValidatePage() {

  return (
    <MotionProvider>
      <main className={`${publicFontVariables} ${theme.theme} ${styles.page}`}>
        <header className={styles.masthead}>
          <div className={styles.topRow}>
            <Link href="/" className={styles.homeLink} aria-label="Itechtivity 2027 home"><Wordmark /></Link>
            <PublicMenu currentHref="/validate" />
          </div>
          <div className={styles.intro}>
            <h1>Check your card</h1>
            <p>Scan the QR on your bingo card or a stub, or type its serial. You will see which award stubs can still vote.</p>
          </div>
        </header>
  
        <div className={styles.body}>
          <CardValidator />
        </div>
  
        <footer className={styles.footer}>
          <p>University of Caloocan City<span>Computer Studies Department</span></p>
          <nav aria-label="Footer">
            <Link href="/">Event home</Link>
            <Link href="/projects?view=rules">How to vote</Link>
          </nav>
        </footer>
      </main>
    </MotionProvider>
  );
}
