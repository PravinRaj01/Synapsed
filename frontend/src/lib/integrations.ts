import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap, unwrapEmpty } from './api'

export type JiraConnection = components['schemas']['JiraConnectionOut']
export type NotionConnection = components['schemas']['NotionConnectionOut']

const key = (workspaceId: string | null) => ['integrations', workspaceId] as const
const path = (workspaceId: string) => ({ params: { path: { workspace_id: workspaceId } } })

export function useIntegrations(workspaceId: string | null) {
  return useQuery({
    queryKey: key(workspaceId),
    enabled: !!workspaceId,
    queryFn: () => unwrap(api.GET('/api/v1/workspaces/{workspace_id}/integrations', path(workspaceId!))),
  })
}

/** Ask the server for the Atlassian page, then send the browser there. */
export function useConnectJira(workspaceId: string) {
  return useMutation({
    mutationFn: async () => {
      const { url } = await unwrap(api.POST('/api/v1/workspaces/{workspace_id}/integrations/jira/connect', { ...path(workspaceId), body: { origin: window.location.origin } }))
      window.location.assign(url)
    },
  })
}

export function useJiraSites(workspaceId: string, enabled: boolean) {
  return useQuery({ queryKey: ['jira-sites', workspaceId], enabled, retry: false, queryFn: () => unwrap(api.GET('/api/v1/workspaces/{workspace_id}/integrations/jira/sites', path(workspaceId))) })
}

export function useJiraProjects(workspaceId: string, enabled: boolean) {
  return useQuery({ queryKey: ['jira-projects', workspaceId], enabled, retry: false, queryFn: () => unwrap(api.GET('/api/v1/workspaces/{workspace_id}/integrations/jira/projects', path(workspaceId))) })
}

export function useIssueTypes(workspaceId: string, projectKey: string | null) {
  return useQuery({
    queryKey: ['jira-issue-types', workspaceId, projectKey],
    enabled: !!projectKey,
    retry: false,
    queryFn: () => unwrap(api.GET('/api/v1/workspaces/{workspace_id}/integrations/jira/projects/{project_key}/issue-types', { params: { path: { workspace_id: workspaceId, project_key: projectKey! } } })),
  })
}

function useSaved(workspaceId: string) {
  const queryClient = useQueryClient()
  return (saved: JiraConnection) => queryClient.setQueryData(key(workspaceId), (old: { jira: JiraConnection; notion: NotionConnection } | undefined) => ({ ...old, jira: saved }))
}

export function useChooseSite(workspaceId: string) {
  const saved = useSaved(workspaceId)
  return useMutation({
    mutationFn: (cloudId: string) => unwrap(api.PUT('/api/v1/workspaces/{workspace_id}/integrations/jira/site', { ...path(workspaceId), body: { cloud_id: cloudId } })),
    onSuccess: saved,
  })
}

export function useSetTarget(workspaceId: string) {
  const saved = useSaved(workspaceId)
  return useMutation({
    mutationFn: (target: { project_key: string; issue_type: string }) => unwrap(api.PUT('/api/v1/workspaces/{workspace_id}/integrations/jira/target', { ...path(workspaceId), body: target })),
    onSuccess: saved,
  })
}

export function useDisconnectJira(workspaceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => unwrapEmpty(api.DELETE('/api/v1/workspaces/{workspace_id}/integrations/jira', path(workspaceId))),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(workspaceId) }),
  })
}

/** Ask the server for the Notion page, then send the browser there. */
export function useConnectNotion(workspaceId: string) {
  return useMutation({
    mutationFn: async () => {
      const { url } = await unwrap(api.POST('/api/v1/workspaces/{workspace_id}/integrations/notion/connect', { ...path(workspaceId), body: { origin: window.location.origin } }))
      window.location.assign(url)
    },
  })
}

/** The pages the person shared with Synapsed on Notion, newest edits first; `query` narrows them by title. */
export function useNotionPages(workspaceId: string, query: string, enabled: boolean) {
  return useQuery({
    queryKey: ['notion-pages', workspaceId, query],
    enabled,
    retry: false,
    queryFn: () => unwrap(api.GET('/api/v1/workspaces/{workspace_id}/integrations/notion/pages', { params: { path: { workspace_id: workspaceId }, query: { q: query } } })),
  })
}

export function useSetNotionTarget(workspaceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (pageId: string) => unwrap(api.PUT('/api/v1/workspaces/{workspace_id}/integrations/notion/target', { ...path(workspaceId), body: { page_id: pageId } })),
    onSuccess: (saved) => queryClient.setQueryData(key(workspaceId), (old: { jira: JiraConnection; notion: NotionConnection } | undefined) => ({ ...old, notion: saved })),
  })
}

export function useDisconnectNotion(workspaceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => unwrapEmpty(api.DELETE('/api/v1/workspaces/{workspace_id}/integrations/notion', path(workspaceId))),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(workspaceId) }),
  })
}
