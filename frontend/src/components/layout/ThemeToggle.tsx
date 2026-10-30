import { Moon, Sun } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { cn } from '@/lib/cn'
import { useTheme } from '@/stores/theme'

/** The sun/moon switch. Both themes use the same tokens, so this only flips data-theme. */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggle } = useTheme()
  const dark = theme === 'dark'
  const reduced = useReducedMotion()
  return (
    <button
      type="button"
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect()
        toggle({ x: box.left + box.width / 2, y: box.top + box.height / 2 })
      }}
      aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
      className={cn('grid size-10 place-items-center rounded-xl text-muted transition-colors hover:bg-inner hover:text-ink', className)}
    >
      <motion.span key={theme} className="grid place-items-center" initial={reduced ? false : { rotate: -90, scale: 0.5, opacity: 0 }} animate={{ rotate: 0, scale: 1, opacity: 1 }} transition={{ duration: 0.25, ease: 'easeOut' }}>
        {dark ? <Sun className="size-5" aria-hidden /> : <Moon className="size-5" aria-hidden />}
      </motion.span>
    </button>
  )
}
