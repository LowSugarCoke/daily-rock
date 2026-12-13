import Link from "next/link";
import styles from "./not-found.module.css";
import { HandwrittenText } from "@/components/Diary";

// Rendered by Next inside the root layout, so the header and the paper
// background come from the app shell and globals.css. A static export writes
// this to out/404.html, which the Worker serves for unknown paths.
export default function NotFound() {
  return (
    <div className={styles.page}>
      <main className={styles.main}>
        <p className={styles.eyebrow}>404</p>
        <div className={styles.note}>
          <HandwrittenText>This page isn&apos;t in the diary.</HandwrittenText>
        </div>
        <Link href="/" className={styles.back}>
          &larr; Back to Today
        </Link>
      </main>
    </div>
  );
}
