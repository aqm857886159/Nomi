// 样张里的参考图。图直接写在包里（`?inline`），不走网络：实验室对着打包产物跑，`/tests/…` 这种地址没有人送，
// 图会翻成「图已失效」，而且翻早翻晚不定，量字和截图跟着变。名字写错编译就过不了。
import girl from '../../../../tests/ux/fixtures/b3-refs/女主肖像.svg?inline'
import woods from '../../../../tests/ux/fixtures/b3-refs/树林.svg?inline'
import dusk from '../../../../tests/ux/fixtures/b3-refs/海边傍晚.svg?inline'
import town from '../../../../tests/ux/fixtures/b3-refs/海边小镇.svg?inline'
import dawn from '../../../../tests/ux/fixtures/b3-refs/海边清晨.svg?inline'
import boat from '../../../../tests/ux/fixtures/b3-refs/纸船.svg?inline'
import leaves from '../../../../tests/ux/fixtures/b3-refs/落叶.svg?inline'
import { seedAllProjectAssetsForTests } from '../../../workbench/assets/useAllProjectAssets'

const PICTURES = { 女主肖像: girl, 树林: woods, 海边傍晚: dusk, 海边小镇: town, 海边清晨: dawn, 纸船: boat, 落叶: leaves }
export type ReferencePicture = keyof typeof PICTURES
/** `#k` = 同一张图的另一条引用：参考槽按地址去重，要摆出 30 张得有 30 个不同的地址。 */
export type ReferencePictureRef = ReferencePicture | `${ReferencePicture}#${string}`

const split = (ref: ReferencePictureRef) => ref.split('#') as [ReferencePicture, string?]

export function referencePictureUrl(ref: ReferencePictureRef): string {
  const [name, copy] = split(ref)
  return PICTURES[name] + (copy === undefined ? '' : `#${copy}`)
}

/** 提示词里的引用：`@[asset:url]`，名字由生产的 ReferenceNamesContext 现算。 */
export const mention = (ref: ReferencePictureRef): string => `@[asset:${encodeURIComponent(referencePictureUrl(ref))}]`

/** 上传进来的参考没有画布节点，名字从素材清单里查（和生产同一个取数口）：把用到的这几张放进清单。 */
export function seedUploadedPictures(refs: readonly ReferencePictureRef[]): void {
  seedAllProjectAssetsForTests(refs.map((ref) => {
    const [name] = split(ref)
    return { id: ref, kind: 'image', name, renderUrl: referencePictureUrl(ref), source: 'project', origin: { source: 'project', projectId: 'lab', relativePath: `${name}.svg` } }
  }))
}
