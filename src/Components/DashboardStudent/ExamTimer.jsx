import { useEffect, useState } from "react";
import { secondsLeft } from "../../utils/examAttempt";

export default function ExamTimer({ deadline, onTimeUp }) {
  const [remainingSeconds, setRemainingSeconds] = useState(() => secondsLeft(deadline, performance.now()));

  useEffect(() => {
    let timer;
    let finished = false;
    const updateTimer = () => {
      if (finished) return;
      clearTimeout(timer);
      const now = performance.now();
      const left = secondsLeft(deadline, now);
      setRemainingSeconds(left);
      if (!left) {
        finished = true;
        onTimeUp();
      } else {
        timer = setTimeout(updateTimer, Math.min(1000, deadline - now));
      }
    };

    updateTimer();
    document.addEventListener("visibilitychange", updateTimer);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", updateTimer);
    };
  }, [deadline, onTimeUp]);

  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;

  const formattedTime = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;

  const isCritical = remainingSeconds <= 120;
  const isWarning = remainingSeconds > 60 && remainingSeconds <= 300;

  return (
    <div
      className={`
    flex
    flex-col
    items-center
    justify-center
    w-29
    h-29
    rounded-full
    xs:mx-0
    mx-auto
    xs:mt-0
    mt-2
    border-2
    backdrop-blur-md
    transition-all
    duration-300
    shadow-lg
    ${
      isCritical
        ? "border-red-500/50 bg-red-500/10 text-red-400 shadow-red-500/20"
        : isWarning
          ? "border-gold/50 bg-gold/10 text-gold shadow-gold/20"
          : "border-white/20 bg-white/[0.04] text-white"
    }
  `}
      aria-label={`الوقت المتبقي ${formattedTime}`}
    >
      <span className="text-xs font-bold text-white/60 mb-1">
        الوقت المتبقي
      </span>

      <span className="text-[23px] font-black tabular-nums tracking-wider">
        {formattedTime}
      </span>
    </div>
  );
}
