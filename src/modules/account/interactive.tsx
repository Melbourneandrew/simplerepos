"use client";
import { useActionState, useState } from "react";
import { createRepository, issueCredential } from "./actions";
import type { FormState } from "./forms";
export function CanonicalName({
  name,
  maxLength,
  minLength = 1,
  initial = "",
}: {
  name: string;
  maxLength: number;
  minLength?: number;
  initial?: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <input
        className="live-input"
        id={name}
        name={name}
        value={value}
        onChange={(e) => setValue(e.target.value.toLowerCase())}
        required
        minLength={minLength}
        maxLength={maxLength}
        autoComplete={name === "username" ? "username" : "off"}
        spellCheck={false}
      />
      <p className="field-note">
        Address name: <output htmlFor={name}>{value.trim().toLowerCase() || "…"}</output>
      </p>
    </>
  );
}
export function IssueForm({ requestKey }: { requestKey: string }) {
  const [state, action, pending] = useActionState(issueCredential, {} as FormState);
  return (
    <form action={action} className="credential-issue">
      <input type="hidden" name="requestKey" value={requestKey} />
      {state.error ? <p role="alert">{state.error}</p> : null}
      {state.message ? <p role="status">{state.message}</p> : null}
      {state.secret ? (
        <div className="notice">
          <label htmlFor="one-time-secret">One-time Git credential</label>
          <textarea
            id="one-time-secret"
            readOnly
            value={state.secret}
            rows={3}
            autoComplete="off"
          />
          <p>
            Use your username and this value as the HTTPS password. Keep it in a credential manager,
            never in a remote URL or command history.
          </p>
          <a href="/account">Done — hide credential</a>
        </div>
      ) : null}
      <div className="account-actions">
        <button className="live-button" type="submit" disabled={pending || !!state.message}>
          {pending ? "Issuing…" : "Issue Git credential"}
        </button>
        <a className="live-button" href="/account">
          Refresh credential list
        </a>
      </div>
    </form>
  );
}
export function CreateForm({
  owner,
  requestKey,
  initial,
}: {
  owner: string;
  requestKey: string;
  initial?: NonNullable<FormState["resume"]>;
}) {
  const [state, action, pending] = useActionState(createRepository, {} as FormState);
  return (
    <>
      <form action={action}>
        <input type="hidden" name="requestKey" value={requestKey} />
        {state.error ? (
          <p role="alert" className="form-error">
            {state.error}
          </p>
        ) : null}
        {state.message ? <p role="status">{state.message}</p> : null}
        <div className="field">
          <label htmlFor="name">Repository name</label>
          <p>{owner} /</p>
          <CanonicalName name="name" maxLength={100} initial={initial?.name} />
          <p className="field-note">
            Letters, digits, dots, underscores and hyphens. No .git suffix.
          </p>
        </div>
        <div className="field">
          <label htmlFor="description">Description (optional)</label>
          <input
            className="live-input"
            id="description"
            name="description"
            maxLength={180}
            defaultValue={initial?.description ?? ""}
          />
        </div>
        <fieldset className="visibility-options">
          <legend>Visibility</legend>
          <label>
            <input
              type="radio"
              name="visibility"
              value="private"
              defaultChecked={!initial || initial.visibility === "private"}
            />
            Private — only you can read or push
          </label>
          <label>
            <input
              type="radio"
              name="visibility"
              value="public"
              defaultChecked={initial?.visibility === "public"}
            />
            Public — anyone can read; only you can push
          </label>
        </fieldset>
        <button className="live-button" type="submit" disabled={pending || !!state.resume}>
          {pending ? "Creating…" : initial ? "Resume creation" : "Create repository"}
        </button>
      </form>
      {state.resume ? (
        <section>
          <h2>Resume original creation</h2>
          <p>
            The stored visibility is {state.resume.visibility}. This does not create a second
            repository.
          </p>
          <CreateForm owner={owner} requestKey={state.resume.requestKey} initial={state.resume} />
        </section>
      ) : null}
    </>
  );
}
