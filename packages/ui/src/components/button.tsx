import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";

import { Spinner } from "#/components/spinner.tsx";
import { cn } from "cn";

const buttonVariants = cva(
  "group/button relative inline-flex shrink-0 items-center justify-center rounded-md border border-transparent text-sm font-medium whitespace-nowrap transition-[border-color,box-shadow,translate,opacity,background-color,color] outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 control-pad [--edge:1px] [--icon:--spacing(4)] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-(--icon)",
  {
    compoundVariants: [
      { className: "[&>:first-child]:bg-primary", loading: true, variant: "default" },
      { className: "[&>:first-child]:bg-destructive/10", loading: true, variant: "destructive" },
      { className: "[&>:first-child]:bg-background", loading: true, variant: "outline" },
      { className: "[&>:first-child]:bg-secondary", loading: true, variant: "secondary" },
      { className: "[&>:first-child]:bg-background", loading: true, variant: "ghost" },
      { className: "[&>:first-child]:bg-background", loading: true, variant: "nav" },
      {
        className: "[&>:first-child]:bg-background",
        loading: true,
        variant: "destructive-ghost",
      },
      { className: "[&>:first-child]:bg-background", loading: true, variant: "link" },
    ],
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      loading: {
        true: "disabled:opacity-100",
      },
      size: {
        default:
          "h-(--h) gap-1.5 px-(--pad-label) has-data-[icon=inline-end]:pr-(--pad-icon) has-data-[icon=inline-start]:pl-(--pad-icon) in-data-[slot=button-group]:rounded-md [--h:--spacing(9)] [--px:--spacing(2.25)] [--r:var(--radius-md)]",
        icon: "size-9",
        "icon-lg": "size-10",
        "icon-sm":
          "size-8 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-md",
        "icon-xs":
          "size-(--h) rounded-[min(var(--radius-md),8px)] pointer-coarse:after:absolute pointer-coarse:after:-inset-2 in-data-[slot=button-group]:rounded-md [--h:--spacing(6)] [--icon:--spacing(3)]",
        lg: "h-(--h) gap-1.5 px-(--pad-label) has-data-[icon=inline-end]:pr-(--pad-icon) has-data-[icon=inline-start]:pl-(--pad-icon) [--h:--spacing(10)] [--px:--spacing(2.25)] [--r:var(--radius-md)]",
        sm: "h-(--h) gap-1 rounded-(--r) px-(--pad-label) has-data-[icon=inline-end]:pr-(--pad-icon) has-data-[icon=inline-start]:pl-(--pad-icon) in-data-[slot=button-group]:rounded-md [--h:--spacing(8)] [--px:--spacing(2.25)] [--r:min(var(--radius-md),10px)]",
        xs: "h-(--h) gap-1 rounded-(--r) px-(--pad-label) has-data-[icon=inline-end]:pr-(--pad-icon) has-data-[icon=inline-start]:pl-(--pad-icon) text-xs in-data-[slot=button-group]:rounded-md [--h:--spacing(6)] [--icon:--spacing(3)] [--px:--spacing(1.75)] [--r:min(var(--radius-md),8px)]",
      },
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/80",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        "destructive-ghost":
          "text-destructive hover:bg-muted aria-expanded:bg-muted dark:hover:bg-muted/50",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        link: "text-primary underline-offset-4 hover:underline",
        nav: "justify-between px-3 text-left font-normal hover:bg-muted aria-[current]:bg-muted aria-[current]:font-medium",
        outline:
          "border-border bg-background bg-clip-padding shadow-xs hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        row: "h-auto rounded-none px-4 py-3 text-left font-normal whitespace-normal hover:bg-muted/50 focus-visible:ring-inset active:not-aria-[haspopup]:translate-y-0 aria-pressed:bg-muted",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80 aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
      },
    },
  },
);

type ButtonProps = ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    loading?: boolean;
  };

const Button = ({
  className,
  variant = "default",
  size = "default",
  loading,
  disabled,
  children,
  ...props
}: ButtonProps) => (
  <ButtonPrimitive
    data-slot="button"
    className={cn(buttonVariants({ className, loading, size, variant }))}
    disabled={loading === true || disabled}
    {...props}
  >
    {loading === true && (
      <span className="pointer-events-none absolute inset-0 grid place-items-center rounded-md">
        <Spinner className="size-4" />
      </span>
    )}
    {children}
  </ButtonPrimitive>
);

export { Button };
