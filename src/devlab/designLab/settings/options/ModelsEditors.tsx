import React, { useMemo, useState } from 'react'
import {
  DesignCheckbox,
  DesignEmptyState,
  DesignTextarea,
  DesignTextInput,
  NomiSelect,
  DesignSwitch,
} from '../../../../design'
import { IconArrowRight } from '@tabler/icons-react'
import { ICON_TIERS } from '../../../../design/iconTiers'
import { buildWorkflowGraphView } from '../../../../ui/onboarding/comfyuiWorkflowGraphView'
import {
  assignRole,
  clearRole,
  roleChoicesForNode,
  fieldChoicesForNode,
  toggleField,
  type WorkflowAnalysis,
  type WorkflowBinding,
} from '../../../../ui/onboarding/comfyuiWorkflowBinding'
import { Action, Group, Row } from './Layout'
import { useOptions } from './optionsContext'
import { Bar, Choose, Field, Fold, Intent, LinkRow, LONG_MODEL, MODEL_NAME, Search, Toggle } from './ModelsKit'

function DynamicFields({ label, pair = false }: { label: string; pair?: boolean }) {
  const { t } = useOptions()
  const [ids, setIds] = useState<number[]>([0])
  const next = React.useRef(1)
  return (
    <Fold label={label}>
      {ids.map((id) => (
        <div key={id} className="space-y-2">
          <Field label={t('名称', 'Name')} />
          {pair && <Field label={t('值', 'Value')} />}
          <Bar>
            <Action onClick={() => setIds(ids.filter((v) => v !== id))}>{t('移除', 'Remove')}</Action>
          </Bar>
        </div>
      ))}
      <Bar>
        <Action onClick={() => setIds([...ids, next.current++])}>{t('添加', 'Add')}</Action>
      </Bar>
    </Fold>
  )
}
function Picker() {
  const { t, back, scenario } = useOptions()
  const [ids, setIds] = useState([MODEL_NAME, 'Seedance 2.5', ...(scenario === 'long' ? [LONG_MODEL] : [])])
  const [selected, setSelected] = useState<string[]>([])
  const [types, setTypes] = useState<Record<string, string>>({})
  const [newId, setNewId] = useState('')
  const [q, setQ] = useState('')
  const shown = ids.filter((v) => v.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <>
      <Search query={q} set={setQ} label={t('搜索模型', 'Search models')} />
      <Group title={t('选择要添加的模型', 'Select models to add')}>
        <Bar>
          <Action onClick={() => setQ('')}>{t('清空', 'Clear search')}</Action>
          <Action onClick={() => setSelected(shown)}>{t('全选', 'Select all')}</Action>
          <Action onClick={() => setSelected(shown.filter((v) => !selected.includes(v)))}>
            {t('反选', 'Invert selection')}
          </Action>
        </Bar>
        {shown.map((id) => (
          <Row
            key={id}
            label={id}
            leading={
              <DesignCheckbox
                aria-label={id}
                checked={selected.includes(id)}
                onChange={() =>
                  setSelected(selected.includes(id) ? selected.filter((v) => v !== id) : [...selected, id])
                }
              />
            }
          >
            <NomiSelect
              ariaLabel={t('模型类型', 'Model type')}
              value={types[id] || (id.startsWith('Seedance') ? 'Video' : 'Image')}
              options={['Image', 'Video', 'Audio', 'Text'].map((value) => ({ value, label: value }))}
              onChange={(v) => setTypes({ ...types, [id]: v })}
            />
          </Row>
        ))}
        {!shown.length && <DesignEmptyState density="inline" title={t('没有匹配的模型', 'No matching model')} />}
        <Row label={t('手填模型 ID', 'Enter a model ID')}>
          <DesignTextInput
            aria-label="Model ID"
            size="xs"
            value={newId}
            onChange={(e) => setNewId(e.currentTarget.value)}
          />
          <Action
            disabled={!newId.trim() || ids.includes(newId.trim())}
            onClick={() => {
              setIds([...ids, newId.trim()])
              setNewId('')
            }}
          >
            {t('添加', 'Add')}
          </Action>
        </Row>
        <Bar>
          <Action onClick={back}>{t('取消', 'Cancel')}</Action>
          <Intent primary>{t('保存选择', 'Save selection')}</Intent>
        </Bar>
      </Group>
    </>
  )
}
function Script() {
  const { t, back } = useOptions()
  const [code, setCode] = useState('')
  const [tested, setTested] = useState(false)
  return (
    <>
      <Group title={t('请求脚本', 'Request script')}>
        <DesignTextarea
          aria-label={t('源码', 'Source code')}
          minRows={5}
          value={code}
          onChange={(e) => setCode(e.currentTarget.value)}
        />
        <Field label={t('试跑提示词', 'Test prompt')} />
        <Field label={t('测试参数', 'Test parameters')} value="{}" />
        <Bar>
          <Action onClick={() => setTested(true)}>{t('试跑', 'Run test')}</Action>
        </Bar>
        {tested && (
          <Row label={t('样本请求未运行', 'Sample request was not run')}>
            <Intent>{t('AI 修复', 'Ask AI to fix')}</Intent>
            <Intent>{t('复制题面', 'Copy problem')}</Intent>
          </Row>
        )}
        <Fold label={t('让 AI 帮写', 'Draft with AI')}>
          <Field label={t('接口文档', 'API documentation')} />
          <Intent>{t('生成脚本', 'Generate script')}</Intent>
        </Fold>
        <DynamicFields label={t('自定义配置', 'Custom configuration')} pair />
        <Fold label={t('安全说明', 'Security details')}>
          <p className="text-caption text-nomi-ink-60">
            {t('密钥由本机管理。', 'Credentials are managed on this device.')}
          </p>
        </Fold>
        <Bar>
          <Action onClick={() => setCode('')}>{t('恢复', 'Restore')}</Action>
          <Action onClick={back}>{t('取消', 'Cancel')}</Action>
          <Intent primary>{t('保存', 'Save')}</Intent>
        </Bar>
      </Group>
    </>
  )
}
const graph = {
  '1': { class_type: 'CLIPTextEncode', inputs: { text: '' } },
  '2': { class_type: 'KSampler', inputs: { positive: ['1', 0], steps: 20 } },
  '3': { class_type: 'SaveImage', inputs: { images: ['2', 0] } },
}
const analysis: WorkflowAnalysis = {
  textInputs: [{ nodeId: '1', classType: 'CLIPTextEncode', inputKey: 'text', value: '' }],
  imageInputs: [],
  numericInputs: [{ nodeId: '2', classType: 'KSampler', inputKey: 'steps', value: 20 }],
  outputNodes: [{ nodeId: '3', classType: 'SaveImage', kind: 'image' }],
  suggested: { promptNodeId: '1', promptInputKey: 'text', outputNodeId: '3', outputKind: 'image' },
}
function Workflow() {
  const { t, go } = useOptions()
  const [binding, setBinding] = useState<WorkflowBinding>(analysis.suggested)
  const view = useMemo(() => buildWorkflowGraphView(graph, binding), [binding])
  const [node, setNode] = useState('1')
  const [zoom, setZoom] = useState(1)
  const [list, setList] = useState(false)
  const [workflow, setWorkflow] = useState('txt2img')
  const roleNames = {
    prompt: t('提示词', 'Prompt'),
    firstFrame: t('首帧', 'First frame'),
    lastFrame: t('尾帧', 'Last frame'),
    sourceVideo: t('源视频', 'Source video'),
    output: t('成品输出', 'Output'),
  }
  const roles = roleChoicesForNode(analysis, binding, node)
  const fields = fieldChoicesForNode(analysis, binding, node)
  const sorted = [...view.nodes].sort((a, b) => a.column - b.column || a.row - b.row)
  return (
    <>
      <Group title={t('工作流实例', 'Workflow instance')}>
        <Choose label={t('实例', 'Instance')} items={['ComfyUI', 'ComfyUI · Studio']} />
        <Bar>
          <Action onClick={() => go('instance', t('添加实例', 'Add instance'))}>{t('添加实例', 'Add instance')}</Action>
          <Action onClick={() => go('instance', t('修改地址', 'Edit address'))}>{t('修改地址', 'Edit address')}</Action>
          <Intent>{t('移除实例', 'Remove instance')}</Intent>
        </Bar>
        <Choose label={t('工作流', 'Workflow')} items={['txt2img', 'img2img']} onChange={setWorkflow} />
        <Field key={workflow} label={t('工作流名称', 'Workflow name')} value={workflow} />
      </Group>
      <Group title={t('节点与参数', 'Nodes & parameters')}>
        <div className="p-3">
          <Choose
            label={t('节点视图', 'Node view')}
            items={[t('图', 'Graph'), t('列表', 'List')]}
            onChange={(val) => setList(val === t('列表', 'List'))}
          />
        </div>
        {list ? (
          sorted.map((n) => (
            <Row key={n.nodeId} label={n.title} hint={n.role ? roleNames[n.role] : undefined}>
              <Action onClick={() => setNode(n.nodeId)}>{t('编辑节点', 'Edit node')}</Action>
            </Row>
          ))
        ) : (
          <>
            <div className="max-w-full overflow-auto p-3">
              <div className="flex items-center gap-1" style={{ width: 100 * zoom + '%' }}>
                {sorted.map((n, i) => (
                  <React.Fragment key={n.nodeId}>
                    {i > 0 && <IconArrowRight {...ICON_TIERS.corner} className="shrink-0 text-nomi-ink-60" />}
                    <div className="min-w-0 flex-1 rounded-nomi border border-nomi-line p-1">
                      <Action primary={node === n.nodeId} onClick={() => setNode(n.nodeId)}>
                        {n.title}
                      </Action>
                      {n.role && <p className="mt-1 text-caption text-nomi-ink-60">{roleNames[n.role]}</p>}
                    </div>
                  </React.Fragment>
                ))}
              </div>
            </div>
            <Bar>
              <Action disabled={zoom <= 0.75} onClick={() => setZoom(zoom - 0.25)}>
                −
              </Action>
              <span>{Math.round(zoom * 100)}%</span>
              <Action disabled={zoom >= 1.75} onClick={() => setZoom(zoom + 0.25)}>
                +
              </Action>
              <Action onClick={() => setZoom(1)}>{t('适应', 'Fit')}</Action>
            </Bar>
          </>
        )}
        <Row label={t('选中节点', 'Selected node')}>{sorted.find((n) => n.nodeId === node)?.title}</Row>
        {roles.map((choice) => (
          <Row key={choice.role + choice.inputKey} label={roleNames[choice.role]}>
            <DesignCheckbox
              checked={choice.active}
              aria-label={roleNames[choice.role]}
              onChange={() =>
                setBinding(
                  choice.active && choice.role !== 'output'
                    ? clearRole(binding, choice.role)
                    : assignRole(binding, choice.role, {
                        nodeId: node,
                        inputKey: choice.inputKey,
                        outputKind: choice.outputKind,
                      }),
                )
              }
            />
          </Row>
        ))}
        {fields.map((f) => (
          <Row key={f.candidate.inputKey} label={t('暴露参数', 'Expose parameter') + ' · ' + f.candidate.inputKey}>
            <DesignSwitch
              checked={f.exposed}
              aria-label={f.candidate.inputKey}
              onChange={() => setBinding(toggleField(binding, f.candidate))}
            />
          </Row>
        ))}
        <Field label={t('试跑提示词', 'Test prompt')} />
        <Row label={t('采样器', 'Sampler')}>
          <Choose label="Sampler" items={['Euler', 'DPM++']} />
        </Row>
        <Bar>
          <Intent>{t('试跑', 'Run test')}</Intent>
          <Intent>{t('删除工作流', 'Delete workflow')}</Intent>
          <Intent primary>{t('保存', 'Save')}</Intent>
        </Bar>
      </Group>
    </>
  )
}
function Capability() {
  const { t, page, go } = useOptions()
  const [modes, setModes] = useState(['Text to image', 'Image to image'])
  if (page.startsWith('mode:'))
    return (
      <Group title={t('模式定义', 'Mode definition')}>
        <Field label={t('名称', 'Name')} value={page.slice(5)} />
        <Field label={t('描述', 'Description')} />
        <Field label={t('意图', 'Intent')} />
        <Toggle label={t('必填提示词', 'Prompt required')} />
        <Toggle label={t('隐藏接口字段', 'Hide API fields')} initial={false} />
        {[t('输入槽', 'Input slots'), t('参数', 'Parameters'), t('枚举选项', 'Enum options')].map((l) => (
          <DynamicFields key={l} label={l} pair />
        ))}
        <Bar>
          <Intent primary>{t('保存模式', 'Save mode')}</Intent>
        </Bar>
      </Group>
    )
  return (
    <Group title={t('生成模式', 'Generation modes')}>
      <Row label={t('默认模式', 'Default mode')}>
        <Choose label={t('默认模式', 'Default mode')} items={modes} />
      </Row>
      {modes.map((l) => (
        <LinkRow key={l} page={'mode:' + l} label={l} />
      ))}
      <Bar>
        <Action
          onClick={() => {
            setModes([...modes, String(modes.length + 1)])
            go('mode:' + t('新模式', 'New mode'), t('添加模式', 'Add mode'))
          }}
        >
          {t('添加模式', 'Add mode')}
        </Action>
        <Action onClick={() => setModes(['Text to image', 'Image to image'])}>
          {t('恢复默认定义', 'Restore defaults')}
        </Action>
        <Intent primary>{t('保存', 'Save')}</Intent>
      </Bar>
    </Group>
  )
}
function Verify() {
  const { t, go, back, page } = useOptions()
  if (page === 'selfcheck')
    return (
      <Group>
        <Row label={t('允许助手检查连接配置？', 'Allow the assistant to check the connection?')} hint="MCP · Codex" />
        <Bar>
          <Action onClick={back}>{t('取消', 'Cancel')}</Action>
          <Intent primary>{t('开始自检', 'Start self-check')}</Intent>
        </Bar>
      </Group>
    )
  return (
    <>
      <Group title={t('适配进度', 'Adapter progress')}>
        <Row
          label={MODEL_NAME}
          hint={t('供应商未返回可用的模型目录。', 'The provider did not return a usable model catalog.')}
        />
        <Bar>
          <Intent>{t('重试', 'Retry')}</Intent>
          <Action onClick={() => go('address', t('修改地址', 'Edit address'))}>{t('修改地址', 'Edit address')}</Action>
          <Action onClick={() => go('connect', t('更换 Key', 'Replace key'))}>{t('更换 Key', 'Replace key')}</Action>
          <Action onClick={() => go('model', MODEL_NAME)}>{t('手动配置', 'Configure manually')}</Action>
          <Intent>{t('反馈问题', 'Report issue')}</Intent>
        </Bar>
        <Bar>
          {[
            t('取消任务', 'Cancel task'),
            t('全部重试', 'Retry all'),
            t('后台运行', 'Run in background'),
            t('完成', 'Done'),
          ].map((l) => (
            <Intent key={l}>{l}</Intent>
          ))}
        </Bar>
      </Group>
      <Group>
        <LinkRow page="selfcheck" label={t('外部助手自检', 'External assistant self-check')} />
      </Group>
    </>
  )
}
export function EditorPages() {
  const { t, page, go, scenario } = useOptions()
  const [type, setType] = useState(page === 'model:video' ? 'Video' : 'Image')
  const [period, setPeriod] = useState('')
  const [noKey, setNoKey] = useState(false)
  if (page === 'picker') return <Picker />
  if (page === 'script') return <Script />
  if (page === 'workflow') return <Workflow />
  if (page.startsWith('mode:') || page === 'capability') return <Capability />
  if (page === 'verify' || page === 'selfcheck') return <Verify />
  if (page === 'usage') {
    const today = t('今天', 'Today')
    return (
      <>
        <Choose
          label={t('统计周期', 'Period')}
          items={[t('近 7 天', '7 days'), today, t('近 30 天', '30 days')]}
          onChange={setPeriod}
        />
        <Group title={t('用量明细', 'Local usage')}>
          <Row label={MODEL_NAME} hint={period === today ? t('3 次', '3 runs') : t('41 次', '41 runs')}>
            {period === today ? '90' : '1,260'} {t('积分', 'credits')}
          </Row>
          {scenario === 'error' && (
            <Bar>
              <Intent>{t('重试', 'Retry')}</Intent>
            </Bar>
          )}
        </Group>
        <Group title={t('常用模型单价', 'Common model rates')}>
          <Row label={MODEL_NAME} hint="1K">
            {t('约 30 积分 / 张', '≈30 credits / image')}
          </Row>
          {scenario === 'error' && (
            <Bar>
              <Intent>{t('重试', 'Retry')}</Intent>
            </Bar>
          )}
        </Group>
      </>
    )
  }
  if (page === 'custom')
    return (
      <Group title={t('连接信息', 'Connection details')}>
        <Choose
          label={t('预设', 'Presets')}
          items={[t('官方', 'Official'), t('常用中转', 'Common relays'), t('自定义', 'Custom')]}
        />
        <Field label={t('服务商名称', 'Provider name')} />
        <Field label="Base URL" />
        <Toggle label={t('自定义接口', 'Custom API')} initial={false} />
        <Row label={t('无需密钥', 'No key required')}>
          <DesignSwitch
            aria-label={t('无需密钥', 'No key required')}
            checked={noKey}
            onChange={(e) => setNoKey(e.currentTarget.checked)}
          />
        </Row>
        {!noKey && <Field label="API Key" secret />}
        <Fold label={t('高级连接选项', 'Advanced connection options')}>
          <Field label={t('单连接代理', 'Connection proxy')} />
          <Field label={t('协议覆盖', 'Protocol override')} />
          <DynamicFields label="Headers" pair />
        </Fold>
        <Bar>
          <Action primary onClick={() => go('picker', t('选择模型', 'Select models'))}>
            {t('保存连接', 'Save connection')}
          </Action>
        </Bar>
      </Group>
    )
  return (
    <>
      <Group title={page === 'model:video' ? 'Seedance 2.5' : scenario === 'long' ? LONG_MODEL : MODEL_NAME}>
        <Toggle label={t('启用模型', 'Enable model')} />
        <Row label={t('模型类型', 'Model type')}>
          <NomiSelect
            ariaLabel={t('模型类型', 'Model type')}
            value={type}
            options={['Image', 'Video', 'Audio', 'Text'].map((value) => ({ value, label: value }))}
            onChange={setType}
          />
        </Row>
        <LinkRow page="capability" label={t('输入规范', 'Input specification')} />
        <LinkRow page="script" label={t('请求格式与脚本', 'Request format & script')} />
      </Group>
      <Group title={t('模型适配', 'Model adapter')}>
        <LinkRow page="capability" label={t('自定义输入', 'Customize inputs')} />
        <LinkRow page="script" label={t('编写请求脚本', 'Write request script')} />
        <LinkRow page="verify" label={t('自动适配', 'Adapt automatically')} />
        <LinkRow page="verify" label={t('查看进度', 'View progress')} />
        <Fold label={t('移除模型', 'Remove model')}>
          <Intent>{t('删除模型', 'Delete model')}</Intent>
        </Fold>
      </Group>
    </>
  )
}
