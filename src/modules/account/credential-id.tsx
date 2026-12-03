"use client";
import { Copy } from "lucide-react";
import { useEffect, useRef } from "react";
import { selectPlainText, useCopyText } from "./copy-text";

/** Only the metadata ID crosses this boundary. Never pass a token/issuance response. */
export function CredentialId({ id, shortId }: { id: string; shortId: string }) {
  const copy = useCopyText(id, "Credential ID copied.");
  const fallback = useRef<HTMLElement>(null);
  useEffect(() => {
    if (copy.failed && copy.failureCount > 0) selectPlainText(fallback.current);
  }, [copy.failed, copy.failureCount]);
  return (
    <div className="credential-id">
      <div className="credential-id-row">
        <code aria-hidden="true">{shortId}</code>
        <span id={`credential-${id}`} className="sr-only">
          Credential {id}
        </span>
        <button
          type="button"
          className="credential-copy"
          aria-label={`Copy credential ID ${id}`}
          title="Copy credential ID"
          onClick={copy.copy}
          disabled={copy.disabled}
        >
          <Copy size={16} aria-hidden="true" focusable="false" />
        </button>
      </div>
      <p role="status" aria-live="polite" className="credential-copy-feedback">
        {copy.message}
      </p>
      {copy.failed ? (
        <code ref={fallback} tabIndex={-1} className="credential-full-id">
          {id}
        </code>
      ) : null}
      <noscript>
        <code className="credential-full-id">{id}</code>
      </noscript>
    </div>
  );
}
