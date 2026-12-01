"use client";
import { useRef, useState } from "react";

export const AGENT_PROMPT =
  "Follow https://simplerepos.melbourneandrew.com/skill.md to connect to Simple Repos.";
export function AgentPrompt() {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  async function copy() {
    setPending(true);
    setMessage("");
    try {
      await navigator.clipboard.writeText(AGENT_PROMPT);
      setMessage("Agent prompt copied.");
    } catch {
      setMessage("Copy unavailable. Select the prompt below and copy it manually.");
      text.current?.focus();
      text.current?.select();
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="agent-prompt">
      <button className="live-button" type="button" onClick={copy} disabled={pending}>
        {pending ? "Copying…" : "Copy agent prompt"}
      </button>
      <label htmlFor="agent-prompt-text">Agent prompt</label>
      <textarea
        ref={text}
        id="agent-prompt-text"
        readOnly
        value={AGENT_PROMPT}
        rows={3}
        autoComplete="off"
        spellCheck={false}
      />
      <p className="field-note">
        You can also select and copy this text manually. It contains no credentials or account
        information.
      </p>
      <p role="status" aria-live="polite" className="copy-feedback">
        {message}
      </p>
    </div>
  );
}
