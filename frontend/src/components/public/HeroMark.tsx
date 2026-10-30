import { motion, useReducedMotion } from 'motion/react'
import { useId } from 'react'

const TOP = 'M414.391 334.975C420.635 334.975 427.01 334.418 432.453 331.358C439.991 327.12 448.031 319.517 448.272 307.924C448.616 291.435 448.416 273.573 448.272 266.703C448.702 262.552 445.439 250.472 428.95 235.358C408.34 216.465 392.882 209.595 391.594 153.346C391.034 128.871 358.316 122 342.858 122H324.989C309.532 122 277.296 128.87 276.735 153.345C275.447 209.594 259.989 216.464 239.379 235.357C222.891 250.471 219.627 262.551 220.057 266.702C219.914 273.572 219.713 291.434 220.057 307.923C220.298 319.516 228.338 327.119 235.877 331.357C241.319 334.417 247.694 334.974 253.938 334.974L414.391 334.975Z'
const SWOOSH = 'M341.234 473.347C280.261 473.347 274.633 404.644 267.594 399.923C262.874 396.757 235.992 390.22 213.897 372.211C207.278 366.817 190.722 372.516 191.609 381.009C194.276 406.572 197.819 434.493 200.055 442.005C218.162 502.84 274.517 547.201 341.234 547.201C397.578 547.201 446.533 515.561 471.299 469.079C476.45 459.411 467.82 450.951 457.897 455.589C439.659 464.114 418.93 471.316 388.882 450.669C345.544 420.888 366.6 473.347 341.234 473.347Z'

/** The logo glyph, drawn in three pieces that fall into place on load, with a soft glow behind. Still when motion is reduced. */
export function HeroMark() {
  const reduced = useReducedMotion()
  const gid = useId()
  const spring = { type: 'spring', stiffness: 120, damping: 14 } as const
  return (
    <div aria-hidden className="relative mx-auto grid size-28 place-items-center sm:size-36">
      <motion.span
        className="absolute inset-[-45%] rounded-full"
        style={{ background: 'radial-gradient(closest-side, color-mix(in srgb, var(--accent-from) 38%, transparent), transparent)' }}
        animate={reduced ? undefined : { opacity: [0.55, 1, 0.55], scale: [0.95, 1.05, 0.95] }}
        transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
      />
      <svg viewBox="100 90 470 480" className="relative size-full drop-shadow-lg" fill="none">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#23BB88" />
            <stop offset="1" stopColor="#057D5A" />
          </linearGradient>
        </defs>
        <motion.path d={TOP} fill={`url(#${gid})`} initial={reduced ? false : { y: -90, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={spring} />
        <motion.path d={SWOOSH} fill={`url(#${gid})`} initial={reduced ? false : { y: 90, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...spring, delay: 0.15 }} />
        <motion.circle cx="423" cy="403.6" r="33" fill={`url(#${gid})`} initial={reduced ? false : { scale: 0, opacity: 0 }} animate={reduced ? { scale: 1, opacity: 1 } : { scale: 1, opacity: 1, y: [0, -8, 0] }} transition={reduced ? undefined : { scale: { ...spring, delay: 0.5 }, opacity: { delay: 0.5 }, y: { duration: 4, repeat: Infinity, ease: 'easeInOut', delay: 1.2 } }} style={{ transformOrigin: '423px 403.6px', transformBox: 'view-box' }} />
      </svg>
    </div>
  )
}
