import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { components } from '@/api/schema'
import { api, unwrap } from './api'

export type Notice = components['schemas']['NotificationOut']

const CHECK_EVERY_MS = 5 * 60_000 // the server writes them after an analysis or when a shared link is opened; a quiet re-check is enough
export const CHECK_ON_RETURN_AFTER_MS = 30_000

/**
 * The bell's list. Besides the slow re-check, it looks again when the person comes back to this window (say, from
 * opening a share link in a private window, which the tab's own visibility doesn't notice), at most every 30 seconds.
 */
export function useNotifications(campaignId: string | null | undefined) {
  const query = useQuery({
    queryKey: ['notifications', campaignId],
    enabled: !!campaignId,
    refetchInterval: CHECK_EVERY_MS,
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/notifications', { params: { path: { campaign_id: campaignId! } } })),
  })
  const { refetch, dataUpdatedAt } = query
  useEffect(() => {
    if (!campaignId) return
    const onReturn = () => { if (Date.now() - dataUpdatedAt >= CHECK_ON_RETURN_AFTER_MS) void refetch({ cancelRefetch: false }) } // joins a check already on its way
    window.addEventListener('focus', onReturn)
    return () => window.removeEventListener('focus', onReturn)
  }, [campaignId, dataUpdatedAt, refetch])
  return query
}

type List = { unread: number; items: Notice[] }

/** Show the change at once, put the lists back if the server refuses, and re-check with the server either way. */
function useInstant(path: '/api/v1/notifications/read' | '/api/v1/notifications/clear', change: (list: List) => List) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(api.POST(path)),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['notifications'] })
      const before = queryClient.getQueriesData<List>({ queryKey: ['notifications'] })
      queryClient.setQueriesData<List>({ queryKey: ['notifications'] }, (list) => list && change(list))
      return { before }
    },
    onError: (_err, _vars, context) => context?.before.forEach(([key, list]) => queryClient.setQueryData(key, list)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  })
}

export function useMarkAllRead() {
  return useInstant('/api/v1/notifications/read', (list) => ({ unread: 0, items: list.items.map((n) => ({ ...n, unread: false })) }))
}

/** Hide what is in the list for this person only; teammates still see it. */
export function useClearAll() {
  return useInstant('/api/v1/notifications/clear', () => ({ unread: 0, items: [] }))
}

export function useWeeklyEmail() {
  return useQuery({ queryKey: ['notification-prefs'], queryFn: () => unwrap(api.GET('/api/v1/notification-prefs')) })
}

export function useSetWeeklyEmail() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (weekly_email: boolean) => unwrap(api.PUT('/api/v1/notification-prefs', { body: { weekly_email } })),
    onSuccess: (data) => queryClient.setQueryData(['notification-prefs'], data),
  })
}

/** The count on the bell: nothing when zero, "9+" beyond nine. */
export function badgeText(unread: number): string | null {
  if (unread <= 0) return null
  return unread > 9 ? '9+' : String(unread)
}

/** The label a screen reader hears for the bell. */
export function bellLabel(unread: number): string {
  return unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'
}
