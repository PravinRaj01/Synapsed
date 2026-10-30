import { cva } from 'class-variance-authority'

/** The look of a button, for a link that should look like one (a link must not contain a button). */
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-full font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'bg-ink text-ink-contrast hover:opacity-90',
        secondary: 'bg-inner text-ink hover:bg-line',
        ghost: 'text-muted hover:bg-inner hover:text-ink',
        accent: 'bg-accent-gradient text-white hover:opacity-90',
        danger: 'bg-negative text-white hover:opacity-90',
      },
      size: { sm: 'h-8 px-3 text-xs', md: 'h-10 px-5 text-sm', lg: 'h-12 px-6 text-sm' },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
)
