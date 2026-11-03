import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap, unwrapEmpty } from './api'

export type Member = components['schemas']['MemberOut']
export type Invite = components['schemas']['InviteOut']
export type InviteCreated = components['schemas']['InviteCreated']
export type MyInvite = components['schemas']['MyInviteOut']
export type InvitePreview = components['schemas']['InvitePreviewOut']
export type Role = Member['role']
export type InviteRole = Invite['role']

/** The four roles, with what each can do in plain words. Owner is made by creating a workspace or by an owner changing a role, never by invite. */
export const ROLES: { value: Role; label: string; can: string }[] = [
  { value: 'owner', label: 'Owner', can: 'Everything, including people and deleting the workspace.' },
  { value: 'pm', label: 'PM', can: 'Everything the team shares: cards, dashboards, workflows, sharing, setup, and inviting people.' },
  { value: 'researcher', label: 'Researcher', can: 'Add sources, run the analysis, write personas and PRDs. Cannot change cards, dashboards or setup.' },
  { value: 'viewer', label: 'Viewer', can: 'Read everything, ask questions and export. Cannot change anything.' },
]
export const INVITE_ROLES = ROLES.filter((r) => r.value !== 'owner') as { value: InviteRole; label: string; can: string }[]
export const roleLabel = (role: string) => ROLES.find((r) => r.value === role)?.label ?? role

const key = (workspaceId: string | null | undefined, what: string) => ['members', workspaceId, what]

export function useMembers(workspaceId: string | null | undefined) {
  return useQuery({
    queryKey: key(workspaceId, 'list'),
    enabled: !!workspaceId,
    queryFn: () => unwrap(api.GET('/api/v1/workspaces/{workspace_id}/members', { params: { path: { workspace_id: workspaceId! } } })),
  })
}

/** The invites still open. Only owners and PMs may ask. */
export function useInvites(workspaceId: string | null | undefined, enabled: boolean) {
  return useQuery({
    queryKey: key(workspaceId, 'invites'),
    enabled: !!workspaceId && enabled,
    queryFn: () => unwrap(api.GET('/api/v1/workspaces/{workspace_id}/invites', { params: { path: { workspace_id: workspaceId! } } })),
  })
}

/** Invite someone, or invite again (which withdraws the earlier invite to that address and sends a new one). */
export function useInviteMember(workspaceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { email: string; role: InviteRole }) =>
      unwrap(api.POST('/api/v1/workspaces/{workspace_id}/invites', { params: { path: { workspace_id: workspaceId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(workspaceId, 'invites') }),
  })
}

export function useWithdrawInvite(workspaceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrapEmpty(api.DELETE('/api/v1/invites/{invite_id}', { params: { path: { invite_id: id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(workspaceId, 'invites') }),
  })
}

export function useChangeRole(workspaceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { userId: string; role: Role }) =>
      unwrap(api.PATCH('/api/v1/workspaces/{workspace_id}/members/{member_id}', { params: { path: { workspace_id: workspaceId, member_id: input.userId } }, body: { role: input.role } })),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: key(workspaceId, 'list') })
      queryClient.invalidateQueries({ queryKey: ['workspaces'] }) // the person's own role may have changed
    },
  })
}

/** Remove a member, or leave (when it is you). Leaving changes what the person can see, so everything is looked at again. */
export function useRemoveMember(workspaceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (userId: string) =>
      unwrapEmpty(api.DELETE('/api/v1/workspaces/{workspace_id}/members/{member_id}', { params: { path: { workspace_id: workspaceId, member_id: userId } } })),
    onSuccess: () => queryClient.invalidateQueries(),
  })
}

/** Invites sent to the signed-in person's own email, for the dashboard to show. */
export function useMyInvites() {
  return useQuery({
    queryKey: ['members', 'mine'],
    queryFn: () => unwrap(api.GET('/api/v1/me/invites', {})),
  })
}

/** What a link is for. It needs no sign-in. */
export function useInvitePreview(token: string | undefined) {
  return useQuery({
    queryKey: ['members', 'preview', token],
    enabled: !!token,
    retry: false,
    queryFn: () => unwrap(api.GET('/api/v1/invites/preview', { params: { query: { token: token! } } })),
  })
}

/** Join through a link (`token`) or through an invite shown in the app (`id`). Everything is looked at again: a whole workspace has appeared. */
export function useAcceptInvite() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (how: { token: string } | { id: string }) =>
      'token' in how
        ? unwrap(api.POST('/api/v1/invites/accept', { body: { token: how.token } }))
        : unwrap(api.POST('/api/v1/invites/{invite_id}/accept', { params: { path: { invite_id: how.id } } })),
    onSuccess: () => queryClient.invalidateQueries(),
  })
}
