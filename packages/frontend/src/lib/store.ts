import { create } from 'zustand'
import type { TreeNode } from './api'
import { defaultTaskFilters, type TaskFilterValues, type TaskPriorityFilter, type TaskStateFilter, type TaskTypeFilter } from './taskFilters'

export type Role = 'admin' | 'editor' | 'readonly'
export type AuthKind = 'local' | 'oidc'

export interface RuntimeConfig {
  publicReadonly: boolean
  publicDefaultPage: string
  /** The folder of the workspace inside its git repository; empty when it is the root. */
  repoPath?: string
  oidcEnabled?: boolean
  oidcButtonLabel?: string
  passwordLogin?: 'on' | 'admin-only'
}

interface AuthState {
  token: string | null
  username: string | null
  role: Role | null
  authKind: AuthKind
  setSession: (token: string, username: string, role: Role, authKind?: AuthKind) => void
  logout: () => void
}

interface FilesState {
  tree: TreeNode[]
  setTree: (tree: TreeNode[]) => void
}

interface RuntimeConfigState {
  config: RuntimeConfig | null
  setConfig: (config: RuntimeConfig) => void
}

interface TaskFiltersState extends TaskFilterValues {
  pagePath: string
  setTaskFilterPath: (pagePath: string) => void
  setPriorityFilter: (priorityFilter: TaskPriorityFilter) => void
  setTypeFilter: (typeFilter: TaskTypeFilter) => void
  setAssigneeFilter: (assigneeFilter: string) => void
  setLabelFilter: (labelFilter: string) => void
  setStateFilter: (stateFilter: TaskStateFilter) => void
  setSearchPattern: (searchPattern: string) => void
  clearTaskFilters: () => void
}

const tokenKey = 'wikindie:token'
const userKey = 'wikindie:username'
const roleKey = 'wikindie:role'
const authKindKey = 'wikindie:auth'

export function canWrite(role: Role | null) {
  return role === 'admin' || role === 'editor'
}

export function canDelete(role: Role | null) {
  return role === 'admin'
}

export const useAuthStore = create<AuthState>((set) => ({
  token: localStorage.getItem(tokenKey),
  username: localStorage.getItem(userKey),
  role: localStorage.getItem(roleKey) as Role | null,
  authKind: localStorage.getItem(authKindKey) === 'oidc' ? 'oidc' : 'local',
  setSession: (token, username, role, authKind = 'local') => {
    localStorage.setItem(authKindKey, authKind)
    localStorage.setItem(tokenKey, token)
    localStorage.setItem(userKey, username)
    localStorage.setItem(roleKey, role)
    set({ token, username, role, authKind })
  },
  logout: () => {
    localStorage.removeItem(tokenKey)
    localStorage.removeItem(userKey)
    localStorage.removeItem(roleKey)
    localStorage.removeItem(authKindKey)
    set({ token: null, username: null, role: null, authKind: 'local' })
  },
}))

export const useRuntimeConfigStore = create<RuntimeConfigState>((set) => ({
  config: null,
  setConfig: (config) => set({ config }),
}))

export function useGuestMode() {
  const token = useAuthStore((state) => state.token)
  const publicReadonly = useRuntimeConfigStore((state) => state.config?.publicReadonly)
  return !token && publicReadonly === true
}

export const useFilesStore = create<FilesState>((set) => ({
  tree: [],
  setTree: (tree) => set({ tree }),
}))

export const useTaskFiltersStore = create<TaskFiltersState>((set) => ({
  pagePath: '',
  ...defaultTaskFilters,
  setTaskFilterPath: (pagePath) => set((state) => (state.pagePath === pagePath ? state : { pagePath, ...defaultTaskFilters })),
  setPriorityFilter: (priorityFilter) => set({ priorityFilter }),
  setTypeFilter: (typeFilter) => set({ typeFilter }),
  setAssigneeFilter: (assigneeFilter) => set({ assigneeFilter }),
  setLabelFilter: (labelFilter) => set({ labelFilter }),
  setStateFilter: (stateFilter) => set({ stateFilter }),
  setSearchPattern: (searchPattern) => set({ searchPattern }),
  clearTaskFilters: () => set(defaultTaskFilters),
}))
