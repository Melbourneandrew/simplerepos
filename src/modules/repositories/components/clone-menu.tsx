"use client";
import { ChevronDown, Code2, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** Only the canonical public remote and visibility cross this boundary, never credentials. */
export function Clone({
  remote,
  visibility,
}: {
  remote: string;
  visibility: "public" | "private";
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    setReady(true);
    function dismiss(event: PointerEvent | KeyboardEvent) {
      const element = details.current;
      if (!element?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        const restoreFocus = element.contains(document.activeElement);
        element.open = false;
        if (restoreFocus) {
          event.preventDefault();
          element.querySelector("summary")?.focus();
        }
      } else if (event.target instanceof Node && !element.contains(event.target)) {
        const restoreFocus = element.contains(document.activeElement);
        element.open = false;
        if (restoreFocus) element.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("keydown", dismiss);
    document.addEventListener("pointerdown", dismiss);
    return () => {
      document.removeEventListener("keydown", dismiss);
      document.removeEventListener("pointerdown", dismiss);
    };
  }, []);
  async function copy() {
    if (pending) return;
    setPending(true);
    setMessage("");
    try {
      await navigator.clipboard.writeText(remote);
      setMessage("Clone URL copied.");
    } catch {
      setMessage("Copy unavailable. Select the URL and copy it manually.");
      input.current?.focus();
      input.current?.select();
    } finally {
      setPending(false);
    }
  }
  return (
    <details ref={details} className="clone-picker">
      <summary>
        <Code2 size={15} aria-hidden="true" /> Clone <ChevronDown size={13} aria-hidden="true" />
      </summary>
      <div className="popover clone-popover">
        <h3>Clone with HTTPS</h3>
        <div className="clone-url-row">
          <input
            ref={input}
            aria-label="HTTPS clone URL"
            type="text"
            readOnly
            value={remote}
            spellCheck={false}
          />
          <button
            type="button"
            className="clone-copy"
            aria-label="Copy HTTPS clone URL"
            title="Copy HTTPS clone URL"
            disabled={!ready}
            aria-disabled={!ready || pending}
            onClick={copy}
          >
            <Copy size={16} aria-hidden="true" focusable="false" />
          </button>
        </div>
        <p className="clone-feedback" role="status" aria-live="polite">
          {message}
        </p>
        <p className="muted">
          {visibility === "public"
            ? "Public cloning needs no login. Pushing requires an owner Git credential."
            : "Private cloning and pushing require an owner Git credential."}
        </p>
        <a className="clone-guide" href="/about#git-https">
          Git HTTPS guide
        </a>
      </div>
    </details>
  );
}
