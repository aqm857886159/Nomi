import React, { type JSX } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { useTranslation } from 'react-i18next'
import { BoundedCache } from '../../../../electron/shared/boundedCache'
import { WorkbenchButton } from '../../../design'
import { logRendererCrash } from '../../../desktop/rendererLog'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import {
  FLOW_SOURCE_LEFT,
  FLOW_SOURCE_RIGHT,
  FLOW_TARGET_LEFT,
  FLOW_TARGET_RIGHT,
  type GenerationFlowNode,
} from './generationCanvasReactFlowAdapter'

const READ_ONLY_ANCHOR_STYLE: React.CSSProperties = {
  width: 1,
  height: 1,
  opacity: 0,
  border: 0,
  padding: 0,
  minWidth: 0,
  minHeight: 0,
  background: 'transparent',
  pointerEvents: 'none',
}

/**
 * 只读画布与外层错误兜底共用的 1×1 不可交互锚点：@xyflow/system 在 DOM 测量后会把 handleBounds 写成
 * `{ source, target }`（即使为空也真值），不再回退到 node.handles，缺 Handle 会报 008 并丢掉整条边。
 */
export function ReadOnlyEdgeAnchorHandle({
  id,
  type,
  position,
}: {
  id: string
  type: 'source' | 'target'
  position: Position
}): JSX.Element {
  return (
    <Handle
      id={id}
      type={type}
      position={position}
      isConnectable={false}
      isConnectableStart={false}
      isConnectableEnd={false}
      aria-hidden="true"
      tabIndex={-1}
      style={READ_ONLY_ANCHOR_STYLE}
    />
  )
}

const UNREADABLE_FIELD = Symbol('unreadable-canvas-node-field')
const FALLBACK_SHELL_WIDTH = 320
const FALLBACK_SHELL_HEIGHT = 180
const MAX_DEDUP_ENTRIES = 512

const loggedCrashSignatureByNode = new BoundedCache<string, string>({ maxEntries: MAX_DEDUP_ENTRIES, order: 'access' })

function safeRead<T>(reader: () => T): T | typeof UNREADABLE_FIELD {
  try {
    return reader()
  } catch {
    return UNREADABLE_FIELD
  }
}

function finitePositive(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function reportCanvasNodeCrash(
  layer: 'outer' | 'body',
  nodeId: string,
  error: unknown,
  componentStack?: string | null,
): void {
  const errName = error instanceof Error ? error.name : typeof error
  const errMessage = error instanceof Error ? error.message : String(error)
  const signature = `${layer}:${errName}:${errMessage}`
  if (loggedCrashSignatureByNode.get(nodeId) === signature) return
  loggedCrashSignatureByNode.set(nodeId, signature)
  logRendererCrash('canvas-node-boundary', error, componentStack, {
    nodeId,
    boundaryLayer: layer,
  })
}

/**
 * 显式复位键：只追踪真正影响渲染结果的输入切片，刻意排除 `progress` / `runs` / `status` / `position`
 * 与整张 `node` 对象引用，避免生成运行更新或拖动选区触发崩溃复位死循环；数据修复后仍能自动恢复正常卡面。
 */
function canvasNodeResetKeys(
  node: GenerationCanvasNode | undefined,
  readOnly: boolean,
  fullContent?: boolean,
): readonly unknown[] {
  if (!node) return [undefined, readOnly, fullContent]
  return [
    safeRead(() => node.id),
    safeRead(() => node.kind),
    safeRead(() => node.typeId),
    safeRead(() => node.renderKind),
    safeRead(() => node.title),
    safeRead(() => node.prompt),
    safeRead(() => node.result),
    safeRead(() => node.history),
    safeRead(() => node.size),
    safeRead(() => node.meta),
    safeRead(() => node.pluginState),
    safeRead(() => node.contentJson),
    readOnly,
    fullContent,
  ]
}

function resetKeysChanged(previous: readonly unknown[], next: readonly unknown[]): boolean {
  if (previous.length !== next.length) return true
  for (let index = 0; index < previous.length; index += 1) {
    if (!Object.is(previous[index], next[index])) return true
  }
  return false
}

type BoundaryProps = {
  layer: 'outer' | 'body'
  nodeId: string
  resetKeys: readonly unknown[]
  fallbackRender: (args: { error: Error; reset: () => void }) => React.ReactNode
  children: React.ReactNode
}

type BoundaryState = {
  error: Error | null
  attempt: number
}

class CanvasNodeBoundaryBase extends React.Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, attempt: 0 }

  static getDerivedStateFromError(error: Error): Partial<BoundaryState> {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    reportCanvasNodeCrash(this.props.layer, this.props.nodeId, error, info.componentStack)
  }

  componentDidUpdate(prevProps: BoundaryProps): void {
    if (this.state.error !== null && resetKeysChanged(prevProps.resetKeys, this.props.resetKeys)) {
      this.setState((current) => ({ error: null, attempt: current.attempt + 1 }))
    }
  }

  private readonly handleReset = (): void => {
    this.setState((current) => ({ error: null, attempt: current.attempt + 1 }))
  }

  render(): React.ReactNode {
    if (this.state.error) {
      return this.props.fallbackRender({ error: this.state.error, reset: this.handleReset })
    }
    return <React.Fragment key={this.state.attempt}>{this.props.children}</React.Fragment>
  }
}

function deleteCanvasNodeSafely(nodeId: string): void {
  if (!nodeId) return
  useGenerationCanvasStore.getState().deleteNode(nodeId)
}

export type CanvasNodeErrorCardProps = {
  nodeId: string
  title?: string
  readOnly: boolean
  layer: 'outer' | 'body'
  onRetry: () => void
  onDelete?: () => void
}

export function CanvasNodeErrorCard({
  nodeId,
  title,
  readOnly,
  layer,
  onRetry,
  onDelete,
}: CanvasNodeErrorCardProps): JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      role="alert"
      data-board="canvas.node.render-error"
      data-node-error-card={nodeId}
      data-node-error-layer={layer}
      className="flex h-full w-full flex-col justify-center gap-2.5 overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper p-3 text-nomi-ink shadow-nomi-sm"
    >
      <div className="min-w-0 space-y-1">
        {title ? (
          <div className="truncate text-caption font-medium text-nomi-ink-60">{title}</div>
        ) : null}
        <div className="text-body-sm font-medium text-nomi-ink">
          {t('generationCommon.node.renderError.title')}
        </div>
        <p className="line-clamp-3 text-caption text-nomi-ink-60">
          {t('generationCommon.node.renderError.description')}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <WorkbenchButton
          size="xs"
          variant="primary"
          className="nodrag focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nomi-ink"
          data-node-error-retry={nodeId}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onRetry()
          }}
        >
          {t('generationCommon.node.renderError.retry')}
        </WorkbenchButton>
        {!readOnly && onDelete ? (
          <WorkbenchButton
            size="xs"
            variant="default"
            className="nodrag focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nomi-ink"
            data-node-error-delete={nodeId}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              onDelete()
            }}
          >
            {t('generationCommon.node.renderError.delete')}
          </WorkbenchButton>
        ) : null}
      </div>
    </div>
  )
}

export function CanvasNodeBodyBoundary({
  node,
  readOnly,
  fullContent,
  children,
}: {
  node: GenerationCanvasNode
  readOnly: boolean
  fullContent: boolean
  children: React.ReactNode
}): JSX.Element {
  const nodeId = typeof safeRead(() => node.id) === 'string' ? node.id : ''
  const titleCandidate = safeRead(() => node.title)
  const title = typeof titleCandidate === 'string' ? titleCandidate : ''
  return (
    <CanvasNodeBoundaryBase
      layer="body"
      nodeId={nodeId}
      resetKeys={canvasNodeResetKeys(node, readOnly, fullContent)}
      fallbackRender={({ reset }) => (
        <CanvasNodeErrorCard
          nodeId={nodeId}
          title={title}
          readOnly={readOnly}
          layer="body"
          onRetry={reset}
          onDelete={readOnly ? undefined : () => deleteCanvasNodeSafely(nodeId)}
        />
      )}
    >
      {children}
    </CanvasNodeBoundaryBase>
  )
}

/**
 * `nodeTypes.generation` 最外层安全壳：在任何业务 selector / 尺寸计算执行前包住整张节点。
 * 兜底态不订阅任何业务 store，且保留左右四个标准锚点 Handle，确保连到坏卡的边不会从画布消失。
 */
export function CanvasNodeOuterBoundary({
  nodeProps,
  children,
}: {
  nodeProps: NodeProps<GenerationFlowNode>
  children: React.ReactNode
}): JSX.Element {
  const nodeId = typeof nodeProps.id === 'string' ? nodeProps.id : ''
  const rawNode = safeRead(() => nodeProps.data?.generationNode)
  const node = rawNode === UNREADABLE_FIELD ? undefined : rawNode
  const rawReadOnly = safeRead(() => nodeProps.data?.readOnly)
  const readOnly = rawReadOnly === UNREADABLE_FIELD ? false : Boolean(rawReadOnly)
  const rawTitle = safeRead(() => node?.title)
  const title = typeof rawTitle === 'string' ? rawTitle : ''
  const width = finitePositive(safeRead(() => nodeProps.width), FALLBACK_SHELL_WIDTH)
  const height = finitePositive(safeRead(() => nodeProps.height), FALLBACK_SHELL_HEIGHT)

  return (
    <CanvasNodeBoundaryBase
      layer="outer"
      nodeId={nodeId}
      resetKeys={canvasNodeResetKeys(node, readOnly)}
      fallbackRender={({ reset }) => (
        <div
          className="generation-canvas-react-flow__node-shell"
          data-node-error-boundary="outer"
          data-node-id={nodeId}
          style={{ width, height }}
        >
          <ReadOnlyEdgeAnchorHandle id={FLOW_TARGET_LEFT} type="target" position={Position.Left} />
          <ReadOnlyEdgeAnchorHandle id={FLOW_TARGET_RIGHT} type="target" position={Position.Right} />
          <CanvasNodeErrorCard
            nodeId={nodeId}
            title={title}
            readOnly={readOnly}
            layer="outer"
            onRetry={reset}
            onDelete={readOnly ? undefined : () => deleteCanvasNodeSafely(nodeId)}
          />
          <ReadOnlyEdgeAnchorHandle id={FLOW_SOURCE_LEFT} type="source" position={Position.Left} />
          <ReadOnlyEdgeAnchorHandle id={FLOW_SOURCE_RIGHT} type="source" position={Position.Right} />
        </div>
      )}
    >
      {children}
    </CanvasNodeBoundaryBase>
  )
}
