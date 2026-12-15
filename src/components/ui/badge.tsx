import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/** The "chip" from the Isobar design. */
const badgeVariants = cva(
  "inline-flex max-w-full items-center gap-1 overflow-hidden text-ellipsis whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-normal",
  {
    variants: {
      variant: {
        default: "bg-muted text-muted-foreground",
        up: "bg-up/10 text-up",
        down: "bg-down/10 text-down",
        amber: "bg-amber/10 text-amber",
        info: "bg-primary/12 text-primary",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Badge({ className, variant, ...props }: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
