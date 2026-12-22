"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

export function NavigationProgress() {
  const path = usePathname();
  const query = useSearchParams();
  useEffect(() => {
    if (path && query) window.dispatchEvent(new Event("sr:navigated"));
  }, [path, query]);
  return null;
}
