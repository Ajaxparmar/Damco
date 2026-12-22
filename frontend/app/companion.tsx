import { MessageCircle, Mic, Sparkles } from "lucide-react";
import styles from "./onboarding.module.css";

export function Companion() {
  return (
    <div className={styles.scene} aria-hidden="true">
      <div className={styles.orbit} />
      <div className={styles.wave}>
        {Array.from({ length: 49 }, (_, i) => (
          <i
            key={i}
            style={{
              height:
                5 +
                Math.round(
                  (1 + Math.sin(i * 1.48)) * 21 + 14 * Math.cos(i * 0.58) ** 2,
                ),
              animationDelay: `-${i * 0.13}s`,
            }}
          />
        ))}
      </div>
      <div className={styles.shadow} />
      <div className={styles.orb}>
        <div className={styles.face}>
          <i />
          <i />
          <b />
        </div>
      </div>
      <span className={styles.chatIcon}>
        <MessageCircle fill="currentColor" />
        <b>•••</b>
      </span>
      <span className={styles.micIcon}>
        <Mic />
      </span>
      <Sparkles className={styles.spark} />
      <Sparkles className={styles.sparkSmall} />
    </div>
  );
}
