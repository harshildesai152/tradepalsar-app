"use client";

import { useEffect, useState } from "react";
import { formatISTTime } from "@/lib/market";

// Live ticking Asia/Kolkata clock, formatted as "10:15:22 AM IST".
// Replaces the ~9 duplicated useState+useEffect clock blocks in the dashboards.
export function useISTClock() {
  const [currentTime, setCurrentTime] = useState("");

  useEffect(() => {
    const tick = () => setCurrentTime(`${formatISTTime(new Date(), true)} IST`);
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  return currentTime;
}
