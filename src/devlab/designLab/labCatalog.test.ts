import { describe, expect, it } from 'vitest'
import { resetCatalogStoreForTests } from '../../config/modelCatalogCache'
import i18n from '../../i18n'
import { assertRecommendationsShown, installLabCatalog } from './labCatalog'

// 守卫看的是界面上那句占位：文案键写错过一次，守卫就一直不响。
describe('样张格缺推荐快照要当场报错', () => {
  const placeholder = () => `按钮 「${i18n.t('generationCommon.parameters.selectModel')}」`

  it('没装快照、画出了「选择模型」就红；装上就过', () => {
    resetCatalogStoreForTests()
    expect(placeholder()).not.toContain('generationCommon')
    expect(() => assertRecommendationsShown(placeholder(), 'storyboard/any')).toThrow(/no recommendation snapshot/)
    installLabCatalog({})
    expect(() => assertRecommendationsShown(placeholder(), 'storyboard/any')).not.toThrow()
    resetCatalogStoreForTests()
  })
})
