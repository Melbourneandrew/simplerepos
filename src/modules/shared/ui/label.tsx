import type { ComponentProps } from "react";
import { cn } from "@/modules/shared/lib/utils";

function Label({
  className,
  htmlFor,
  children,
  ...props
}: ComponentProps<"label"> & { htmlFor: string }) {
  return (
    <label
      data-slot="label"
      htmlFor={htmlFor}
      className={cn("flex items-center gap-2 text-sm leading-none font-medium", className)}
      {...props}
    >
      {children}
    </label>
  );
}

export { Label };
