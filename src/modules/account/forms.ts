export type FormState = {
  error?: string;
  secret?: string;
  message?: string;
  resume?: {
    name: string;
    description: string;
    visibility: "public" | "private";
    requestKey: string;
  };
};
export function formValue(data: FormData, name: string, limit: number): string {
  const values = data.getAll(name);
  if (values.length !== 1 || typeof values[0] !== "string" || values[0].length > limit)
    throw new Error("Invalid form");
  return values[0];
}
export const messages: Record<string, string> = {
  name: "Use 1–100 letters, digits, dots, underscores or hyphens; not . or .., and no .git ending.",
  description: "Description must be at most 180 characters.",
  visibility: "Choose public or private.",
  conflict:
    "That name or request is already in use. Choose another name, or resume the original request below.",
  repository_owner: "You have reached 10 repository reservations, including incomplete creations.",
  repository_installation: "This installation has reached 100 repository reservations.",
  repository_rate:
    "At most five new repositories per account per UTC hour. Retry after the next UTC hour.",
  credential_active: "You have 10 active Git credentials. Revoke one before issuing another.",
  credential_rate: "At most 20 new Git credentials per UTC hour. Retry after the next UTC hour.",
  unauthenticated: "Your session expired. Sign in again.",
  unauthorized: "Your session expired. Sign in again.",
  request: "The form is invalid. Reload and try again.",
};
export function errorMessage(reason: string) {
  return (
    messages[reason] ??
    "The operation could not be confirmed. Retry the same request; do not assume it was rolled back."
  );
}
