/**
 * [INPUT]: 依赖 react、@react-three/fiber 的 useThree、@sparkjsdev/spark 的 SparkRenderer、../../DirectorEditorContext 的活动场景对象
 * [OUTPUT]: 对外提供 DIRECTOR_SPARK_RENDERER_NAME 与 SparkHost：仅在活动场景存在可见 splat 时创建带 onDirty: invalidate 回调的 SparkRenderer 并挂载到场景根
 * [POS]: director/scene/environment 的泼溅渲染宿主（方案 §5.5）：无可见 splat 时不创建渲染器，移除或卸载时由 Spark 原生 dispose 取消调度并释放资源，视口与离屏出片共用；
 *        泼溅对象本身在 entities/SplatEntity 随图层变换挂载。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import React from 'react'
import { useThree } from '@react-three/fiber'
import { SparkRenderer } from '@sparkjsdev/spark'
import { useDirectorStore } from '../../DirectorEditorContext'

export const DIRECTOR_SPARK_RENDERER_NAME = 'directorSparkRenderer'

export function SparkHost(): null {
  const { gl, scene, invalidate } = useThree()
  const hasSplat = useDirectorStore((state) => state.activeScene().objects.some((object) => object.type === 'splat' && object.visible))
  const notifyDirty = React.useEffectEvent(() => invalidate())

  React.useEffect(() => {
    if (!hasSplat) return
    const spark = new SparkRenderer({ renderer: gl, onDirty: notifyDirty })
    spark.name = DIRECTOR_SPARK_RENDERER_NAME
    spark.visible = true
    scene.add(spark)
    return () => {
      scene.remove(spark)
      spark.dispose()
    }
  }, [gl, hasSplat, scene])
  return null
}
