"use client";
import { useEffect, useState } from "react";

/** Clipboard enhancement only; callers retain plain selectable text without JavaScript. */
export function useCopyText(value: string, success: string) {
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [failureCount, setFailureCount] = useState(0);
  const [message, setMessage] = useState("");
  useEffect(() => setReady(true), []);
  async function copy() {
    setPending(true);
    setFailed(false);
    setMessage("");
    try {
      await navigator.clipboard.writeText(value);
      setMessage(success);
    } catch {
      setFailed(true);
      setFailureCount((count) => count + 1);
      setMessage("Copy unavailable. Select the text below and copy it manually.");
    } finally {
      setPending(false);
    }
  }
  return { copy, disabled: !ready || pending, pending, failed, failureCount, message };
}

export function selectPlainText(element: HTMLElement | null) {
  if (!element) return;
  element.focus();
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
