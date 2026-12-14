/**
 * [INPUT]: 依赖 react、@react-three/fiber 的 useThree、@sparkjsdev/spark 的 SparkRenderer、../../DirectorEditorContext 的活动场景对象、./retireSparkRenderer
 * [OUTPUT]: 对外提供 DIRECTOR_SPARK_RENDERER_NAME 与 SparkHost：把一个带 onDirty: invalidate 回调的 SparkRenderer 常驻场景根，活动场景中有可见 splat 时参与绘制
 * [POS]: director/scene/environment 的泼溅渲染宿主（方案 §5.5）：在宿主管理渲染器可见性与生命周期（创建 / 卸载排空后 dispose），视口与离屏出片共用；
 *        泼溅对象本身在 entities/SplatEntity 随图层变换挂载。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import React from 'react'
import { useThree } from '@react-three/fiber'
import { SparkRenderer } from '@sparkjsdev/spark'
import { useDirectorStore } from '../../DirectorEditorContext'
import { retireSparkRenderer } from './retireSparkRenderer'

export const DIRECTOR_SPARK_RENDERER_NAME = 'directorSparkRenderer'

export function SparkHost(): null {
  const { gl, scene, invalidate } = useThree()
  const hasSplat = useDirectorStore((state) => state.activeScene().objects.some((object) => object.type === 'splat' && object.visible))
  const sparkRef = React.useRef<SparkRenderer | null>(null)
  const syncVisibility = React.useEffectEvent((spark: SparkRenderer) => { spark.visible = hasSplat })
  const notifyDirty = React.useEffectEvent(() => invalidate())

  React.useLayoutEffect(() => {
    if (sparkRef.current) syncVisibility(sparkRef.current)
  }, [hasSplat])

  React.useEffect(() => {
    const spark = new SparkRenderer({ renderer: gl, onDirty: notifyDirty })
    spark.name = DIRECTOR_SPARK_RENDERER_NAME
    syncVisibility(spark)
    sparkRef.current = spark
    scene.add(spark)
    return () => {
      sparkRef.current = null
      scene.remove(spark)
      void retireSparkRenderer(spark)
    }
  }, [gl, scene])
  return null
}
