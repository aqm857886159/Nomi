import { afterEach, describe, expect, it } from 'vitest'
import i18n, { DEFAULT_LOCALE } from '../i18n'
import { cloneBuiltinCategories, DEFAULT_CATEGORY_ID } from './project/projectCategories'
import { useWorkbenchStore } from './workbenchStore'

afterEach(async () => {
  await i18n.changeLanguage(DEFAULT_LOCALE)
  useWorkbenchStore.setState({
    categories: cloneBuiltinCategories(),
    activeCategoryId: DEFAULT_CATEGORY_ID,
    canvasFitCategoryId: null,
    canvasFitNonce: 0,
  })
})

describe('workbenchStore category actions', () => {
  it('addCategory uses runtime.project.newGroup fallback according to active locale', async () => {
    await i18n.changeLanguage('en')
    const createdEn = useWorkbenchStore.getState().addCategory()
    expect(createdEn?.name).toBe('New group')

    await i18n.changeLanguage('zh-CN')
    const createdZh = useWorkbenchStore.getState().addCategory('   ')
    expect(createdZh?.name).toBe('新分组')
  })

  it('setActiveCategoryId ignores unknown/blank ids and trims valid ids', () => {
    const created = useWorkbenchStore.getState().addCategory('Episode 2')
    expect(created).not.toBeNull()

    useWorkbenchStore.getState().setActiveCategoryId(`  ${created!.id}  `)
    expect(useWorkbenchStore.getState().activeCategoryId).toBe(created!.id)

    useWorkbenchStore.getState().setActiveCategoryId('does-not-exist')
    expect(useWorkbenchStore.getState().activeCategoryId).toBe(created!.id)

    useWorkbenchStore.getState().setActiveCategoryId('   ')
    expect(useWorkbenchStore.getState().activeCategoryId).toBe(created!.id)
  })

  it('setCategories clamps removed activeCategoryId back to DEFAULT_CATEGORY_ID', () => {
    const created = useWorkbenchStore.getState().addCategory('Episode 2')
    expect(created).not.toBeNull()
    useWorkbenchStore.getState().setActiveCategoryId(created!.id)
    expect(useWorkbenchStore.getState().activeCategoryId).toBe(created!.id)

    useWorkbenchStore.getState().setCategories(cloneBuiltinCategories())
    expect(useWorkbenchStore.getState().activeCategoryId).toBe(DEFAULT_CATEGORY_ID)
  })

  it('requestCanvasFit trims valid ids and refuses unknown/blank ids', () => {
    const created = useWorkbenchStore.getState().addCategory('Episode 2')
    expect(created).not.toBeNull()
    const beforeNonce = useWorkbenchStore.getState().canvasFitNonce

    useWorkbenchStore.getState().requestCanvasFit(`  ${created!.id}  `)
    expect(useWorkbenchStore.getState().activeCategoryId).toBe(created!.id)
    expect(useWorkbenchStore.getState().canvasFitCategoryId).toBe(created!.id)
    expect(useWorkbenchStore.getState().canvasFitNonce).toBe(beforeNonce + 1)

    useWorkbenchStore.getState().requestCanvasFit('does-not-exist')
    expect(useWorkbenchStore.getState().activeCategoryId).toBe(created!.id)
    expect(useWorkbenchStore.getState().canvasFitCategoryId).toBe(created!.id)
    expect(useWorkbenchStore.getState().canvasFitNonce).toBe(beforeNonce + 2)

    useWorkbenchStore.getState().requestCanvasFit('   ')
    expect(useWorkbenchStore.getState().activeCategoryId).toBe(created!.id)
    expect(useWorkbenchStore.getState().canvasFitCategoryId).toBe(created!.id)
    expect(useWorkbenchStore.getState().canvasFitNonce).toBe(beforeNonce + 3)
  })
})
