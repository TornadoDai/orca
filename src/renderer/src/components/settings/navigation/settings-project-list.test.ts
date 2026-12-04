import { describe, expect, it } from 'vitest'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { projectHostSetupProjectionFromRepos } from '../../../../../shared/project/host-setup/project-host-setup-projection'
import {
  buildSettingsProjectList,
  getSettingsEntryHostSelection,
  getSettingsProjectHostRepo
} from './settings-project-list'
import {
  getSettingsProjectNameSuffixes,
  groupSettingsCheckoutsByHost
} from './settings-checkout-list'

const upstream = { owner: 'example', repo: 'orca' }
const local: Repo = {
  id: 'orca',
  path: '/code/orca',
  displayName: 'orca',
  badgeColor: '',
  addedAt: 0,
  upstream
}
const clone = { ...local, id: 'orca-2', path: 'C:/Code/orca-2' }
const ssh = { ...local, id: 'remote', path: '/home/dev/orca', connectionId: 'devbox' }
const folder = { ...local, id: 'notes', path: '/code/notes', kind: 'folder' as const }
const repos = [local, clone, ssh, folder]

describe('Settings project grouping', () => {
  it('keeps every registered checkout in its host and reuses a previous split selection', () => {
    const projection = projectHostSetupProjectionFromRepos(repos)
    const [project, notes] = buildSettingsProjectList(repos, {
      projects: projection.projects,
      projectHostSetups: projection.setups.map((setup) =>
        setup.repoId === clone.id ? { ...setup, id: 'catalog-orca-2' } : setup
      )
    })
    expect(project.selectionKey).toBe('github:example/orca')
    expect(
      groupSettingsCheckoutsByHost(project.setups).map((group) =>
        group.map((setup) => setup.repoId)
      )
    ).toEqual([['orca', 'orca-2'], ['remote']])
    expect(notes.setups.map((setup) => setup.repoId)).toEqual(['notes'])
    const previousKey = 'github:example/orca::setup:orca-2'
    const selected = getSettingsEntryHostSelection(
      project,
      { [previousKey]: 'local' },
      { [previousKey]: 'orca-2' }
    )
    expect(selected).toEqual({ hostId: 'local', setupId: 'catalog-orca-2' })
    expect(getSettingsProjectHostRepo(project, repos, selected.hostId, selected.setupId)).toBe(
      clone
    )
  })

  it('disambiguates repeated project names by host and folder', () => {
    const projection = projectHostSetupProjectionFromRepos(repos)
    const entries = buildSettingsProjectList(repos, {
      projects: projection.projects,
      projectHostSetups: projection.setups,
      groupingSettings: { mode: 'separate' }
    })
    expect(
      Object.fromEntries(
        getSettingsProjectNameSuffixes(
          entries.map(({ selectionKey, setups }) => ({
            id: selectionKey,
            title: 'orca',
            setup: setups[0],
            host: setups[0].hostId === 'local' ? 'Local Linux' : 'devbox'
          }))
        )
      )
    ).toEqual({
      'github:example/orca::setup:orca': '/code/orca',
      'github:example/orca::setup:orca-2': 'orca-2',
      'github:example/orca::setup:remote': 'devbox',
      'repo:notes': 'notes'
    })

    const repeatedFolders = entries.slice(0, 2).flatMap(({ setups: [setup] }) =>
      ['Local Linux', 'devbox'].map((host) => ({
        id: `${host}:${setup.repoId}`,
        title: 'Atlas',
        setup,
        host
      }))
    )
    expect(new Set(getSettingsProjectNameSuffixes(repeatedFolders).values()).size).toBe(4)
  })
})
