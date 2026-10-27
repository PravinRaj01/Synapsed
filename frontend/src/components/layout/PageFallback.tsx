import { Loading, Skeleton, SkeletonCard, SkeletonText } from '@/components/ui/Skeleton'

/** What a page looks like before its code has arrived: a title, a line under it and a card, so nothing is ever blank. */
export function PageFallback() {
  return (
    <Loading label="Loading the page" className="space-y-4">
      <div className="space-y-2">
        <Skeleton className="h-9 w-56 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <SkeletonCard className="h-72">
        <SkeletonText lines={5} />
      </SkeletonCard>
    </Loading>
  )
}
