import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

// Buttons step up 1px on hover and press down on click; only transform and colours animate.
const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-[10px] border border-transparent text-sm font-medium whitespace-nowrap outline-none select-none transition-[transform,background-color,border-color,color,box-shadow] duration-150 ease-out hover:-translate-y-px active:translate-y-0 active:scale-[0.98] focus-visible:ring-3 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-45 disabled:has-[.animate-spin]:opacity-90 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground shadow-[inset_0_-2px_0_rgb(0_0_0/0.14)] hover:bg-[#ff7d33] active:shadow-none',
        outline:
          'border-border bg-card text-foreground shadow-[0_1px_0_rgb(27_26_23/0.06)] hover:border-[#1b1a1733] hover:bg-[#fbfaf6] aria-expanded:bg-secondary',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-[#d9d3c4] aria-expanded:bg-[#d9d3c4]',
        ghost: 'text-foreground hover:bg-secondary aria-expanded:bg-secondary',
        destructive: 'bg-destructive/10 text-destructive hover:bg-destructive/15',
        link: 'text-link underline-offset-4 hover:translate-y-0 hover:underline',
      },
      size: {
        default: 'h-9 gap-2 px-3.5',
        xs: "h-7 gap-1 rounded-md px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-lg px-3 text-[13px] [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-11 gap-2 px-5',
        icon: 'size-9',
        'icon-xs': "size-7 rounded-md [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-8 rounded-lg',
        'icon-lg': 'size-11 rounded-xl',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return <ButtonPrimitive data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}

export { Button, buttonVariants };
