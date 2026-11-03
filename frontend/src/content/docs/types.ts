import type { ReactNode } from 'react'

export type DocSection = { id: string; title: string; body: ReactNode }
/** One docs page: a one-line summary of what you will be able to do, then sections (each becomes an entry under "On this page"). */
export type DocPage = { slug: string; title: string; summary: string; sections: DocSection[] }
export type DocGroup = { id: string; title: string; blurb: string; pages: DocPage[] }
