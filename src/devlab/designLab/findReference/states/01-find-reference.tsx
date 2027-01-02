import React from 'react'
import type { LabState } from '../../labScreen'
import { CharacterLibraryStage, FindReferenceStage } from '../findReferenceLabKit'

const SOURCE = 'docs/plan/2026-09-10-pr619-finish.md · 四画板逐项对账'
export const FIND_REFERENCE_STATES: readonly LabState[] = [
  {
    id: 'fr-main',
    name: 'Main · 真实归一结果',
    source: SOURCE,
    coverage: 'shell',
    render: () => <FindReferenceStage  />,
  },
  {
    id: 'fr-empty-entry',
    name: 'EmptyEntry · 现役空态',
    source: SOURCE,
    coverage: 'shell',
    render: () => <FindReferenceStage emptyEntry />,
  },
  {
    id: 'fr-platform-evidence',
    name: 'PlatformEvidence · 三平台证据',
    source: SOURCE,
    coverage: 'shell',
    render: () => <FindReferenceStage allPlatforms />,
  },
  {
    id: 'fr-fail-states',
    name: 'FailStates · 英文检索空结果',
    source: SOURCE,
    coverage: 'shell',
    render: () => <FindReferenceStage emptyResults />,
  },
  {
    id: 'fr-character-library-empty',
    name: '角色素材 · 分镜入口和空库',
    source: '素材库角色分类与分镜参考区',
    coverage: 'component-only',
    render: () => <CharacterLibraryStage />,
  },
  {
    id: 'fr-character-library-preview',
    name: '角色素材 · 四视图预览',
    source: '素材库角色分类与四视图弹窗',
    capture: 'viewport',
    coverage: 'component-only',
    render: () => <CharacterLibraryStage preview />,
  },
]
