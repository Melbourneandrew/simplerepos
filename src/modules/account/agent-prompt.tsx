"use client";
import { useEffect, useRef } from "react";
import { selectPlainText, useCopyText } from "./copy-text";

export const AGENT_PROMPT = "Follow https://simplrepos.com/skill.md to connect to Simple Repos.";
export function AgentPrompt() {
  const copy = useCopyText(AGENT_PROMPT, "Agent prompt copied.");
  const text = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (copy.failed && copy.failureCount > 0) selectPlainText(text.current);
  }, [copy.failed, copy.failureCount]);
  return (
    <section className="account-section agent-prompt" aria-labelledby="agent-setup">
      <div className="account-heading-row">
        <h2 id="agent-setup">Connect an agent</h2>
        <button className="live-button" type="button" onClick={copy.copy} disabled={copy.disabled}>
          {copy.pending ? "Copying…" : "Copy agent prompt"}
        </button>
      </div>
      <p ref={text} tabIndex={-1} className="agent-prompt-text">
        {AGENT_PROMPT}
      </p>
      <noscript>
        <p className="field-note">Select the prompt text and copy it manually.</p>
      </noscript>
      <p role="status" aria-live="polite" className="copy-feedback">
        {copy.message}
      </p>
    </section>
  );
}
